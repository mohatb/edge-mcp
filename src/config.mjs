import { parseArgs } from 'node:util';

export const USAGE = `edge-mcp - Microsoft Edge for Copilot Chat (Playwright MCP launcher)

Usage:
  edge-mcp [options] [-- <extra @playwright/mcp args>]
  edge-mcp setup [--dir <workspace>] [--mode <mode>]   write .vscode/mcp.json + settings.json
  edge-mcp doctor [options]                            check Edge, tunnel and connectivity
  edge-mcp profiles                                    list your Edge profiles and whether the Playwright extension is installed
  edge-mcp uninstall [--dir <workspace>] [--purge]     undo setup (--purge also deletes the Edge profile + state)

Modes (--mode, EDGE_MCP_MODE):
  launch      (default) start/reuse a dedicated Edge profile with a loopback-only debug port
  attach      attach to an Edge you started yourself with --remote-debugging-port (needs --allow-attach)
  extension   control your everyday Edge profile through the Playwright browser extension
              (you pick the tab and click Connect in Edge for every session)

Options:
  --port <n>                 debug port (default 9222)
  --user-data-dir <dir>      dedicated Edge profile dir (launch mode)
  --profile-directory <name> profile inside the user data dir (launch) or Edge profile name (extension)
  --edge-path <path>         msedge executable (default: auto-detect, or EDGE_PATH)
  --headless                 launch Edge headless (CI)
  --allow-attach             explicitly authorize attaching to an Edge this tool did not launch
  --no-launch                never start Edge; only connect to a running one
  --start-url <url>          page opened when Edge is launched (default about:blank)
  --call-timeout <seconds>   stop waiting for a browser call after this long and explain (default 120, 0 = never)
  -h, --help
Everything after "--" is passed to @playwright/mcp (e.g. -- --caps devtools --console-level warning).
Environment: EDGE_MCP_MODE, EDGE_MCP_PORT, EDGE_MCP_USER_DATA_DIR, EDGE_MCP_PROFILE_DIRECTORY, EDGE_MCP_ALLOW_ATTACH=1, EDGE_PATH.`;

const truthy = v => v === '1' || v === 'true';

export function parseConfig(argv, env = process.env) {
  const dd = argv.indexOf('--');
  const own = dd === -1 ? argv : argv.slice(0, dd);
  const passthrough = dd === -1 ? [] : argv.slice(dd + 1);
  const { values, positionals } = parseArgs({
    args: own,
    allowPositionals: true,
    options: {
      mode: { type: 'string' },
      port: { type: 'string' },
      'user-data-dir': { type: 'string' },
      'profile-directory': { type: 'string' },
      'edge-path': { type: 'string' },
      headless: { type: 'boolean' },
      'allow-attach': { type: 'boolean' },
      'no-launch': { type: 'boolean' },
      'start-url': { type: 'string' },
      'call-timeout': { type: 'string' },
      dir: { type: 'string' },
      purge: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const mode = values.mode ?? env.EDGE_MCP_MODE ?? 'launch';
  if (!['launch', 'attach', 'extension'].includes(mode)) throw new Error(`Invalid --mode "${mode}" (launch|attach|extension)`);
  const port = Number(values.port ?? env.EDGE_MCP_PORT ?? 9222);
  const callTimeout = Number(values['call-timeout'] ?? env.EDGE_MCP_CALL_TIMEOUT ?? 120);
  if (!Number.isFinite(callTimeout) || callTimeout < 0) throw new Error(`Invalid --call-timeout "${values['call-timeout'] ?? env.EDGE_MCP_CALL_TIMEOUT}"`);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`Invalid --port "${values.port ?? env.EDGE_MCP_PORT}"`);
  return {
    command: positionals[0],
    help: values.help,
    mode,
    port,
    userDataDir: values['user-data-dir'] ?? env.EDGE_MCP_USER_DATA_DIR,
    profileDirectory: values['profile-directory'] ?? env.EDGE_MCP_PROFILE_DIRECTORY,
    edgePath: values['edge-path'],
    headless: values.headless ?? truthy(env.EDGE_MCP_HEADLESS),
    allowAttach: values['allow-attach'] ?? truthy(env.EDGE_MCP_ALLOW_ATTACH),
    noLaunch: values['no-launch'] ?? truthy(env.EDGE_MCP_NO_LAUNCH),
    startUrl: values['start-url'],
    callTimeoutSec: Number(values['call-timeout'] ?? env.EDGE_MCP_CALL_TIMEOUT ?? 120),
    dir: values.dir,
    purge: values.purge ?? false,
    passthrough,
  };
}
