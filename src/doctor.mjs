import { execFileSync } from 'node:child_process';
import { EdgeSession } from './session.mjs';
import { findEdge, hasPlaywrightExtension, isWSL, listEdgeProfiles, PLAYWRIGHT_EXTENSION_URL, realEdgeDataDir } from './platform.mjs';

export async function doctor(cfg, playwrightCliPath, log = console.log) {
  let failed = false;
  const check = (ok, label, detail = '') => {
    log(`${ok ? '✔' : '✖'} ${label}${detail ? ` - ${detail}` : ''}`);
    if (!ok) failed = true;
  };
  check(Number(process.versions.node.split('.')[0]) >= 22, 'Node.js >= 22', process.version);
  check(!!playwrightCliPath, '@playwright/mcp installed', playwrightCliPath);

  const session = new EdgeSession(cfg);
  check(!!session.edgePath, 'Microsoft Edge found', session.edgePath ?? 'install Edge or pass --edge-path / EDGE_PATH');
  log(`  platform=${session.platform} mode=${cfg.mode}`);

  if (isWSL()) {
    let ok = true;
    try {
      execFileSync('powershell.exe', ['-NoProfile', '-Command', 'exit 0'], { stdio: 'ignore', timeout: 15000 });
    } catch {
      ok = false;
    }
    check(ok, 'WSL -> Windows interop (powershell.exe)', ok ? 'needed for the loopback tunnel to Windows Edge' : 'enable interop in /etc/wsl.conf ([interop] enabled=true)');
  }

  if (cfg.mode === 'extension') {
    log('  extension mode: install "Playwright Extension" in Edge; each session shows a connect dialog where you approve and pick a tab.');
  } else {
    const s = await session.status();
    log(`  userDataDir=${s.userDataDir ?? 'n/a'} endpoint=${s.endpoint}`);
    if (s.connected) check(!!s.authorized, 'Edge debug endpoint', `${s.browser}, ${s.authorized ? 'authorized' : 'NOT launched by edge-mcp (needs --allow-attach)'}`);
    else log('• Edge is not running yet; it will be launched on the first browser call (or edge_connect).');
  }
  session.close();
  log('\nVS Code: run `edge-mcp setup` in your workspace, reload the window, and use Copilot Chat in Agent mode.');
  return failed ? 1 : 0;
}

/** List the real Edge profiles and whether the Playwright extension (needed for extension mode) is installed in each. */
export function profiles(cfg, log = console.log) {
  const edgePath = findEdge(cfg.edgePath);
  if (!edgePath) {
    log('Microsoft Edge was not found. Install Edge or pass --edge-path / set EDGE_PATH.');
    return 1;
  }
  const dataDir = realEdgeDataDir(edgePath);
  const list = dataDir ? listEdgeProfiles(dataDir) : [];
  if (!list.length) {
    log(`No Edge profiles found in ${dataDir ?? '(unknown location)'}.`);
    return 1;
  }
  log(`Edge profiles in ${dataDir}:`);
  for (const p of list) {
    log(`  ${p.dir.padEnd(12)} ${p.name}${p.user ? ` <${p.user}>` : ''}${p.lastUsed ? ' (last used)' : ''}  Playwright Extension: ${hasPlaywrightExtension(dataDir, p.dir) ? 'installed' : 'NOT installed'}`);
  }
  log(`\nUse one with:  edge-mcp --mode extension --profile-directory "<folder>"   (install the extension first: ${PLAYWRIGHT_EXTENSION_URL})`);
  return 0;
}
