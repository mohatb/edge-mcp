import { spawn } from 'node:child_process';
import readline from 'node:readline';

/**
 * Transparent stdio MCP proxy in front of a child MCP server (@playwright/mcp). It
 *  - adds our own tools (edge_status / edge_connect) to tools/list and serves them itself,
 *  - runs `beforeCall` before every other tool call (lazy Edge launch / reconnect / authorization),
 *  - restarts the child (replaying the MCP handshake) when the browser connection must be rebuilt,
 *  - retries a call once when `recover` says the failure was repaired (Edge closed, window minimized),
 *  - answers a call with a clear message when the child has not replied within `watchdog(name, args).ms`
 *    (otherwise e.g. a pending extension approval blocks the client forever),
 *  - runs browser calls one at a time: a model may issue several tool calls in parallel, but they all drive one
 *    page (one mouse, one focus), so concurrent calls interfere (e.g. a hover cancelling a drag).
 * MCP stdio framing is one JSON message per line.
 */
export class McpProxy {
  constructor({ childCommand, childArgs, ownTools, patchTools, callOwnTool, beforeCall, recover, watchdog, onCallOk, instructions, log = () => {} }) {
    Object.assign(this, { childCommand, childArgs, ownTools, patchTools, callOwnTool, beforeCall, recover, watchdog, onCallOk, instructions, log });
    this.tail = Promise.resolve(); // end of the FIFO queue of browser calls
    this.calls = new Map(); // id -> { msg, name, retried, timer } for tool calls forwarded to the child
    this.abandoned = new Set(); // ids already answered by the watchdog; the child's late reply is dropped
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
    const calls = [...this.calls.values()];
    this.calls.clear();
    for (const call of calls) {
      clearTimeout(call.timer);
      call.finish();
    }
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
      if (this.abandoned.delete(msg.id)) return;
      this.pending.delete(msg.id);
      const call = this.calls.get(msg.id);
      if (call) {
        clearTimeout(call.timer);
        this.calls.delete(msg.id);
        if (msg.result && !msg.result.isError) this.onCallOk?.(call.name);
        if (msg.result?.isError && !call.retried && this.recover) {
          const text = (msg.result.content ?? []).map(c => c.text ?? '').join('\n');
          // The retry runs in this call's queue slot, so no other browser call can sneak in between.
          Promise.resolve(this.recover(call.name, text))
            .catch(() => false)
            .then(retry => (retry ? this.executeCall(call.msg, true) : this.send(msg)))
            .finally(call.finish);
          return;
        }
      }
      if (this.listIds.delete(msg.id) && msg.result?.tools) {
        this.patchTools?.(msg.result.tools);
        msg.result.tools.push(...this.ownTools);
      }
      if (this.initIds.delete(msg.id) && msg.result) {
        msg.result.instructions = [msg.result.instructions, this.instructions].filter(Boolean).join('\n\n');
      }
      this.send(msg);
      call?.finish();
      return;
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
      this.abandoned.clear();
      this.spawnChild();
      if (this.initMsg) {
        const id = `edge-mcp-init-${++this.counter}`;
        const done = new Promise(resolve => this.internal.set(id, resolve));
        this.child.stdin.write(JSON.stringify({ ...this.initMsg, id }) + '\n');
        await this.within(done, 30000, 'Playwright MCP did not answer its start-up handshake');
        if (this.initializedMsg) this.child.stdin.write(JSON.stringify(this.initializedMsg) + '\n');
      }
    })().finally(() => {
      this.restarting = undefined;
    });
    return this.restarting;
  }

  within(promise, ms, message) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(message)), ms)))]).finally(() => clearTimeout(timer));
  }

  /** Run `fn` after every previously queued browser call has finished. A failing call never blocks the queue. */
  serialize(fn) {
    const run = this.tail.then(fn, fn);
    this.tail = run.then(() => {}, () => {});
    return run;
  }

  /** Call a tool of the wrapped Playwright MCP from inside this server (used by our own composite tools). */
  callChild(name, args) {
    return this.serialize(async () => {
      await this.beforeCall(name, this);
      if (this.spawnedArgs !== JSON.stringify(this.childArgs())) await this.restartChild('browser endpoint changed');
      await this.ensureChild();
      const id = `edge-mcp-call-${++this.counter}`;
      const done = new Promise(resolve => this.internal.set(id, resolve));
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) + '\n');
      const m = await this.within(done, 90000, `${name} did not answer within 90s`).finally(() => this.internal.delete(id));
      if (m.error) throw new Error(m.error.message);
      return m.result;
    });
  }

  /** Forward one tool call to the child and resolve once its response (or an error / timeout answer) has been sent. */
  async executeCall(msg, retried = false) {
    const name = msg.params?.name;
    try {
      await this.beforeCall(name, this);
      if (this.spawnedArgs !== JSON.stringify(this.childArgs())) await this.restartChild('browser endpoint changed');
      await this.ensureChild();
    } catch (e) {
      this.toolError(msg.id, String(e?.message ?? e));
      return;
    }
    await new Promise(finish => {
      const call = { msg, name, retried, timer: undefined, finish };
      this.calls.set(msg.id, call);
      const wd = this.watchdog?.(name, msg.params?.arguments ?? {});
      if (wd?.ms) call.timer = setTimeout(() => this.timeoutCall(msg.id, wd.message), wd.ms);
      this.forward(msg);
    });
  }

  timeoutCall(id, message) {
    const call = this.calls.get(id);
    if (!call) return;
    this.calls.delete(id);
    this.pending.delete(id);
    this.abandoned.add(id);
    this.toolError(id, message);
    call.finish();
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
        void this.serialize(() => this.executeCall(msg));
        return;
      }
      await this.ensureChild();
      this.forward(msg);
    } catch (e) {
      if (msg.id !== undefined) this.send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String(e?.message ?? e) } });
    }
  }
}
