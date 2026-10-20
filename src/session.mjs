import fs from 'node:fs';
import path from 'node:path';
import { startTunnel } from './wsl-tunnel.mjs';
import { describePlatform, defaultProfileDir, stateFile, edgeIsWindowsFromWSL, findEdge, isWSL } from './platform.mjs';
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
    this.mutex = Promise.resolve();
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
    const args = ['--browser', 'msedge'];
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
      return;
    }
    if (!this.edgePath && mode === 'launch') throw new Error('Microsoft Edge was not found. Install Edge or pass --edge-path / set EDGE_PATH.');
    await this.startTunnelIfNeeded();

    let version = await probe(this.localPort);
    if (!version) {
      if (mode === 'attach' || this.cfg.noLaunch) {
        throw new Error(`No Edge debug endpoint on 127.0.0.1:${port}. Start Edge with --remote-debugging-port=${port} --remote-debugging-address=127.0.0.1 and a non-default --user-data-dir, or use mode "launch" so edge-mcp starts it for you.`);
      }
      this.log(`launching Edge (profile ${this.userDataDir})`);
      launchEdge({ edgePath: this.edgePath, port, userDataDir: this.userDataDir, profileDirectory: this.cfg.profileDirectory, headless: this.cfg.headless, startUrl: this.cfg.startUrl });
      version = await waitForEndpoint(this.localPort);
      if (version) this.rememberLaunched(version);
      else throw new Error(`Edge was started but its debug endpoint on 127.0.0.1:${port} never came up. If Edge was already running with this profile without a debug port, close it and retry.`);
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
    if (restarted) await proxy.restartChild('Edge was restarted');
    this.lastError = undefined;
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
      s.note = 'Extension mode: Edge is connected per session through the Playwright extension. Use browser_tabs to list/select tabs; the extension connect page in Edge asks you to authorize one.';
      return s;
    }
    if (this.usesTunnel) await this.startTunnelIfNeeded().catch(e => (s.error = e.message));
    const version = await probe(this.localPort);
    if (!version) {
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
