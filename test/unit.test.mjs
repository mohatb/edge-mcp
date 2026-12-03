import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import { parseConfig } from '../src/config.mjs';
import { edgeArgs } from '../src/edge.mjs';
import { bridgeCommand } from '../src/wsl-tunnel.mjs';
import { INSTRUCTIONS, instructionsFor } from '../src/tools.mjs';

describe('config', () => {
  test('defaults to launch mode on loopback port 9222', () => {
    const c = parseConfig([], {});
    assert.equal(c.mode, 'launch');
    assert.equal(c.port, 9222);
    assert.equal(c.allowAttach, false);
  });

  test('env + passthrough args', () => {
    const c = parseConfig(['--', '--caps', 'devtools'], { EDGE_MCP_MODE: 'attach', EDGE_MCP_PORT: '9444', EDGE_MCP_ALLOW_ATTACH: '1' });
    assert.deepEqual([c.mode, c.port, c.allowAttach, c.passthrough], ['attach', 9444, true, ['--caps', 'devtools']]);
  });

  test('rejects bad values', () => {
    assert.throws(() => parseConfig(['--mode', 'x'], {}), /Invalid --mode/);
    assert.throws(() => parseConfig(['--port', '80'], {}), /Invalid --port/);
  });
});

describe('instructions', () => {
  test('extension mode (the user\'s own window) tells the model to avoid the focus-stealing tab select', () => {
    assert.equal(instructionsFor({ mode: 'launch' }), INSTRUCTIONS);
    assert.match(instructionsFor({ mode: 'extension' }), /do NOT call browser_tabs with action "select"/);
  });
});

describe('security', () => {
  test('Edge is always launched with a loopback-only debug port and a dedicated profile', () => {
    const args = edgeArgs({ port: 9222, userDataDir: '/tmp/p' });
    assert.ok(args.includes('--remote-debugging-address=127.0.0.1'));
    assert.ok(args.includes('--user-data-dir=/tmp/p'));
    assert.ok(!args.some(a => a.startsWith('--remote-allow-origins')), 'must not allow arbitrary websocket origins');
  });

  test('the WSL bridge only talks to Windows loopback', () => {
    const [, args] = bridgeCommand(9222);
    const script = Buffer.from(args.at(-1), 'base64').toString('utf16le');
    assert.match(script, /Connect\('127\.0\.0\.1', 9222\)/);
  });

  test('the dedicated debug port is not reachable on non-loopback interfaces (native only)', async t => {
    const { isWSL } = await import('../src/platform.mjs');
    if (isWSL()) return t.skip('Edge runs on Windows; loopback binding is covered by the launch flags');
    const { findEdge } = await import('../src/platform.mjs');
    if (!findEdge()) return t.skip('Edge not installed');
    const external = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal);
    if (!external) return t.skip('no external interface');
    const { McpClient, closeEdge, testProfileDir, tempDir } = await import('./helpers.mjs');
    const c = new McpClient(['--port', '9334', '--headless', '--user-data-dir', testProfileDir('sec')], { XDG_STATE_HOME: tempDir('s') });
    await c.initialize();
    await c.call('edge_connect');
    const reachable = await new Promise(resolve => {
      const s = net.connect(9334, external.address);
      s.once('connect', () => resolve(true));
      s.once('error', () => resolve(false));
    });
    await c.close();
    await closeEdge(9334);
    assert.equal(reachable, false);
  });
});
