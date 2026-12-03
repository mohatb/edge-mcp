import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import path from 'node:path';
import { root } from './helpers.mjs';

function harness() {
  const proc = spawn(process.execPath, [path.join(root, 'test/fixtures/proxy-harness.mjs')], { stdio: ['pipe', 'pipe', 'inherit'] });
  const seen = [];
  const waiters = new Map();
  let id = 0;
  readline.createInterface({ input: proc.stdout }).on('line', l => {
    const m = JSON.parse(l);
    seen.push(m);
    waiters.get(m.id)?.(m);
  });
  const call = (name, args = {}) => new Promise(resolve => {
    const i = ++id;
    waiters.set(i, resolve);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name, arguments: args } }) + '\n');
  }).then(m => ({ id: m.id, text: m.result?.content?.[0]?.text ?? '', isError: !!m.result?.isError }));
  const rpc = method => new Promise(resolve => {
    const i = ++id;
    waiters.set(i, resolve);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params: method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } : {} }) + '\n');
  });
  return { proc, seen, call, rpc, close: () => proc.kill() };
}

describe('proxy', () => {
  let h;
  before(async () => {
    h = harness();
    await h.rpc('initialize');
  });
  after(() => h.close());

  test('a call the browser never answers gets an explanation instead of blocking, and the late reply is dropped', async () => {
    const started = Date.now();
    const r = await h.call('hang');
    assert.ok(Date.now() - started < 800, 'must answer from the watchdog, not wait for the child');
    assert.equal(r.isError, true);
    assert.match(r.text, /WATCHDOG/);
    await new Promise(res => setTimeout(res, 1000)); // child's late reply arrives now
    assert.equal(h.seen.filter(m => m.id === r.id).length, 1, 'exactly one response per request');
    assert.equal((await h.call('plain')).text, 'ok', 'proxy still works afterwards');
  });

  test('a call that failed because the browser was closed is repaired and retried once', async () => {
    const r = await h.call('flaky');
    assert.equal(r.isError, false);
    assert.match(r.text, /recovered on attempt 2/);
  });

  test('a persistent failure is retried only once, then reported', async () => {
    const r = await h.call('alwaysclosed');
    assert.equal(r.isError, true);
    assert.match(r.text, /has been closed/);
  });

  test('own composite tools can call the wrapped server', async () => {
    const tools = (await h.rpc('tools/list')).result.tools.map(t => t.name);
    assert.ok(tools.includes('composite') && tools.includes('fake_tool'));
    assert.equal((await h.call('composite')).text, 'ran: x()');
  });
});
