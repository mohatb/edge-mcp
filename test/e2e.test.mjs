import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDemoServer } from '../demo/server.mjs';
import { McpClient, closeEdge, edgePath, removeProfile, root, startPlainEdge, tempDir, testProfileDir } from './helpers.mjs';

const PORT = 9333;
const skip = edgePath ? false : 'Microsoft Edge is not installed (set EDGE_PATH)';
const refOf = (snapshot, re) => snapshot.match(re)?.[1];

describe('Edge MCP end to end (demo app)', { skip }, () => {
  let server, appUrl, appDir, client;
  const state = tempDir('state');
  const cwd = tempDir('cwd');
  const profile = testProfileDir('e2e');
  const env = { XDG_STATE_HOME: state, EDGE_MCP_CWD: cwd };
  const args = ['--port', String(PORT), '--headless', '--user-data-dir', profile];

  before(async () => {
    appDir = tempDir('app');
    fs.cpSync(path.join(root, 'demo', 'public'), appDir, { recursive: true });
    server = createDemoServer(appDir);
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    appUrl = `http://localhost:${server.address().port}`;
    client = new McpClient(args, env);
    await client.initialize();
  });

  after(async () => {
    await client?.close();
    await closeEdge(PORT);
    removeProfile(profile);
    server?.close();
  });

  test('exposes Playwright browser tools + edge tools and steers away from the integrated browser', async () => {
    const names = (await client.tools()).map(t => t.name);
    for (const n of ['browser_navigate', 'browser_click', 'browser_snapshot', 'browser_take_screenshot', 'browser_console_messages', 'browser_tabs', 'edge_status', 'edge_connect'])
      assert.ok(names.includes(n), `missing tool ${n}`);
    const init = await new McpClient(args, env);
    const result = await init.initialize();
    await init.close();
    assert.match(result.instructions, /Microsoft Edge/);
    assert.match(result.instructions, /integrated browser/i);
  });

  test('edge_status reports a clear disconnected state before Edge is launched', async () => {
    const s = JSON.parse((await client.call('edge_status')).text);
    assert.equal(s.mode, 'launch');
    assert.equal(s.connected, false);
    assert.match(s.hint, /will launch/);
  });

  test('launches Edge on demand, finds the console error and the broken request', async () => {
    const nav = await client.call('browser_navigate', { url: appUrl });
    assert.equal(nav.isError, false, nav.text);
    assert.match(nav.text, /Edge MCP Demo - Todos/);

    const errors = await client.call('browser_console_messages', { level: 'error' });
    assert.match(errors.text, /Cannot set properties of null/);

    const snap = (await client.call('browser_snapshot')).text;
    const input = refOf(snap, /textbox "New todo" \[ref=(\w+)\]/);
    const add = refOf(snap, /button "Add" \[ref=(\w+)\]/);
    assert.ok(input && add, snap);
    await client.call('browser_type', { target: input, text: 'buy milk' });
    await client.call('browser_click', { target: add });
    const after = (await client.call('browser_snapshot')).text;
    assert.match(after, /Could not add todo/);
    assert.match((await client.call('browser_console_messages', { level: 'error' })).text, /Failed to add todo: HTTP 404/);

    const shot = await client.call('browser_take_screenshot');
    assert.ok(shot.content.some(c => c.type === 'image'), 'screenshot returned no image');
    // Output goes to a cache dir, never into the project that happens to be the server's working directory.
    assert.ok(fs.readdirSync(path.join(state, 'edge-mcp', 'output')).some(f => f.endsWith('.png')), 'screenshot saved in the cache dir');
    assert.ok(!fs.existsSync(path.join(cwd, '.playwright-mcp')), 'nothing is written into the working directory');
  });

  test('edge_status now shows the connected Edge, its authorization and the open tab', async () => {
    const s = JSON.parse((await client.call('edge_status')).text);
    assert.equal(s.connected, true);
    assert.equal(s.authorized, true);
    assert.match(s.browser, /^Edg\//);
    assert.ok(s.tabs.some(t => t.url.startsWith(appUrl)));
  });

  test('supports multiple tabs', async () => {
    await client.call('browser_tabs', { action: 'new', url: `${appUrl}/styles.css` });
    const list = (await client.call('browser_tabs', { action: 'list' })).text;
    assert.match(list, /0:.*Edge MCP Demo/);
    assert.match(list, /1:.*styles\.css/);
    await client.call('browser_tabs', { action: 'select', index: 0 });
    assert.match((await client.call('browser_tabs', { action: 'close', index: 1 })).text, /Edge MCP Demo/);
  });

  test('reload and forward exist (the wrapped Playwright server has neither)', async () => {
    await client.call('browser_navigate', { url: appUrl });
    await client.call('browser_navigate', { url: `${appUrl}/styles.css` });
    await client.call('browser_navigate_back');
    const fwd = await client.call('browser_navigate_forward');
    assert.equal(fwd.isError, false, fwd.text);
    assert.match(fwd.text, /styles\.css/);
    await client.call('browser_evaluate', { function: '() => { window.__marker = 1; return "set"; }' });
    const rel = await client.call('browser_reload');
    assert.equal(rel.isError, false, rel.text);
    assert.match((await client.call('browser_evaluate', { function: '() => String(window.__marker)' })).text, /undefined/, 'the page must actually have reloaded');
    assert.match((await client.call('browser_tabs', { action: 'list' })).text, /styles\.css/);
  });

  test('after fixing the source, reloading in Edge shows no errors and the app works', async () => {
    const appJs = path.join(appDir, 'app.js');
    fs.writeFileSync(appJs, fs.readFileSync(appJs, 'utf8').replace("'todo-count'", "'todo-counter'").replace("'/api/todo'", "'/api/todos'"));
    await client.call('browser_navigate', { url: appUrl });
    // The dedicated profile runs without extensions, so Edge's built-in ones cannot add their own console errors.
    assert.match((await client.call('browser_console_messages', { level: 'error' })).text, /Errors: 0/);
    const snap = (await client.call('browser_snapshot')).text;
    assert.match(snap, /Total: 1/);
    await client.call('browser_type', { target: refOf(snap, /textbox "New todo" \[ref=(\w+)\]/), text: 'buy milk' });
    await client.call('browser_click', { target: refOf(snap, /button "Add" \[ref=(\w+)\]/) });
    const done = (await client.call('browser_snapshot')).text;
    assert.match(done, /Total: 2/);
    assert.match(done, /buy milk/);
  });

  test('reconnects gracefully after the user closes Edge', async () => {
    await closeEdge(PORT);
    const down = JSON.parse((await client.call('edge_status')).text);
    assert.equal(down.connected, false);
    const r = await client.call('browser_navigate', { url: appUrl });
    assert.equal(r.isError, false, r.text);
    assert.match(r.text, /Edge MCP Demo - Todos/);
    assert.equal(JSON.parse((await client.call('edge_status')).text).connected, true);
  });

  test('refuses to attach to an Edge it did not launch unless explicitly authorized', async () => {
    const stranger = new McpClient(args, { XDG_STATE_HOME: tempDir('other-state') });
    await stranger.initialize();
    const denied = await stranger.call('browser_navigate', { url: appUrl });
    assert.equal(denied.isError, true);
    assert.match(denied.text, /Refusing to attach|not the dedicated/);
    const st = JSON.parse((await stranger.call('edge_status')).text);
    assert.equal(st.authorized, false);
    assert.equal(st.tabs, undefined, 'tabs must not be listed before authorization');
    await stranger.close();

    const allowed = new McpClient([...args, '--allow-attach'], { XDG_STATE_HOME: tempDir('other-state') });
    await allowed.initialize();
    const ok = await allowed.call('browser_navigate', { url: appUrl });
    assert.equal(ok.isError, false, ok.text);
    await allowed.close();
  });
});

describe('fails fast instead of hanging', { skip }, () => {
  test('extension mode on a profile without the Playwright extension answers immediately with install steps', async () => {
    const c = new McpClient(['--mode', 'extension', '--user-data-dir', tempDir('noext'), '--profile-directory', 'Default'], { XDG_STATE_HOME: tempDir('s') });
    await c.initialize();
    const t = Date.now();
    const r = await c.call('browser_navigate', { url: 'http://localhost:1/' });
    await c.close();
    assert.equal(r.isError, true);
    assert.match(r.text, /Playwright Extension is not installed/);
    assert.ok(Date.now() - t < 5000, `took ${Date.now() - t}ms`);
  });

  test('a profile already open without a debug port is reported within seconds, not after the 20s endpoint wait', async () => {
    const profile = testProfileDir('handoff');
    const stop = startPlainEdge(profile);
    await new Promise(r => setTimeout(r, 6000));
    const c = new McpClient(['--port', '9338', '--headless', '--user-data-dir', profile], { XDG_STATE_HOME: tempDir('s') });
    await c.initialize();
    const t = Date.now();
    const r = await c.call('browser_navigate', { url: 'http://localhost:1/' });
    const took = Date.now() - t;
    await c.close();
    stop();
    await new Promise(r => setTimeout(r, 2500));
    removeProfile(profile);
    assert.equal(r.isError, true);
    assert.match(r.text, /already open on this profile/);
    assert.ok(took < 12000, `took ${took}ms`);
  });
});

describe('closing the Edge that edge-mcp started (used before deleting its data)', { skip }, () => {
  const withState = async (dir, fn) => {
    const prev = process.env.XDG_STATE_HOME;
    process.env.XDG_STATE_HOME = dir; // the "launched by edge-mcp" record lives here
    try {
      return await fn();
    } finally {
      if (prev === undefined) delete process.env.XDG_STATE_HOME;
      else process.env.XDG_STATE_HOME = prev;
    }
  };

  test('closes the Edge it launched, and reports nothing left to close afterwards', async () => {
    const { EdgeSession } = await import('../src/session.mjs');
    const { parseConfig } = await import('../src/config.mjs');
    const { probe } = await import('../src/edge.mjs');
    const profile = testProfileDir('close');
    const own = new EdgeSession(parseConfig(['--port', '9339', '--headless', '--user-data-dir', profile], {}));
    try {
      await withState(tempDir('state-own'), async () => {
        await own.ensureReady({ restartChild: async () => {} }); // launches Edge and records it as ours
        assert.ok(await probe(own.localPort), 'Edge is up');
        assert.equal(await own.closeBrowser(), true);
        assert.equal(await probe(own.localPort, 800), undefined, 'Edge is gone');
        assert.equal(await own.closeBrowser(), false, 'nothing left to close');
      });
    } finally {
      own.close();
      await closeEdge(9339);
      removeProfile(profile);
    }
  });

  test('never closes an Edge with a debug port that edge-mcp did not start', async () => {
    const { EdgeSession } = await import('../src/session.mjs');
    const { parseConfig } = await import('../src/config.mjs');
    const { launchEdge, probe, waitForEndpoint } = await import('../src/edge.mjs');
    const profile = testProfileDir('close-stranger');
    launchEdge({ edgePath, port: 9340, userDataDir: profile, headless: true }); // started by "someone else": no record in the state file
    const other = new EdgeSession(parseConfig(['--port', '9340', '--allow-attach', '--user-data-dir', profile], {}));
    try {
      await withState(tempDir('state-other'), async () => {
        await other.startTunnelIfNeeded();
        assert.ok(await waitForEndpoint(other.localPort, 30000), 'the stranger Edge is up');
        await assert.rejects(() => other.closeBrowser(), /not launched by edge-mcp/);
        assert.ok(await probe(other.localPort), 'it is still running: it was not closed');
      });
    } finally {
      other.close();
      await closeEdge(9340);
      removeProfile(profile);
    }
  });
});
