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
const COPILOT_HOOK_BASE = 'edge-mcp-block-integrated-browser';

/** Where hook files go. `home` is injectable so tests never touch the real ~/.edge-mcp or ~/.copilot. */
function hookPaths({ home, copilotHome }) {
  const localDir = path.join(home, '.edge-mcp', 'hooks'); // Local harness (deprecated), read through chat.hookFilesLocations
  const copilotDir = path.join(copilotHome, 'hooks'); // Copilot harness (the default one), read automatically
  return {
    localDir,
    localFile: path.join(localDir, 'edge-only-browser.json'),
    copilotDir,
    copilotJson: path.join(copilotDir, `${COPILOT_HOOK_BASE}.json`),
    copilotSh: path.join(copilotDir, `${COPILOT_HOOK_BASE}.sh`),
    copilotPs1: path.join(copilotDir, `${COPILOT_HOOK_BASE}.ps1`),
  };
}
const STATE_ENABLED = 'edgeBrowser.enabled';
const STATE_SAVED = 'edgeBrowser.savedSettings';

const sameKeys = (a, b) => JSON.stringify(Object.keys(a).sort()) === JSON.stringify(Object.keys(b).sort());

/** Arguments for bin/edge-mcp.mjs derived from the extension's settings. */
function serverArgs(root, cfg) {
  const args = [path.join(root, 'bin', 'edge-mcp.mjs')];
  const mode = cfg.get('mode', 'launch');
  if (mode !== 'launch') args.push('--mode', mode);
  args.push('--port', String(cfg.get('port', 9222)));
  // Extension mode always uses Edge's real user data dir; a custom one only applies to the dedicated profile.
  for (const [key, flag] of [['profileDirectory', '--profile-directory'], ['userDataDir', '--user-data-dir'], ['edgePath', '--edge-path']]) {
    const v = cfg.get(key, '');
    if (v && !(key === 'userDataDir' && mode === 'extension')) args.push(flag, v);
  }
  if (!cfg.get('showWindow', false)) args.push('--headless');
  if (cfg.get('allowAttach', false)) args.push('--allow-attach');
  return args;
}

class EdgeToggle {
  constructor({ vscode, context, root, log = () => {}, home, copilotHome }) {
    const base = home ?? os.homedir();
    this.paths = hookPaths({ home: base, copilotHome: copilotHome ?? (home ? path.join(home, '.copilot') : process.env.COPILOT_HOME || path.join(base, '.copilot')) });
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

  /** Hook for the Local harness (Claude-style format; only read through chat.hookFilesLocations). */
  writeHookFile() {
    const hookScript = path.join(this.root, 'src', 'hook', 'block-integrated-browser.mjs');
    fs.mkdirSync(this.paths.localDir, { recursive: true });
    fs.writeFileSync(this.paths.localFile, JSON.stringify({ hooks: { PreToolUse: [{ type: 'command', command: `node ${JSON.stringify(hookScript)}`, timeout: 10 }] } }, null, 2) + '\n');
  }

  /**
   * Hook for the Copilot harness (the default one, shared with Copilot CLI): ~/.copilot/hooks/*.json, "preToolUse".
   * The scripts are copied next to the JSON so the hook does not depend on the extension's install path (it changes on every update)
   * and needs no node: a hook that fails to start makes Copilot deny every tool call.
   */
  writeCopilotHook() {
    const { copilotDir, copilotJson, copilotSh, copilotPs1 } = this.paths;
    const src = path.join(this.root, 'src', 'hook', 'copilot');
    fs.mkdirSync(copilotDir, { recursive: true });
    fs.copyFileSync(path.join(src, `${COPILOT_HOOK_BASE}.sh`), copilotSh);
    fs.chmodSync(copilotSh, 0o755);
    fs.copyFileSync(path.join(src, `${COPILOT_HOOK_BASE}.ps1`), copilotPs1);
    const hook = {
      version: 1,
      hooks: {
        preToolUse: [
          {
            type: 'command',
            bash: `bash ${JSON.stringify(copilotSh)}`,
            powershell: `powershell -NoProfile -ExecutionPolicy Bypass -File ${JSON.stringify(copilotPs1)}`,
            timeoutSec: 10,
          },
        ],
      },
    };
    fs.writeFileSync(copilotJson, JSON.stringify(hook, null, 2) + '\n');
  }

  removeCopilotHook() {
    for (const f of [this.paths.copilotJson, this.paths.copilotSh, this.paths.copilotPs1]) fs.rmSync(f, { force: true });
    try {
      fs.rmdirSync(this.paths.copilotDir); // only succeeds when it is empty, i.e. when we created it
    } catch {
      // other hooks live there
    }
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
      this.writeCopilotHook();
    } catch (e) {
      this.warnings.push(`Could not install the integrated-browser guard hook for the Copilot harness (${this.paths.copilotDir}): ${e.message}`);
    }
    try {
      this.writeHookFile();
      await this.setHookLocation(true);
    } catch (e) {
      this.warnings.push(`Could not install the integrated-browser guard hook for the Local harness: ${e.message}`);
    }
    await this.state.update(STATE_ENABLED, true);
    this.emitter.fire();
    return this.warnings;
  }

  async disable() {
    // Already OFF: nothing of ours to undo. Running the restore anyway would unset settings the user may have changed themselves.
    if (!this.enabled) return [];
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
      this.removeCopilotHook();
    } catch (e) {
      this.warnings.push(`Could not remove the Copilot hook: ${e.message}`);
    }
    try {
      fs.rmSync(this.paths.localDir, { recursive: true, force: true });
      fs.rmdirSync(path.dirname(this.paths.localDir)); // only succeeds when nothing else lives there
    } catch {
      // directory not empty / already gone
    }
    if (saved['workbench.browser.enableChatTools'] === false) {
      this.warnings.push('workbench.browser.enableChatTools was already false before you turned Edge on, so it is false again: Copilot still has no integrated-browser tools. Set it to true if you want them.');
    }
    await this.state.update(STATE_SAVED, undefined);
    await this.state.update(STATE_ENABLED, false);
    this.emitter.fire();
    return this.warnings;
  }

  toggle() {
    return this.enabled ? this.disable() : this.enable();
  }

  /** Re-point the hooks at the current extension install (the path changes on every update). */
  refresh() {
    if (!this.enabled) return;
    for (const [what, write] of [['Copilot hook', () => this.writeCopilotHook()], ['Local hook', () => this.writeHookFile()]]) {
      try {
        write();
      } catch (e) {
        this.log(`${what} refresh failed: ${e.message}`);
      }
    }
  }

  platformModule() {
    return import(pathToFileURL(path.join(this.root, 'src', 'platform.mjs')).href);
  }

  /** Real Edge profiles with whether the Playwright extension is installed in each. */
  async listProfiles() {
    const p = await this.platformModule();
    const edgePath = p.findEdge(this.config('edgeBrowser').get('edgePath', '') || undefined);
    if (!edgePath) return { error: 'Microsoft Edge was not found. Install Edge or set edgeBrowser.edgePath.' };
    const dataDir = p.realEdgeDataDir(edgePath);
    const profiles = dataDir ? p.listEdgeProfiles(dataDir).map(x => ({ ...x, extensionInstalled: p.hasPlaywrightExtension(dataDir, x.dir) })) : [];
    return { edgePath, dataDir, profiles, extensionUrl: p.PLAYWRIGHT_EXTENSION_URL };
  }

  /** What the status bar shows for the current profile choice. */
  async profileLabel() {
    const cfg = this.config('edgeBrowser');
    if (cfg.get('mode', 'launch') !== 'extension') {
      const shown = cfg.get('showWindow', false);
      return { kind: 'dedicated', text: shown ? 'Dedicated (window)' : 'Dedicated (background)', tooltip: `Dedicated edge-mcp profile, ${shown ? 'Edge window shown (it takes keyboard focus when it starts and on tab switches)' : 'no window, never takes your keyboard'}.` };
    }
    const { profiles = [] } = await this.listProfiles();
    const dir = cfg.get('profileDirectory', '') || profiles.find(p => p.lastUsed)?.dir || 'Default';
    const p = profiles.find(x => x.dir === dir);
    const name = p?.name ?? dir;
    return {
      kind: 'real',
      dir,
      installed: p?.extensionInstalled,
      text: name,
      tooltip: `Your Edge profile "${name}" (${dir}${p?.user ? `, ${p.user}` : ''}) via the Playwright Extension. ${p?.extensionInstalled === false ? 'The extension is NOT installed in it yet: browser calls fail until you install it.' : 'You approve each session in Edge.'}`,
    };
  }

  /** Current choice: undefined profile means the dedicated edge-mcp profile. */
  selection() {
    const cfg = this.config('edgeBrowser');
    return cfg.get('mode', 'launch') === 'extension' ? { profile: cfg.get('profileDirectory', '') || '' } : { profile: undefined };
  }

  async useDedicatedProfile() {
    const cfg = this.config('edgeBrowser');
    await cfg.update('mode', 'launch', this.vscode.ConfigurationTarget.Global);
    await cfg.update('profileDirectory', undefined, this.vscode.ConfigurationTarget.Global);
    this.emitter.fire();
  }

  /** Use one of the user's real Edge profiles (its tabs and logins) through the Playwright extension. */
  async useRealProfile(dir) {
    const cfg = this.config('edgeBrowser');
    await cfg.update('mode', 'extension', this.vscode.ConfigurationTarget.Global);
    await cfg.update('profileDirectory', dir, this.vscode.ConfigurationTarget.Global);
    this.emitter.fire();
  }

  /** Open the extension's store page in the chosen profile so the user can install it (a real window: focus moves there by design). */
  async openExtensionInstallPage(dir) {
    const { edgePath, extensionUrl } = await this.listProfiles();
    const child = require('node:child_process').spawn(edgePath, [`--profile-directory=${dir}`, extensionUrl], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  }

  async setShowWindow(show) {
    await this.config('edgeBrowser').update('showWindow', show, this.vscode.ConfigurationTarget.Global);
    this.emitter.fire();
  }

  /** Close the Edge that edge-mcp launched so the next call starts it with the current window setting. */
  async restartEdge() {
    const session = await this.session();
    try {
      return await session.closeBrowser();
    } finally {
      session.close();
    }
  }

  /**
   * Delete the dedicated Edge profile (browser data and logins) and the launch record / screenshot cache.
   * Only folders named "edge-mcp" are touched; the user's own Edge profiles never are.
   * `dirs` and `closeBrowser` are injectable so tests never touch the real data or a running Edge.
   */
  async deleteData({ dirs, closeBrowser } = {}) {
    try {
      await (closeBrowser ?? (() => this.restartEdge()))();
    } catch (e) {
      this.log(`not closing Edge before deleting its data: ${e.message}`); // e.g. an Edge we did not start
    }
    const purgeModule = await import(pathToFileURL(path.join(this.root, 'src', 'purge.mjs')).href);
    const cfg = this.config('edgeBrowser');
    return purgeModule.purge(dirs ?? purgeModule.dataDirs({ edgePath: cfg.get('edgePath', '') || undefined, userDataDir: cfg.get('userDataDir', '') || undefined }));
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

module.exports = { EdgeToggle, MANAGED_SETTINGS, HOOKS_SETTING, HOOKS_DIR_SETTING_VALUE, COPILOT_HOOK_BASE, hookPaths, serverArgs };
