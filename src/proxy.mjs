import { spawn } from 'node:child_process';
import readline from 'node:readline';

/**
 * Transparent stdio MCP proxy in front of a child MCP server (@playwright/mcp). It
 *  - adds our own tools (edge_status / edge_connect) to tools/list and serves them itself,
 *  - runs `beforeCall` before every other tool call (lazy Edge launch / reconnect / authorization),
 *  - restarts the child (replaying the MCP handshake) when the browser connection must be rebuilt.
 * MCP stdio framing is one JSON message per line.
 */
export class McpProxy {
  constructor({ childCommand, childArgs, ownTools, callOwnTool, beforeCall, instructions, log = () => {} }) {
    Object.assign(this, { childCommand, childArgs, ownTools, callOwnTool, beforeCall, instructions, log });
    this.child = undefined;
    this.pending = new Map(); // id -> method, for requests forwarded to the child
    this.listIds = new Set();
    this.initIds = new Set();
    this.internal = new Map();
    this.initMsg = undefined;
    this.initializedMsg = undefined;
    this.restarting = undefined;
    this.counter = 0;
    this.stopped = false;
  }

  start() {
    this.spawnChild();
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on('line', line => void this.onClientLine(line));
    rl.on('close', () => this.stop());
    process.on('SIGTERM', () => this.stop());
    process.on('SIGINT', () => this.stop());
  }

  stop() {
    this.stopped = true;
    this.child?.kill();
    setTimeout(() => process.exit(0), 100).unref();
  }

  send(msg) {
    process.stdout.write(JSON.stringify(msg) + '\n');
  }

  spawnChild() {
    const args = this.childArgs();
    this.spawnedArgs = JSON.stringify(args);
    const child = spawn(this.childCommand, args, { stdio: ['pipe', 'pipe', 'inherit'] });
    this.child = child;
    readline.createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => this.onChildLine(child, line));
    child.stdin.on('error', () => {});
    child.on('exit', code => {
      if (this.child !== child) return;
      this.child = undefined;
      this.failPending(`Playwright MCP process exited (code ${code}). It will be restarted on the next call.`);
      if (!this.stopped && this.initMsg === undefined) this.stop();
    });
  }

  failPending(message) {
    for (const [id] of this.pending) this.send({ jsonrpc: '2.0', id, error: { code: -32000, message } });
    this.pending.clear();
  }

  onChildLine(child, line) {
    if (child !== this.child || !line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    const isResponse = msg.id !== undefined && msg.method === undefined;
    if (isResponse) {
      const waiter = this.internal.get(msg.id);
      if (waiter) {
        this.internal.delete(msg.id);
        waiter(msg);
        return;
      }
      this.pending.delete(msg.id);
      if (this.listIds.delete(msg.id) && msg.result?.tools) msg.result.tools.push(...this.ownTools);
      if (this.initIds.delete(msg.id) && msg.result) {
        msg.result.instructions = [msg.result.instructions, this.instructions].filter(Boolean).join('\n\n');
      }
    }
    this.send(msg);
  }

  forward(msg) {
    if (msg.id !== undefined && msg.method) this.pending.set(msg.id, msg.method);
    this.child.stdin.write(JSON.stringify(msg) + '\n');
  }

  async ensureChild() {
    if (this.restarting) await this.restarting;
    if (!this.child) await this.restartChild('child not running');
  }

  restartChild(reason) {
    if (this.restarting) return this.restarting;
    this.restarting = (async () => {
      this.log(`restarting Playwright MCP: ${reason}`);
      const old = this.child;
      this.child = undefined;
      old?.kill();
      this.failPending(`Browser connection was reset (${reason}). Retry the call.`);
      this.spawnChild();
      if (this.initMsg) {
        const id = `edge-mcp-init-${++this.counter}`;
        const done = new Promise(resolve => this.internal.set(id, resolve));
        this.child.stdin.write(JSON.stringify({ ...this.initMsg, id }) + '\n');
        await done;
        if (this.initializedMsg) this.child.stdin.write(JSON.stringify(this.initializedMsg) + '\n');
      }
    })().finally(() => {
      this.restarting = undefined;
    });
    return this.restarting;
  }

  toolError(id, text) {
    this.send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text }] } });
  }

  async onClientLine(line) {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    try {
      if (msg.method === 'initialize') {
        this.initMsg = msg;
        this.initIds.add(msg.id);
      } else if (msg.method === 'notifications/initialized') {
        this.initializedMsg = msg;
      } else if (msg.method === 'tools/list') {
        this.listIds.add(msg.id);
      } else if (msg.method === 'tools/call') {
        const name = msg.params?.name;
        if (this.ownTools.some(t => t.name === name)) {
          let result;
          try {
            result = await this.callOwnTool(name, msg.params?.arguments ?? {}, this);
          } catch (e) {
            result = { isError: true, content: [{ type: 'text', text: String(e?.message ?? e) }] };
          }
          this.send({ jsonrpc: '2.0', id: msg.id, result });
          return;
        }
        try {
          await this.beforeCall(name, this);
          if (this.spawnedArgs !== JSON.stringify(this.childArgs())) await this.restartChild('browser endpoint changed');
        } catch (e) {
          this.toolError(msg.id, String(e?.message ?? e));
          return;
        }
      }
      await this.ensureChild();
      this.forward(msg);
    } catch (e) {
      if (msg.id !== undefined) this.send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String(e?.message ?? e) } });
    }
  }
}
