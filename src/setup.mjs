import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INSTRUCTIONS } from './tools.mjs';
import { defaultProfileDir, findEdge, isWSL, stateFile, windowsToWslPath } from './platform.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARK_START = '<!-- edge-mcp:start -->';
const MARK_END = '<!-- edge-mcp:end -->';

export const VSCODE_SETTINGS = {
  'workbench.browser.enableChatTools': false,
  'workbench.browser.openLocalhostLinks': false,
  'workbench.externalBrowser': 'edge',
  'workbench.browser.showInTitleBar': false,
};

function stripJsonc(text) {
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === '\\') out += text[++i];
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      inStr = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

function mergeJson(file, mutate) {
  let data = {};
  if (fs.existsSync(file)) {
    const text = fs.readFileSync(file, 'utf8');
    if (/\/\/|\/\*/.test(text.replace(/"(?:[^"\\]|\\.)*"/g, ''))) {
      throw new Error(`${file} contains comments; add the entries manually (see README) to keep your comments.`);
    }
    data = JSON.parse(stripJsonc(text) || '{}');
  }
  mutate(data);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

export function setup(cfg, log = console.log) {
  const dir = path.resolve(cfg.dir ?? process.cwd());
  const inPackage = dir === root;
  const bin = inPackage ? '${workspaceFolder}/bin/edge-mcp.mjs' : path.join(root, 'bin', 'edge-mcp.mjs');
  const hookDir = inPackage ? './src/hook/copilot' : path.join(root, 'src', 'hook', 'copilot');
  const hookScript = ext => `${hookDir}/edge-mcp-block-integrated-browser.${ext}`.replace(/\\/g, '/');
  const serverArgs = [bin, ...(cfg.mode !== 'launch' ? ['--mode', cfg.mode] : []), ...(cfg.port !== 9222 ? ['--port', String(cfg.port)] : [])];

  const steps = [
    ['.vscode/mcp.json', data => {
      data.servers = { ...data.servers, edge: { type: 'stdio', command: 'node', args: serverArgs } };
    }],
    ['.vscode/settings.json', data => Object.assign(data, VSCODE_SETTINGS)],
    ['.github/hooks/edge-only-browser.json', data => {
      // Copilot harness format (what VS Code's agent sessions read). Plain shell scripts: a hook that cannot start makes Copilot deny every tool call.
      data.version = 1;
      data.hooks = {
        ...data.hooks,
        preToolUse: [{
          type: 'command',
          bash: `bash ${JSON.stringify(hookScript('sh'))}`,
          powershell: `powershell -NoProfile -ExecutionPolicy Bypass -File ${JSON.stringify(hookScript('ps1'))}`,
          timeoutSec: 10,
        }],
      };
    }],
  ];
  for (const [rel, mutate] of steps) {
    try {
      mergeJson(path.join(dir, rel), mutate);
      log(`updated ${rel}`);
    } catch (e) {
      log(`SKIPPED ${rel}: ${e.message}`);
    }
  }

  const instr = path.join(dir, '.github', 'copilot-instructions.md');
  const block = `${MARK_START}\n## Browser\n${INSTRUCTIONS}\n${MARK_END}`;
  let existing = fs.existsSync(instr) ? fs.readFileSync(instr, 'utf8') : '';
  existing = existing.includes(MARK_START)
    ? existing.replace(new RegExp(`${MARK_START}[\\s\\S]*?${MARK_END}`), () => block)
    : (existing ? existing.replace(/\s*$/, '\n\n') : '') + block + '\n';
  fs.mkdirSync(path.dirname(instr), { recursive: true });
  fs.writeFileSync(instr, existing);
  log('updated .github/copilot-instructions.md');
  log('\nDone. Reload the VS Code window, open Copilot Chat in Agent mode, and start the "edge" server (MCP: List Servers) if it is not running.');
}

const isEmpty = o => Object.keys(o).length === 0;

function revertJson(file, mutate, log) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  if (/\/\/|\/\*/.test(text.replace(/"(?:[^"\\]|\\.)*"/g, ''))) {
    log(`SKIPPED ${path.relative(process.cwd(), file)}: contains comments, remove the edge-mcp entries manually (see README)`);
    return;
  }
  const data = JSON.parse(stripJsonc(text) || '{}');
  mutate(data);
  if (isEmpty(data)) fs.rmSync(file);
  else fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  log(`reverted ${path.relative(dir0(file), file)}`);
}

const dir0 = file => path.dirname(path.dirname(file));

function rmdirIfEmpty(d) {
  try {
    fs.rmdirSync(d);
  } catch {
    // not empty or missing
  }
}

/** Undo `setup` in a workspace; with --purge also delete the dedicated Edge profile and recorded state. */
export function uninstall(cfg, log = console.log) {
  const dir = path.resolve(cfg.dir ?? process.cwd());

  revertJson(path.join(dir, '.vscode', 'mcp.json'), data => {
    if (data.servers) {
      delete data.servers.edge;
      if (isEmpty(data.servers)) delete data.servers;
    }
  }, log);
  revertJson(path.join(dir, '.vscode', 'settings.json'), data => {
    for (const k of Object.keys(VSCODE_SETTINGS)) delete data[k];
  }, log);

  const hookFile = path.join(dir, '.github', 'hooks', 'edge-only-browser.json');
  if (fs.existsSync(hookFile)) {
    fs.rmSync(hookFile);
    log('removed .github/hooks/edge-only-browser.json');
  }

  const instr = path.join(dir, '.github', 'copilot-instructions.md');
  if (fs.existsSync(instr)) {
    const text = fs.readFileSync(instr, 'utf8');
    if (text.includes(MARK_START)) {
      const rest = text.replace(new RegExp(`\\n*${MARK_START}[\\s\\S]*?${MARK_END}\\n*`), () => '\n').trim();
      if (rest) fs.writeFileSync(instr, rest + '\n');
      else fs.rmSync(instr);
      log('removed the edge-mcp block from .github/copilot-instructions.md');
    }
  }
  for (const d of ['.vscode', path.join('.github', 'hooks'), '.github']) rmdirIfEmpty(path.join(dir, d));

  if (cfg.purge) {
    const edgePath = findEdge(cfg.edgePath);
    const profile = cfg.userDataDir ?? (edgePath ? defaultProfileDir(edgePath) : undefined);
    const targets = [];
    if (profile) {
      const p = profile.includes('\\') && isWSL() ? windowsToWslPath(profile) : profile;
      targets.push(path.dirname(p)); // .../edge-mcp (profile dir and any test profiles)
    }
    targets.push(path.dirname(stateFile()));
    for (const t of targets) {
      if (path.basename(t) !== 'edge-mcp') continue; // never delete anything we did not create
      try {
        fs.rmSync(t, { recursive: true, force: true });
        log(`deleted ${t}`);
      } catch (e) {
        log(`could not delete ${t}: ${e.message}. Close the edge-mcp Edge window and retry.`);
      }
    }
  } else {
    log('Edge profile and launch state were kept. Re-run with --purge to delete them.');
  }
  log('\nReload the VS Code window. The integrated browser tools are available to Copilot again.');
}
