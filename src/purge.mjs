import fs from 'node:fs';
import path from 'node:path';
import { defaultProfileDir, findEdge, readablePath, stateFile } from './platform.mjs';

/**
 * The folders this tool creates: the dedicated Edge profile (its browser data and logins) and the
 * launch record / screenshot cache. `safe` is false for anything not named "edge-mcp" (for example a
 * custom profile location the user chose), which is never deleted.
 */
export function dataDirs({ edgePath, userDataDir } = {}) {
  const found = new Map();
  const add = (dir, what) => dir && found.set(path.resolve(dir), what);
  const edge = edgePath ?? findEdge();
  const profile = userDataDir ?? (edge ? defaultProfileDir(edge) : undefined);
  if (profile) add(path.dirname(readablePath(profile)), 'dedicated Edge profile (browser data and logins)');
  add(path.dirname(stateFile()), 'launch record and screenshot cache');
  return [...found].map(([dir, what]) => ({ dir, what, safe: path.basename(dir) === 'edge-mcp' }));
}

/** Delete the given folders. Never throws; every folder gets a result: deleted, absent, skipped or failed. */
export function purge(dirs) {
  return dirs.map(({ dir, what, safe }) => {
    if (!safe) return { dir, what, status: 'skipped', reason: 'not an edge-mcp folder, left alone' };
    if (!fs.existsSync(dir)) return { dir, what, status: 'absent' };
    try {
      // Edge can hold files for a moment after it exits (Windows), so retry briefly.
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
      return { dir, what, status: 'deleted' };
    } catch (e) {
      return { dir, what, status: 'failed', reason: e.message };
    }
  });
}
