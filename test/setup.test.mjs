import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { root, tempDir } from './helpers.mjs';
import { setup, uninstall, VSCODE_SETTINGS } from '../src/setup.mjs';
import { parseConfig } from '../src/config.mjs';

const hook = tool => spawnSync(process.execPath, [path.join(root, 'src/hook/block-integrated-browser.mjs')], { input: JSON.stringify({ tool_name: tool }), encoding: 'utf8' }).stdout;

describe('integrated browser hook', () => {
  for (const t of ['openBrowserPage', 'open_browser_page', 'readPage', 'screenshotPage', 'navigatePage', 'clickElement', 'typeInPage', 'runPlaywrightCode'])
    test(`denies ${t}`, () => assert.equal(JSON.parse(hook(t)).hookSpecificOutput.permissionDecision, 'deny'));
  for (const t of ['browser_navigate', 'mcp_edge_browser_click', 'edge_status', 'read_file'])
    test(`allows ${t}`, () => assert.equal(hook(t), ''));
});

describe('setup', () => {
  test('writes MCP config, VS Code settings, hook and instructions, and is idempotent and non-destructive', () => {
    const dir = tempDir('ws');
    fs.mkdirSync(path.join(dir, '.vscode'));
    fs.writeFileSync(path.join(dir, '.vscode/settings.json'), JSON.stringify({ 'editor.tabSize': 2 }));
    fs.writeFileSync(path.join(dir, '.vscode/mcp.json'), JSON.stringify({ servers: { other: { type: 'http', url: 'https://x' } } }));
    const cfg = parseConfig(['--dir', dir], {});
    setup(cfg, () => {});
    setup(cfg, () => {});
    const mcp = JSON.parse(fs.readFileSync(path.join(dir, '.vscode/mcp.json'), 'utf8'));
    assert.ok(mcp.servers.other && mcp.servers.edge);
    assert.equal(mcp.servers.edge.args[0], path.join(root, 'bin/edge-mcp.mjs'));
    const settings = JSON.parse(fs.readFileSync(path.join(dir, '.vscode/settings.json'), 'utf8'));
    assert.equal(settings['editor.tabSize'], 2);
    for (const [k, v] of Object.entries(VSCODE_SETTINGS)) assert.equal(settings[k], v);
    assert.equal(settings['workbench.browser.enableChatTools'], false);
    assert.equal(settings['workbench.externalBrowser'], 'edge');
    const hook = JSON.parse(fs.readFileSync(path.join(dir, '.github/hooks/edge-only-browser.json'), 'utf8'));
    assert.equal(hook.version, 1);
    assert.match(hook.hooks.preToolUse[0].bash, /edge-mcp-block-integrated-browser\.sh/);
    assert.ok(fs.existsSync(JSON.parse(hook.hooks.preToolUse[0].bash.replace(/^bash /, ''))), 'the hook points at a script that exists');
    const instr = fs.readFileSync(path.join(dir, '.github/copilot-instructions.md'), 'utf8');
    assert.equal(instr.split('edge-mcp:start').length, 2, 'instructions block must not be duplicated');
  });
});

describe('uninstall', () => {
  test('restores the workspace, keeps unrelated config, and --purge only deletes edge-mcp dirs', () => {
    const dir = tempDir('ws');
    fs.mkdirSync(path.join(dir, '.vscode'));
    fs.writeFileSync(path.join(dir, '.vscode/settings.json'), JSON.stringify({ 'editor.tabSize': 2 }));
    fs.writeFileSync(path.join(dir, '.vscode/mcp.json'), JSON.stringify({ servers: { other: { type: 'http', url: 'https://x' } } }));
    fs.mkdirSync(path.join(dir, '.github'));
    fs.writeFileSync(path.join(dir, '.github/copilot-instructions.md'), '# Mine\n\nKeep me.\n');
    setup(parseConfig(['--dir', dir], {}), () => {});

    const base = tempDir('purge');
    const profile = path.join(base, 'edge-mcp', 'profile');
    fs.mkdirSync(profile, { recursive: true });
    const prev = process.env.XDG_STATE_HOME;
    process.env.XDG_STATE_HOME = path.join(base, 'state');
    fs.mkdirSync(path.join(base, 'state', 'edge-mcp'), { recursive: true });
    try {
      uninstall(parseConfig(['--dir', dir, '--purge', '--user-data-dir', profile], {}), () => {});
    } finally {
      process.env.XDG_STATE_HOME = prev;
    }
    const mcp = JSON.parse(fs.readFileSync(path.join(dir, '.vscode/mcp.json'), 'utf8'));
    assert.deepEqual(Object.keys(mcp.servers), ['other']);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, '.vscode/settings.json'), 'utf8')), { 'editor.tabSize': 2 });
    assert.equal(fs.readFileSync(path.join(dir, '.github/copilot-instructions.md'), 'utf8'), '# Mine\n\nKeep me.\n');
    assert.ok(!fs.existsSync(path.join(dir, '.github/hooks')));
    assert.ok(!fs.existsSync(path.join(base, 'edge-mcp')));
    assert.ok(!fs.existsSync(path.join(base, 'state', 'edge-mcp')));
  });

  test('on a workspace that only had edge-mcp config, nothing is left behind', () => {
    const dir = tempDir('ws2');
    setup(parseConfig(['--dir', dir], {}), () => {});
    uninstall(parseConfig(['--dir', dir], {}), () => {});
    assert.deepEqual(fs.readdirSync(dir), []);
  });
});
