import { spawn } from 'node:child_process';
import { edgeIsWindowsFromWSL } from './platform.mjs';

export async function probe(port, timeoutMs = 1500) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return undefined;
    return await res.json();
  } catch {
    return undefined;
  }
}

export async function listTabs(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
  const all = await res.json();
  return all.filter(t => t.type === 'page').map(t => ({ id: t.id, title: t.title, url: t.url }));
}

export function edgeArgs({ port, userDataDir, profileDirectory, headless, extra = [], startUrl }) {
  const args = [
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    // The dedicated profile needs no extensions; Edge's built-in ones log a "Permissions policy violation" on every page,
    // which inflates the "Console: N errors" counter Copilot sees after each call.
    '--disable-extensions',
    // Without these a minimized or covered window is throttled and screenshots/clicks time out.
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--disable-features=CalculateNativeWinOcclusion',
    ...extra,
  ];
  if (profileDirectory) args.push(`--profile-directory=${profileDirectory}`);
  if (headless) args.push('--headless=new');
  args.push(startUrl ?? 'about:blank');
  return args;
}

export function launchEdge({ edgePath, ...rest }) {
  const args = edgeArgs(rest);
  const child = spawn(edgePath, args, { detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', () => {});
  child.unref();
  // A launcher that exits quickly means Edge handed the request to an already running instance (no debug port then).
  const exited = new Promise(resolve => child.once('exit', code => resolve(code ?? -1)));
  return { pid: child.pid, windows: edgeIsWindowsFromWSL(edgePath), exited };
}

/** Resolves with the /json/version payload, or undefined on timeout / when the launcher exited and no endpoint appeared. */
export async function waitForEndpoint(port, timeoutMs = 20000, exited) {
  const deadline = Date.now() + timeoutMs;
  let exitedAt;
  exited?.then(() => (exitedAt ??= Date.now()));
  while (Date.now() < deadline) {
    const v = await probe(port);
    if (v) return v;
    if (exitedAt && Date.now() - exitedAt > 2500) return undefined;
    await new Promise(r => setTimeout(r, 300));
  }
  return undefined;
}
