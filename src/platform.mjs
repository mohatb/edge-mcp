import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export function isWSL() {
  if (process.platform !== 'linux') return false;
  if (process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP) return true;
  try {
    return /microsoft/i.test(fs.readFileSync('/proc/version', 'utf8'));
  } catch {
    return false;
  }
}

function winEnv(name) {
  // cwd=/mnt/c avoids cmd.exe's "UNC paths are not supported" banner.
  const out = execFileSync('cmd.exe', ['/c', `echo %${name}%`], { cwd: '/mnt/c', encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const v = out.trim();
  return v && !v.includes('%') ? v : undefined;
}

export function wslToWindowsPath(p) {
  return execFileSync('wslpath', ['-w', p], { encoding: 'utf8' }).trim();
}

export function windowsToWslPath(p) {
  return execFileSync('wslpath', ['-u', p], { encoding: 'utf8' }).trim();
}

/** 'windows-host' means Edge runs on Windows (native or from WSL) so its loopback is the Windows loopback. */
export function describePlatform() {
  if (isWSL()) return 'wsl';
  return process.platform;
}

export function findEdge(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.EDGE_PATH) candidates.push(process.env.EDGE_PATH);
  const platform = describePlatform();
  if (platform === 'win32') {
    for (const base of [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES, process.env.LOCALAPPDATA])
      if (base) candidates.push(path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  } else if (platform === 'wsl') {
    for (const base of ['/mnt/c/Program Files (x86)', '/mnt/c/Program Files'])
      candidates.push(`${base}/Microsoft/Edge/Application/msedge.exe`);
  } else if (platform === 'darwin') {
    candidates.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  } else {
    candidates.push('/opt/microsoft/msedge/msedge', '/usr/bin/microsoft-edge-stable', '/usr/bin/microsoft-edge');
  }
  return candidates.find(c => fs.existsSync(c));
}

/** True when the Edge binary is a Windows executable (so its paths/loopback are Windows') while we run in WSL. */
export function edgeIsWindowsFromWSL(edgePath) {
  return isWSL() && /\.exe$/i.test(edgePath ?? '');
}

/** Dedicated, non-default profile dir. Chromium refuses remote debugging on the default profile dir (and it would expose real sessions). */
export function defaultProfileDir(edgePath) {
  if (edgeIsWindowsFromWSL(edgePath)) {
    const local = winEnv('LOCALAPPDATA');
    if (local) return `${local}\\edge-mcp\\profile`;
  }
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'edge-mcp', 'profile');
  const state = process.env.XDG_STATE_HOME ?? path.join(os.homedir(), '.local', 'state');
  return process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library', 'Application Support', 'edge-mcp', 'profile')
    : path.join(state, 'edge-mcp', 'profile');
}

/** Records which debug endpoints this tool launched itself (see EdgeSession.trusted). Kept outside the browser profile. */
export function stateFile() {
  const base = process.env.XDG_STATE_HOME ?? (process.platform === 'win32' ? process.env.LOCALAPPDATA : undefined) ?? path.join(os.homedir(), '.local', 'state');
  return path.join(base, 'edge-mcp', 'launched.json');
}

export const PLAYWRIGHT_EXTENSION_ID = 'mmlmfjhmonkocbjadbfplnigmagldckm';
export const PLAYWRIGHT_EXTENSION_URL = `https://chromewebstore.google.com/detail/playwright-extension/${PLAYWRIGHT_EXTENSION_ID}`;

/** A path that may be a Windows path (C:\...) when we run inside WSL, converted to something this process can read. */
export function readablePath(p) {
  return isWSL() && /^[A-Za-z]:[\\/]/.test(p) ? windowsToWslPath(p) : p;
}

/** The user's real Edge "User Data" directory, as a path this process can read. */
export function realEdgeDataDir(edgePath) {
  // Escape hatch for Edge Beta/Dev/Canary or a portable Edge, and for tests: where to look for profiles.
  if (process.env.EDGE_MCP_EDGE_USER_DATA_DIR) return readablePath(process.env.EDGE_MCP_EDGE_USER_DATA_DIR);
  if (edgeIsWindowsFromWSL(edgePath)) {
    const local = winEnv('LOCALAPPDATA');
    return local ? windowsToWslPath(`${local}\\Microsoft\\Edge\\User Data`) : undefined;
  }
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'Edge', 'User Data');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Microsoft Edge');
  return path.join(os.homedir(), '.config', 'microsoft-edge');
}

/** Profiles of an Edge user data dir (from "Local State"), newest-used first. */
export function listEdgeProfiles(dataDir) {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'Local State'), 'utf8'));
    const last = state.profile?.last_used;
    const profiles = Object.entries(state.profile?.info_cache ?? {}).map(([dir, i]) => ({ dir, name: i.name, user: i.user_name || undefined, lastUsed: dir === last }));
    return profiles.sort((a, b) => Number(b.lastUsed) - Number(a.lastUsed));
  } catch {
    return [];
  }
}

export function hasPlaywrightExtension(dataDir, profileDir) {
  return fs.existsSync(path.join(dataDir, profileDir, 'Extensions', PLAYWRIGHT_EXTENSION_ID));
}
