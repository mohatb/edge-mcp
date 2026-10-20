'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

/** VS Code settings that route Copilot and localhost links away from the integrated browser. */
const MANAGED_SETTINGS = {
  'workbench.browser.enableChatTools': false,
  'workbench.browser.openLocalhostLinks': false,
  'workbench.externalBrowser': 'edge',
};
const HOOKS_SETTING = 'chat.hookFilesLocations';
const HOOKS_DIR_SETTING_VALUE = '~/.edge-mcp/hooks'; // this setting only accepts home-relative or workspace-relative paths
const HOOKS_DIR = path.join(os.homedir(), '.edge-mcp', 'hooks');
const HOOK_FILE = path.join(HOOKS_DIR, 'edge-only-browser.json');
const STATE_ENABLED = 'edgeBrowser.enabled';
const STATE_SAVED = 'edgeBrowser.savedSettings';

const sameKeys = (a, b) => JSON.stringify(Object.keys(a).sort()) === JSON.stringify(Object.keys(b).sort());

/** Arguments for bin/edge-mcp.mjs derived from the extension's settings. */
function serverArgs(root, cfg) {
  const args = [path.join(root, 'bin', 'edge-mcp.mjs')];
  const mode = cfg.get('mode', 'launch');
  if (mode !== 'launch') args.push('--mode', mode);
  args.push('--port', String(cfg.get('port', 9222)));
  for (const [key, flag] of [['profileDirectory', '--profile-directory'], ['userDataDir', '--user-data-dir'], ['edgePath', '--edge-path']]) {
    const v = cfg.get(key, '');
    if (v) args.push(flag, v);
  }
  if (cfg.get('headless', false)) args.push('--headless');
  if (cfg.get('allowAttach', false)) args.push('--allow-attach');
  return args;
}

class EdgeToggle {
  constructor({ vscode, context, root, log = () => {} }) {
    this.vscode = vscode;
    this.state = context.globalState;
    this.root = root;
    this.log = log;
    this.emitter = new vscode.EventEmitter();
    this.onDidChange = this.emitter.event;
    this.warnings = [];
  }

  get enabled() {
    return this.state.get(STATE_ENABLED, false);
  }

  config(section) {
    return this.vscode.workspace.getConfiguration(section);
  }

  serverArgs() {
    return serverArgs(this.root, this.config('edgeBrowser'));
  }

  mcpDefinitions() {
    if (!this.enabled) return [];
    const args = this.serverArgs();
    const version = `${require(path.join(this.root, 'package.json')).version}+${Buffer.from(args.join('\0')).toString('base64url').slice(-12)}`;
    return [new this.vscode.McpStdioServerDefinition('Microsoft Edge', 'node', args, {}, version)];
  }

  writeHookFile() {
    const hookScript = path.join(this.root, 'src', 'hook', 'block-integrated-browser.mjs');
    fs.mkdirSync(HOOKS_DIR, { recursive: true });
    fs.writeFileSync(HOOK_FILE, JSON.stringify({ hooks: { PreToolUse: [{ type: 'command', command: `node ${JSON.stringify(hookScript)}`, timeout: 10 }] } }, null, 2) + '\n');
  }

  async setHookLocation(on) {
    const cfg = this.config();
    const i = cfg.inspect(HOOKS_SETTING);
    const target = this.vscode.ConfigurationTarget.Global;
    if (on) {
      // A user value replaces the default locations (.github/hooks, ...), so start from them unless the user already has their own list.
      await cfg.update(HOOKS_SETTING, { ...(i?.globalValue ?? i?.defaultValue ?? {}), [HOOKS_DIR_SETTING_VALUE]: true }, target);
      return;
    }
    const rest = { ...(i?.globalValue ?? {}) };
    delete rest[HOOKS_DIR_SETTING_VALUE];
    const isJustDefaults = sameKeys(rest, i?.defaultValue ?? {});
    await cfg.update(HOOKS_SETTING, Object.keys(rest).length === 0 || isJustDefaults ? undefined : rest, target);
  }

  async enable() {
    const cfg = this.config();
    this.warnings = [];

    if (!this.state.get(STATE_SAVED)) {
      const saved = {};
      for (const key of Object.keys(MANAGED_SETTINGS)) saved[key] = cfg.inspect(key)?.globalValue ?? null;
      await this.state.update(STATE_SAVED, saved);
    }
    for (const [key, value] of Object.entries(MANAGED_SETTINGS)) {
      try {
        await cfg.update(key, value, this.vscode.ConfigurationTarget.Global);
        const i = cfg.inspect(key);
        const override = i?.workspaceFolderValue ?? i?.workspaceValue;
        if (override !== undefined && override !== value) this.warnings.push(`${key} is overridden by this workspace's settings (${JSON.stringify(override)}).`);
      } catch (e) {
        this.warnings.push(`Could not set ${key}: ${e.message}`);
      }
    }
    try {
      this.writeHookFile();
      await this.setHookLocation(true);
    } catch (e) {
      this.warnings.push(`Could not install the integrated-browser guard hook: ${e.message}`);
    }
    await this.state.update(STATE_ENABLED, true);
    this.emitter.fire();
    return this.warnings;
  }

  async disable() {
    const cfg = this.config();
    this.warnings = [];
    const saved = this.state.get(STATE_SAVED) ?? {};
    for (const key of Object.keys(MANAGED_SETTINGS)) {
      try {
        await cfg.update(key, saved[key] ?? undefined, this.vscode.ConfigurationTarget.Global);
      } catch (e) {
        this.warnings.push(`Could not restore ${key}: ${e.message}`);
      }
    }
    try {
      await this.setHookLocation(false);
    } catch (e) {
      this.warnings.push(`Could not remove the hook location: ${e.message}`);
    }
    try {
      fs.rmSync(HOOKS_DIR, { recursive: true, force: true });
      fs.rmdirSync(path.dirname(HOOKS_DIR)); // only succeeds when nothing else lives there
    } catch {
      // directory not empty / already gone
    }
    await this.state.update(STATE_SAVED, undefined);
    await this.state.update(STATE_ENABLED, false);
    this.emitter.fire();
    return this.warnings;
  }

  toggle() {
    return this.enabled ? this.disable() : this.enable();
  }

  /** Re-point the hook at the current extension install (the path changes on every update). */
  refresh() {
    if (!this.enabled) return;
    try {
      this.writeHookFile();
    } catch (e) {
      this.log(`hook refresh failed: ${e.message}`);
    }
  }

  async session() {
    const { parseConfig } = await import(pathToFileURL(path.join(this.root, 'src', 'config.mjs')).href);
    const { EdgeSession } = await import(pathToFileURL(path.join(this.root, 'src', 'session.mjs')).href);
    return new EdgeSession(parseConfig(this.serverArgs().slice(1)), this.log);
  }

  /** Start (or reuse) the dedicated Edge and optionally open a URL in it. */
  async openEdge(url) {
    const session = await this.session();
    try {
      await session.ensureReady({ restartChild: async () => {} });
      if (url) await fetch(`${session.endpoint}/json/new?${encodeURIComponent(url)}`, { method: 'PUT', signal: AbortSignal.timeout(5000) });
      return await session.status();
    } finally {
      session.close();
    }
  }

  async status() {
    const session = await this.session();
    try {
      return { enabled: this.enabled, warnings: this.warnings, ...(await session.status()) };
    } finally {
      session.close();
    }
  }
}

module.exports = { EdgeToggle, MANAGED_SETTINGS, HOOKS_SETTING, HOOKS_DIR, HOOK_FILE, HOOKS_DIR_SETTING_VALUE, serverArgs };
