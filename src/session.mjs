import fs from 'node:fs';
import path from 'node:path';
import { startTunnel } from './wsl-tunnel.mjs';
import { describePlatform, defaultProfileDir, stateFile, edgeIsWindowsFromWSL, findEdge, isWSL, PLAYWRIGHT_EXTENSION_URL, hasPlaywrightExtension, listEdgeProfiles, readablePath, realEdgeDataDir } from './platform.mjs';
import { openCdp } from './cdp.mjs';
import { launchEdge, listTabs, probe, waitForEndpoint } from './edge.mjs';

function readState(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state, null, 2), { mode: 0o600 });
}

const browserIdOf = version => version.webSocketDebuggerUrl?.split('/').pop();

export class EdgeSession {
  constructor(cfg, log = () => {}) {
    this.cfg = cfg;
    this.log = log;
    this.platform = describePlatform();
    this.edgePath = findEdge(cfg.edgePath);
    this.userDataDir = cfg.userDataDir ?? (this.edgePath ? defaultProfileDir(this.edgePath) : undefined);
    this.tunnel = undefined;
    this.browserId = undefined;
    this.lastError = undefined;
    this.readyUntil = 0;
    this.mutex = Promise.resolve();
  }

  /** Probing Edge goes through a powershell.exe tunnel under WSL (~0.5s when the connection is cold), so trust a recent success. */
  static READY_TTL_MS = 10000;

  /** Forget that Edge was reachable (called when a browser call fails or Edge disappears). */
  invalidate() {
    this.readyUntil = 0;
  }

  get usesTunnel() {
    return this.cfg.mode !== 'extension' && isWSL() && edgeIsWindowsFromWSL(this.edgePath);
  }

  /** Port on which the debug endpoint is reachable from this process (the tunnel's port under WSL). */
  get localPort() {
    return this.tunnel?.port ?? this.cfg.port;
  }

  get endpoint() {
    return `http://127.0.0.1:${this.localPort}`;
  }

  /** Under WSL /json/version advertises the Windows-side port, so build the websocket URL for the tunnel ourselves. */
  cdpEndpoint() {
    return this.usesTunnel && this.browserId ? `ws://127.0.0.1:${this.localPort}/devtools/browser/${this.browserId}` : this.endpoint;
  }

  /** CLI args for @playwright/mcp for the configured mode. */
  playwrightArgs() {
    const { mode, profileDirectory, passthrough } = this.cfg;
    // Screenshots, snapshots and logs go to a cache dir, not into whatever project is open in VS Code.
    const outputDir = path.join(path.dirname(stateFile()), 'output');
    const args = ['--browser', 'msedge', '--output-dir', outputDir, '--output-max-size', String(200 * 1024 * 1024), '--file-paths', 'absolute'];
    if (mode === 'extension') {
      args.push('--extension');
      if (this.edgePath) args.push('--executable-path', this.edgePath);
      if (this.cfg.userDataDir) args.push('--user-data-dir', this.cfg.userDataDir);
      if (profileDirectory ?? this.cfg.userDataDir) args.push('--profile-dir-name', profileDirectory ?? 'Default');
    } else {
      args.push('--cdp-endpoint', this.cdpEndpoint());
    }
    return [...args, ...passthrough];
  }

  async startTunnelIfNeeded() {
    if (this.usesTunnel && !this.tunnel) {
      this.tunnel = await startTunnel(this.cfg.port).catch(e => {
        throw new Error(`Cannot open the WSL->Windows loopback tunnel (${e.message}).`);
      });
    }
  }

  /**
   * An endpoint is "ours" only if it is the exact browser process this tool launched with the dedicated
   * profile (recorded as port + browser id). Anything else needs an explicit opt-in (--allow-attach).
   */
  trusted(version) {
    const rec = readState(stateFile())[this.cfg.port];
    return !!rec && rec.browserId === browserIdOf(version) && rec.userDataDir === this.userDataDir;
  }

  rememberLaunched(version) {
    const file = stateFile();
    writeState(file, { ...readState(file), [this.cfg.port]: { browserId: browserIdOf(version), userDataDir: this.userDataDir } });
  }

  /** Serialized: make sure an authorized Edge debug endpoint is up; restart the Playwright child if Edge was replaced. */
  ensureReady(proxy) {
    const run = this.mutex.then(() => this._ensureReady(proxy));
    this.mutex = run.catch(() => {});
    return run;
  }

  async _ensureReady(proxy) {
    const { mode, port } = this.cfg;
    if (mode === 'extension') {
      if (!this.edgePath) throw new Error('Microsoft Edge was not found. Install Edge or pass --edge-path / set EDGE_PATH.');
      this.checkExtensionInstalled();
      return;
    }
    if (Date.now() < this.readyUntil) return;
    if (!this.edgePath && mode === 'launch') throw new Error('Microsoft Edge was not found. Install Edge or pass --edge-path / set EDGE_PATH.');
    await this.startTunnelIfNeeded();

    let version = await probe(this.localPort);
    if (!version) {
      if (mode === 'attach' || this.cfg.noLaunch) {
        throw new Error(`No Edge debug endpoint on 127.0.0.1:${port}. Start Edge with --remote-debugging-port=${port} --remote-debugging-address=127.0.0.1 and a non-default --user-data-dir, or use mode "launch" so edge-mcp starts it for you.`);
      }
      this.log(`launching Edge (profile ${this.userDataDir})`);
      const launched = launchEdge({ edgePath: this.edgePath, port, userDataDir: this.userDataDir, profileDirectory: this.cfg.profileDirectory, headless: this.cfg.headless, startUrl: this.cfg.startUrl });
      version = await waitForEndpoint(this.localPort, 20000, launched.exited);
      if (version) this.rememberLaunched(version);
      else throw new Error(`Edge could not be started with a debug port on 127.0.0.1:${port}: an Edge window is already open on this profile (${this.userDataDir}) without one, so Edge handed the launch to it. Close that Edge window (it is the edge-mcp profile, not your everyday one) and retry, or pick another profile with edgeBrowser.userDataDir.`);
    }

    const trusted = mode === 'launch' && this.trusted(version);
    if (!trusted && !this.cfg.allowAttach) {
      throw new Error(
        mode === 'launch'
          ? `An Edge instance is listening on 127.0.0.1:${port} but it is not the dedicated edge-mcp profile (${this.userDataDir}). Refusing to attach without explicit authorization: pick another --port, or opt in with --allow-attach / EDGE_MCP_ALLOW_ATTACH=1.`
          : `Attaching to an existing Edge (127.0.0.1:${port}) exposes its open tabs and signed-in sessions. Add --allow-attach (or EDGE_MCP_ALLOW_ATTACH=1) to the server config to authorize it.`,
      );
    }

    const id = browserIdOf(version);
    const restarted = this.browserId && this.browserId !== id;
    this.browserId = id;
    this.readyUntil = Date.now() + EdgeSession.READY_TTL_MS;
    if (restarted) await proxy.restartChild('Edge was restarted');
    this.lastError = undefined;
  }

  /** Profile Playwright's extension connect page will open in: the configured one, else Edge's last used. */
  extensionProfile() {
    const dataDir = this.cfg.userDataDir ? readablePath(this.cfg.userDataDir) : realEdgeDataDir(this.edgePath);
    const profiles = dataDir ? listEdgeProfiles(dataDir) : [];
    const dir = this.cfg.profileDirectory ?? profiles.find(p => p.lastUsed)?.dir ?? 'Default';
    return { dataDir, dir, profile: profiles.find(p => p.dir === dir), profiles };
  }

  /** Without the Playwright extension the connect page cannot load and Playwright waits forever, so fail early with instructions. */
  checkExtensionInstalled() {
    const { dataDir, dir, profile, profiles } = this.extensionProfile();
    if (!dataDir || hasPlaywrightExtension(dataDir, dir)) return;
    const label = profile ? `"${dir}" (${profile.name}${profile.user ? `, ${profile.user}` : ''})` : `"${dir}"`;
    const others = profiles.filter(p => p.dir !== dir && hasPlaywrightExtension(dataDir, p.dir)).map(p => `"${p.dir}"`);
    throw new Error(
      `The Playwright Extension is not installed in the Edge profile ${label}, so Edge cannot be connected. ` +
        `Install it in that profile (${PLAYWRIGHT_EXTENSION_URL}; Edge asks to allow extensions from the Chrome Web Store), then retry. ` +
        (others.length ? `It is installed in ${others.join(', ')}: set the profile to one of those instead. ` : '') +
        'Or switch to the dedicated profile (mode "launch"), which needs no extension.',
    );
  }

  /** Close the Edge that edge-mcp launched (used to apply a window-mode change). Returns false when nothing is running. */
  async closeBrowser() {
    await this.startTunnelIfNeeded(); // under WSL the debug port is only reachable through the tunnel
    const version = await probe(this.localPort);
    if (!version) return false;
    if (!(this.cfg.mode === 'launch' && this.trusted(version))) throw new Error('The running Edge was not launched by edge-mcp, so it will not be closed.');
    const cdp = await openCdp(`ws://127.0.0.1:${this.localPort}/devtools/browser/${browserIdOf(version)}`);
    try {
      await cdp.send('Browser.close');
    } catch {
      // the connection drops as Edge exits
    }
    this.invalidate();
    // Wait until Edge is really gone. A single failed probe is not proof: through the WSL tunnel a probe can fail just because it was slow,
    // so require two in a row.
    const deadline = Date.now() + 15000;
    for (let misses = 0; misses < 2 && Date.now() < deadline; ) {
      misses = (await probe(this.localPort, 2500)) ? 0 : misses + 1;
      if (misses < 2) await new Promise(r => setTimeout(r, 300));
    }
    return true;
  }

  /** A minimized window is not painted, so screenshots time out. Restore it (without touching other windows). Returns true if it was restored. */
  async restoreMinimizedWindow() {
    if (this.cfg.mode === 'extension' || !this.browserId) return false;
    const cdp = await openCdp(`ws://127.0.0.1:${this.localPort}/devtools/browser/${this.browserId}`);
    try {
      const { targetInfos } = await cdp.send('Target.getTargets');
      const page = targetInfos.find(t => t.type === 'page');
      if (!page) return false;
      const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget', { targetId: page.targetId });
      if (bounds.windowState !== 'minimized') return false;
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      return true;
    } finally {
      cdp.close();
    }
  }

  async status() {
    const { mode, port } = this.cfg;
    const s = {
      mode,
      platform: this.platform,
      edgePath: this.edgePath ?? null,
      endpoint: mode === 'extension' ? null : this.endpoint,
      userDataDir: mode === 'launch' ? this.userDataDir : null,
      profileDirectory: this.cfg.profileDirectory ?? null,
      tunnel: this.usesTunnel ? 'wsl-powershell-stdio (loopback only)' : null,
      connected: false,
    };
    if (mode === 'extension') {
      const { dir, profile, dataDir } = this.extensionProfile();
      s.profileDirectory = dir;
      s.profileName = profile?.name ?? null;
      s.extensionInstalled = dataDir ? hasPlaywrightExtension(dataDir, dir) : null;
      s.note = s.extensionInstalled === false
        ? `The Playwright Extension is NOT installed in profile "${dir}": install it from ${PLAYWRIGHT_EXTENSION_URL} (browser calls fail until then).`
        : 'Extension mode: Edge is connected per session through the Playwright extension. The first browser call opens a connect tab in Edge where you click "Allow & select".';
      return s;
    }
    if (this.usesTunnel) await this.startTunnelIfNeeded().catch(e => (s.error = e.message));
    const version = await probe(this.localPort);
    if (!version) {
      this.invalidate();
      s.hint = mode === 'launch' ? 'Edge is not running; the next browser_* call (or edge_connect) will launch it.' : `Start Edge with --remote-debugging-port=${port}.`;
      return s;
    }
    s.browser = version.Browser;
    s.connected = true;
    s.authorized = (mode === 'launch' && this.trusted(version)) || this.cfg.allowAttach;
    if (s.authorized) s.tabs = await listTabs(this.localPort).catch(() => []);
    else s.hint = 'Endpoint is not the edge-mcp profile; attaching requires --allow-attach (tabs are not listed until authorized).';
    return s;
  }

  close() {
    this.tunnel?.close();
  }
}
