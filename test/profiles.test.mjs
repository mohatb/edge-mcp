import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './helpers.mjs';
import { hasPlaywrightExtension, listEdgeProfiles, PLAYWRIGHT_EXTENSION_ID, realEdgeDataDir } from '../src/platform.mjs';
import { EdgeSession } from '../src/session.mjs';
import { parseConfig } from '../src/config.mjs';

function fakeUserData() {
  const dir = tempDir('userdata');
  fs.writeFileSync(path.join(dir, 'Local State'), JSON.stringify({ profile: { last_used: 'Profile 1', info_cache: { Default: { name: 'Work', user_name: 'a@x.com' }, 'Profile 1': { name: 'Personal', user_name: '' } } } }));
  fs.mkdirSync(path.join(dir, 'Profile 1', 'Extensions', PLAYWRIGHT_EXTENSION_ID), { recursive: true });
  fs.mkdirSync(path.join(dir, 'Default', 'Extensions'), { recursive: true });
  return dir;
}

describe('edge profiles', () => {
  test('EDGE_MCP_EDGE_USER_DATA_DIR changes where profiles are read from (Edge Beta/Dev/Canary, portable Edge, tests)', () => {
    const dir = fakeUserData();
    const prev = process.env.EDGE_MCP_EDGE_USER_DATA_DIR;
    process.env.EDGE_MCP_EDGE_USER_DATA_DIR = dir;
    try {
      assert.equal(realEdgeDataDir(process.execPath), dir);
      assert.deepEqual(listEdgeProfiles(realEdgeDataDir(process.execPath)).map(p => p.dir), ['Profile 1', 'Default']);
    } finally {
      if (prev === undefined) delete process.env.EDGE_MCP_EDGE_USER_DATA_DIR;
      else process.env.EDGE_MCP_EDGE_USER_DATA_DIR = prev;
    }
  });

  test('lists profiles (last used first) and detects the Playwright extension per profile', () => {
    const dir = fakeUserData();
    const profiles = listEdgeProfiles(dir);
    assert.deepEqual(profiles.map(p => [p.dir, p.name, p.lastUsed]), [['Profile 1', 'Personal', true], ['Default', 'Work', false]]);
    assert.equal(hasPlaywrightExtension(dir, 'Profile 1'), true);
    assert.equal(hasPlaywrightExtension(dir, 'Default'), false);
    assert.deepEqual(listEdgeProfiles(tempDir('empty')), []);
  });

  const session = args => new EdgeSession(parseConfig(['--mode', 'extension', '--edge-path', process.execPath, ...args], {}));

  test('extension mode fails immediately, with install instructions, when the extension is missing from the profile', () => {
    const dir = fakeUserData();
    const s = session(['--user-data-dir', dir, '--profile-directory', 'Default']);
    assert.throws(() => s.checkExtensionInstalled(), err => {
      assert.match(err.message, /not installed in the Edge profile "Default" \(Work, a@x\.com\)/);
      assert.match(err.message, /chromewebstore\.google\.com/);
      assert.match(err.message, /installed in "Profile 1"/, 'points at a profile that has it');
      return true;
    });
  });

  test('extension mode passes when installed, and defaults to the last used profile', () => {
    const dir = fakeUserData();
    assert.doesNotThrow(() => session(['--user-data-dir', dir, '--profile-directory', 'Profile 1']).checkExtensionInstalled());
    assert.doesNotThrow(() => session(['--user-data-dir', dir]).checkExtensionInstalled(), 'last used = Profile 1');
  });
});
