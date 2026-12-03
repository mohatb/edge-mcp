import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { root, tempDir } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { EdgeToggle, MANAGED_SETTINGS, HOOKS_SETTING, HOOKS_DIR_SETTING_VALUE } = require('../extension/core.cjs');

const DEFAULT_HOOKS = { '.github/hooks': true, '~/.copilot/hooks': true };
const DEFAULTS = { 'edgeBrowser.port': 9222, 'edgeBrowser.mode': 'launch' };

/** Minimal in-memory stand-in for the parts of the vscode API the toggle uses. */
function fakeVscode(initialGlobal = {}) {
  const global = { ...initialGlobal };
  const workspace = {};
  const listeners = [];
  const vscode = {
    ConfigurationTarget: { Global: 1 },
    EventEmitter: class {
      event = l => (listeners.push(l), { dispose() {} });
      fire() { listeners.forEach(l => l()); }
    },
    McpStdioServerDefinition: class {
      constructor(label, command, args, env, version) { Object.assign(this, { label, command, args, env, version }); }
    },
    workspace: {
      getConfiguration: section => {
        const key = k => (section ? `${section}.${k}` : k);
        return {
          get: (k, d) => global[key(k)] ?? DEFAULTS[key(k)] ?? d,
          inspect: k => ({ globalValue: global[key(k)], workspaceValue: workspace[key(k)], defaultValue: key(k) === HOOKS_SETTING ? DEFAULT_HOOKS : undefined }),
          update: async (k, v) => (v === undefined ? delete global[key(k)] : (global[key(k)] = v)),
        };
      },
    },
  };
  return { vscode, global, workspace, listeners };
}

function fakeContext() {
  const store = new Map();
  return { globalState: { get: (k, d) => (store.has(k) ? store.get(k) : d), update: async (k, v) => (v === undefined ? store.delete(k) : store.set(k, v)) } };
}

describe('Edge toggle extension core', () => {
  test('enable: sets settings, installs the hook, registers the Edge MCP server', async () => {
    const f = fakeVscode();
    const t = new EdgeToggle({ vscode: f.vscode, context: fakeContext(), root, home: tempDir('home') });
    assert.deepEqual(t.mcpDefinitions(), [], 'no MCP server while off');
    const warnings = await t.enable();
    assert.deepEqual(warnings, []);
    for (const [k, v] of Object.entries(MANAGED_SETTINGS)) assert.equal(f.global[k], v);
    assert.equal(f.global[HOOKS_SETTING][HOOKS_DIR_SETTING_VALUE], true);
    assert.equal(f.global[HOOKS_SETTING]['.github/hooks'], true, 'default hook locations must be preserved');
    const hook = JSON.parse(fs.readFileSync(t.paths.localFile, 'utf8'));
    assert.match(hook.hooks.PreToolUse[0].command, /block-integrated-browser\.mjs/);
    const [def] = t.mcpDefinitions();
    assert.equal(def.command, 'node');
    assert.equal(def.args[0], path.join(root, 'bin/edge-mcp.mjs'));
    assert.deepEqual(def.args.slice(1, 3), ['--port', '9222']);
    assert.ok(def.args.includes('--headless'), 'background (no window) is the default so Edge cannot take keyboard focus');
  });

  test('enable installs a Copilot-harness hook that really blocks the integrated browser (and nothing else), without needing node', async () => {
    const t = new EdgeToggle({ vscode: fakeVscode().vscode, context: fakeContext(), root, home: tempDir('home') });
    await t.enable();
    const cfg = JSON.parse(fs.readFileSync(t.paths.copilotJson, 'utf8'));
    assert.equal(cfg.version, 1);
    const entry = cfg.hooks.preToolUse[0];
    assert.equal(entry.type, 'command');
    assert.ok(entry.bash.includes(t.paths.copilotSh) && entry.powershell.includes(t.paths.copilotPs1), 'absolute paths into the hooks dir, not into the extension folder');
    assert.ok(!entry.bash.includes(root), 'must survive the extension being updated or uninstalled');
    // run exactly what the harness runs, in an empty environment (no PATH entry for node)
    const run = toolName => {
      const r = spawnSync('/bin/bash', ['-c', entry.bash.replace(/^bash /, '/bin/bash ')], { input: JSON.stringify({ toolName, toolArgs: '{}' }), env: { HOME: t.paths.copilotDir }, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    };
    for (const name of ['openBrowserPage', 'readPage', 'runPlaywrightCode']) {
      const d = run(name);
      assert.equal(d.permissionDecision, 'deny', name);
      assert.match(d.permissionDecisionReason, /browser_navigate/);
    }
    for (const name of ['browser_navigate', 'Microsoft-Edge-browser_handle_dialog', 'bash', 'edge_status']) assert.deepEqual(run(name), {}, `${name} must be left alone`);
  });

  test('refresh rewrites the hooks for a new install location; disable removes only what we created', async () => {
    const home = tempDir('home');
    const t = new EdgeToggle({ vscode: fakeVscode().vscode, context: fakeContext(), root, home });
    fs.mkdirSync(t.paths.copilotDir, { recursive: true });
    fs.writeFileSync(path.join(t.paths.copilotDir, 'mine.json'), '{"version":1,"hooks":{}}');
    await t.enable();
    fs.rmSync(t.paths.copilotSh);
    t.refresh();
    assert.ok(fs.existsSync(t.paths.copilotSh), 'refresh restores a deleted script');
    await t.disable();
    assert.ok(!fs.existsSync(t.paths.copilotJson));
    assert.ok(fs.existsSync(path.join(t.paths.copilotDir, 'mine.json')), "the user's own hook file is untouched");
  });

  test('disable tells the user when their own setting keeps the integrated browser tools off', async () => {
    const f = fakeVscode({ 'workbench.browser.enableChatTools': false });
    const t = new EdgeToggle({ vscode: f.vscode, context: fakeContext(), root, home: tempDir('home') });
    await t.enable();
    const warnings = await t.disable();
    assert.equal(f.global['workbench.browser.enableChatTools'], false);
    assert.match(warnings.join(' '), /already false before you turned Edge on/);
    const g = fakeVscode();
    const t2 = new EdgeToggle({ vscode: g.vscode, context: fakeContext(), root, home: tempDir('home') });
    await t2.enable();
    assert.deepEqual(await t2.disable(), [], 'no warning when it was not the user\'s own setting');
  });

  test('turning off while already off leaves the user\'s own browser settings alone', async () => {
    const f = fakeVscode({ 'workbench.externalBrowser': 'chrome', 'workbench.browser.enableChatTools': true });
    const t = new EdgeToggle({ vscode: f.vscode, context: fakeContext(), root, home: tempDir('home') });
    assert.equal(t.enabled, false);
    assert.deepEqual(await t.disable(), []);
    assert.equal(f.global['workbench.externalBrowser'], 'chrome');
    assert.equal(f.global['workbench.browser.enableChatTools'], true);
  });

  test('deleteData closes Edge first, deletes only the folders it is given and leaves unsafe ones alone', async () => {
    const t = new EdgeToggle({ vscode: fakeVscode().vscode, context: fakeContext(), root, home: tempDir('home') });
    const base = tempDir('data');
    const mine = path.join(base, 'edge-mcp');
    const other = path.join(base, 'something-else');
    fs.mkdirSync(path.join(mine, 'profile'), { recursive: true });
    fs.mkdirSync(other, { recursive: true });
    const order = [];
    const results = await t.deleteData({
      closeBrowser: async () => order.push(fs.existsSync(mine) ? 'closed-while-data-still-there' : 'closed-after-delete'),
      dirs: [{ dir: mine, what: 'profile', safe: true }, { dir: other, what: 'custom', safe: false }],
    });
    assert.deepEqual(order, ['closed-while-data-still-there']);
    assert.deepEqual(results.map(r => r.status), ['deleted', 'skipped']);
    assert.ok(!fs.existsSync(mine) && fs.existsSync(other));
    // a failure to close Edge (for example one this extension did not start) must not stop the cleanup
    fs.mkdirSync(mine, { recursive: true });
    const again = await t.deleteData({ closeBrowser: async () => { throw new Error('not ours'); }, dirs: [{ dir: mine, what: 'profile', safe: true }] });
    assert.equal(again[0].status, 'deleted');
  });

  test('disable restores the previous values exactly (including "unset")', async () => {
    const f = fakeVscode({ 'workbench.browser.enableChatTools': true, 'workbench.externalBrowser': 'chrome', 'editor.tabSize': 4 });
    const t = new EdgeToggle({ vscode: f.vscode, context: fakeContext(), root, home: tempDir('home') });
    await t.enable();
    await t.enable(); // idempotent: must not overwrite the saved originals with our own values
    await t.disable();
    assert.equal(f.global['workbench.browser.enableChatTools'], true);
    assert.equal(f.global['workbench.externalBrowser'], 'chrome');
    assert.ok(!('workbench.browser.openLocalhostLinks' in f.global), 'a setting that was unset must be unset again');
    assert.ok(!(HOOKS_SETTING in f.global), 'hook locations back to defaults');
    assert.equal(f.global['editor.tabSize'], 4);
    assert.ok(!fs.existsSync(t.paths.localFile));
    assert.ok(!fs.existsSync(t.paths.copilotJson) && !fs.existsSync(t.paths.copilotSh) && !fs.existsSync(t.paths.copilotDir), 'the Copilot hook and the hooks dir we created are gone');
    assert.deepEqual(t.mcpDefinitions(), []);
  });

  test('disable keeps hook locations the user added themselves', async () => {
    const f = fakeVscode({ [HOOKS_SETTING]: { '.github/hooks': true, 'my/hooks': true } });
    const t = new EdgeToggle({ vscode: f.vscode, context: fakeContext(), root, home: tempDir('home') });
    await t.enable();
    await t.disable();
    assert.deepEqual(f.global[HOOKS_SETTING], { '.github/hooks': true, 'my/hooks': true });
  });

  test('toggle flips state, fires change events, and warns about workspace overrides', async () => {
    const f = fakeVscode();
    f.workspace['workbench.browser.enableChatTools'] = true;
    const t = new EdgeToggle({ vscode: f.vscode, context: fakeContext(), root, home: tempDir('home') });
    let fired = 0;
    t.onDidChange(() => fired++);
    const w = await t.toggle();
    assert.equal(t.enabled, true);
    assert.match(w[0], /overridden by this workspace/);
    await t.toggle();
    assert.equal(t.enabled, false);
    assert.equal(fired, 2);
  });

  test('server args follow the extension settings', async () => {
    const f = fakeVscode({ 'edgeBrowser.mode': 'extension', 'edgeBrowser.port': 9444, 'edgeBrowser.profileDirectory': 'Profile 1', 'edgeBrowser.userDataDir': '/custom' });
    const t = new EdgeToggle({ vscode: f.vscode, context: fakeContext(), root, home: tempDir('home') });
    assert.deepEqual(t.serverArgs().slice(1), ['--mode', 'extension', '--port', '9444', '--profile-directory', 'Profile 1', '--headless'], 'extension mode must ignore a custom user data dir');
    const shown = fakeVscode({ 'edgeBrowser.showWindow': true });
    assert.ok(!new EdgeToggle({ vscode: shown.vscode, context: fakeContext(), root, home: tempDir('home') }).serverArgs().includes('--headless'));
  });

  test('status bar profile label reflects the dedicated profile, a real profile, and a missing extension', async () => {
    const f = fakeVscode();
    const t = new EdgeToggle({ vscode: f.vscode, context: fakeContext(), root, home: tempDir('home') });
    t.listProfiles = async () => ({ profiles: [{ dir: 'Default', name: 'Work', user: 'a@x.com', lastUsed: true, extensionInstalled: false }, { dir: 'Profile 1', name: 'Personal', lastUsed: false, extensionInstalled: true }] });
    assert.equal((await t.profileLabel()).text, 'Dedicated (background)');
    await t.useRealProfile('Profile 1');
    assert.deepEqual(await t.profileLabel().then(l => [l.kind, l.text, l.installed]), ['real', 'Personal', true]);
    await t.useRealProfile('');
    const unset = await t.profileLabel();
    assert.deepEqual([unset.text, unset.installed], ['Work', false], 'empty profile = last used');
    assert.match(unset.tooltip, /NOT installed/);
  });

  test('profile selection switches between the dedicated profile and a real one', async () => {
    const f = fakeVscode();
    const t = new EdgeToggle({ vscode: f.vscode, context: fakeContext(), root, home: tempDir('home') });
    let fired = 0;
    t.onDidChange(() => fired++);
    assert.equal(t.selection().profile, undefined);
    await t.useRealProfile('Profile 1');
    assert.equal(f.global['edgeBrowser.mode'], 'extension');
    assert.equal(t.selection().profile, 'Profile 1');
    assert.deepEqual(t.serverArgs().slice(1, 6), ['--mode', 'extension', '--port', '9222', '--profile-directory']);
    await t.useDedicatedProfile();
    assert.equal(f.global['edgeBrowser.mode'], 'launch');
    assert.ok(!('edgeBrowser.profileDirectory' in f.global));
    assert.equal(t.selection().profile, undefined);
    assert.equal(fired, 2);
  });
});

describe('extension manifest', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  test('contributes the commands, provider and settings the code uses', () => {
    const ids = pkg.contributes.commands.map(c => c.command);
    for (const c of ['edgeBrowser.toggle', 'edgeBrowser.enable', 'edgeBrowser.disable', 'edgeBrowser.openEdge', 'edgeBrowser.showStatus', 'edgeBrowser.selectProfile', 'edgeBrowser.toggleWindow', 'edgeBrowser.uninstall']) assert.ok(ids.includes(c), c);
    assert.equal(pkg.contributes.mcpServerDefinitionProviders[0].id, 'edgeBrowser.server');
    assert.ok(fs.existsSync(path.join(root, pkg.main)));
    assert.deepEqual(pkg.extensionKind, ['workspace']);
  });
});
