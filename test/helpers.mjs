import { spawn, execFileSync } from 'node:child_process';
import readline from 'node:readline';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findEdge, defaultProfileDir, isWSL, windowsToWslPath } from '../src/platform.mjs';
import { startTunnel } from '../src/wsl-tunnel.mjs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const edgePath = findEdge();

/** Minimal MCP stdio client. */
export class McpClient {
  constructor(args = [], env = {}) {
    this.proc = spawn(process.execPath, [path.join(root, 'bin', 'edge-mcp.mjs'), ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
      cwd: env.EDGE_MCP_CWD ?? os.tmpdir(),
    });
    this.stderr = '';
    this.proc.stderr.on('data', d => (this.stderr += d));
    this.waiters = new Map();
    this.id = 0;
    readline.createInterface({ input: this.proc.stdout }).on('line', line => {
      const m = JSON.parse(line);
      this.waiters.get(m.id)?.(m);
      this.waiters.delete(m.id);
    });
  }

  request(method, params, timeoutMs = 90000) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout: ${method}\n${this.stderr}`)), timeoutMs);
      this.waiters.set(id, m => {
        clearTimeout(t);
        resolve(m);
      });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  async initialize() {
    const r = await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    return r.result;
  }

  async tools() {
    return (await this.request('tools/list')).result.tools;
  }

  /** Returns { isError, text, content }. */
  async call(name, args = {}) {
    const m = await this.request('tools/call', { name, arguments: args });
    if (m.error) throw new Error(m.error.message);
    const content = m.result.content ?? [];
    return { isError: !!m.result.isError, content, text: content.filter(c => c.type === 'text').map(c => c.text).join('\n') };
  }

  async close() {
    this.proc.kill();
    await new Promise(r => (this.proc.exitCode !== null ? r() : this.proc.once('exit', r)));
  }
}

/** Test-only profile dir (Windows path when Edge is the Windows build). */
export function testProfileDir(tag) {
  const base = defaultProfileDir(edgePath);
  const sep = base.includes('\\') ? '\\' : path.sep;
  return `${path.dirname(base.replace(/\\/g, '/')).replace(/\//g, sep)}${sep}test-${tag}-${process.pid}`;
}

async function cdp(wsUrl, method) {
  await new Promise(resolve => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method }));
    ws.onmessage = () => {
      ws.close();
      resolve();
    };
    ws.onerror = resolve;
    setTimeout(resolve, 5000);
  });
}

/** Ask the Edge on a debug port to quit (used for teardown and to simulate the user closing Edge). */
export async function closeEdge(port) {
  const tunnel = isWSL() && /\.exe$/i.test(edgePath) ? await startTunnel(port) : undefined;
  try {
    const v = await fetch(`http://127.0.0.1:${tunnel?.port ?? port}/json/version`, { signal: AbortSignal.timeout(5000) }).then(r => r.json());
    const wsUrl = new URL(v.webSocketDebuggerUrl);
    wsUrl.port = String(tunnel?.port ?? port);
    await cdp(wsUrl.toString(), 'Browser.close');
  } catch {
    // already gone
  } finally {
    tunnel?.close();
  }
  await new Promise(r => setTimeout(r, 2500));
}

export function tempDir(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `edge-mcp-${tag}-`));
}

export function removeProfile(dir) {
  try {
    fs.rmSync(dir.includes('\\') && isWSL() ? windowsToWslPath(dir) : dir, { recursive: true, force: true });
  } catch {
    // best effort
  }
}

/** Start a plain Edge (no debug port) on a profile, like a user opening it by hand. Returns a stop() that kills it. */
export function startPlainEdge(profile) {
  const child = spawn(edgePath, ['--headless=new', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  return () => {
    if (isWSL() && /\.exe$/i.test(edgePath)) {
      const tag = profile.split('\\').pop();
      try {
        execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | ? { $_.CommandLine -match '${tag}' } | % { Stop-Process -Id $_.ProcessId -Force -EA SilentlyContinue }`], { stdio: 'ignore', timeout: 30000 });
      } catch {
        // best effort
      }
    } else {
      try {
        process.kill(-child.pid);
      } catch {
        // already gone
      }
    }
  };
}
