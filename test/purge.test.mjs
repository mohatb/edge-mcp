import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './helpers.mjs';
import { dataDirs, purge } from '../src/purge.mjs';

describe('cleanup of the data edge-mcp creates', () => {
  let base, prevState;
  beforeEach(() => {
    base = tempDir('purge');
    prevState = process.env.XDG_STATE_HOME;
    process.env.XDG_STATE_HOME = path.join(base, 'state');
  });
  afterEach(() => {
    if (prevState === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = prevState;
    fs.rmSync(base, { recursive: true, force: true });
  });
  const mk = (...p) => fs.mkdirSync(path.join(base, ...p), { recursive: true });

  test('deletes the dedicated profile folder and the state folder, and nothing next to them', () => {
    mk('data', 'edge-mcp', 'profile', 'Default');
    mk('data', 'edge-mcp', 'test-profile');
    mk('state', 'edge-mcp', 'output');
    mk('data', 'Microsoft', 'Edge', 'User Data'); // stands in for the user's real Edge: must survive
    fs.writeFileSync(path.join(base, 'state', 'other.txt'), 'keep');

    const results = purge(dataDirs({ edgePath: process.execPath, userDataDir: path.join(base, 'data', 'edge-mcp', 'profile') }));

    assert.deepEqual(results.map(r => r.status).sort(), ['deleted', 'deleted']);
    assert.ok(!fs.existsSync(path.join(base, 'data', 'edge-mcp')));
    assert.ok(!fs.existsSync(path.join(base, 'state', 'edge-mcp')));
    assert.ok(fs.existsSync(path.join(base, 'data', 'Microsoft', 'Edge', 'User Data')), "the user's own Edge data is never touched");
    assert.ok(fs.existsSync(path.join(base, 'state', 'other.txt')));
  });

  test('a profile location the user chose (not inside an edge-mcp folder) is left alone', () => {
    mk('my-own-place', 'profile');
    mk('state', 'edge-mcp');
    const results = purge(dataDirs({ edgePath: process.execPath, userDataDir: path.join(base, 'my-own-place', 'profile') }));
    const custom = results.find(r => r.dir.endsWith('my-own-place'));
    assert.equal(custom.status, 'skipped');
    assert.ok(fs.existsSync(path.join(base, 'my-own-place', 'profile')));
    assert.equal(results.find(r => r.dir.endsWith(path.join('state', 'edge-mcp'))).status, 'deleted');
  });

  test('folders that do not exist are reported as absent, not as errors', () => {
    const results = purge(dataDirs({ edgePath: process.execPath, userDataDir: path.join(base, 'data', 'edge-mcp', 'profile') }));
    assert.deepEqual(results.map(r => r.status), ['absent', 'absent']);
  });
});
