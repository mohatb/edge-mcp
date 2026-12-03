export const INSTRUCTIONS = `Browser automation in this workspace is provided by Microsoft Edge through the "edge" MCP server (browser_* tools plus edge_status / edge_connect).
ALWAYS use these tools for anything that needs a browser: opening or testing a web app, inspecting pages, clicking, filling forms, screenshots, console errors, network requests.
Do NOT use VS Code's integrated browser tools (openBrowserPage, readPage, screenshotPage, clickElement, ...) or open Simple Browser.
If a browser call fails with a connection error, call edge_status, then edge_connect, then retry. Use browser_tabs to list, select, open and close tabs.
If a tool reports a "modal state" (alert/confirm/prompt dialog), call browser_handle_dialog first. Use browser_reload / browser_navigate_forward for reload and forward.`;

/** Mode-specific guidance appended to INSTRUCTIONS. In extension mode (the user's real, visible window) browser_tabs "select" raises that window and takes keyboard focus; every other call is silent (measured). */
export function instructionsFor(cfg) {
  if (cfg.mode !== 'extension') return INSTRUCTIONS;
  return `${INSTRUCTIONS}
The browser here is the user's own Edge window and they are working in other windows meanwhile: do NOT call browser_tabs with action "select" unless it is really necessary, because it brings that window to the front and takes their keyboard focus. Prefer browser_tabs "new" (silent) and work in the current tab.`;
}

const HINTS = {
  browser_navigate: "Open a URL in Microsoft Edge. Use this instead of VS Code's integrated browser (openBrowserPage).",
  browser_tabs: 'Microsoft Edge tabs: list, open, close or select. Use this instead of the integrated browser.',
};

/** Make the Edge entry points win over the integrated browser's `openBrowserPage` when the model picks a tool (server instructions are not shown by every client). */
export function patchPlaywrightTools(tools) {
  for (const t of tools) if (HINTS[t.name]) t.description = `${HINTS[t.name]} ${t.description ?? ''}`.trim();
}

export const OWN_TOOLS = [
  {
    name: 'edge_status',
    title: 'Edge connection status',
    description: 'Show how this server connects to Microsoft Edge: mode, endpoint, profile, whether Edge is running/authorized, and the open tabs. Read-only.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'edge_connect',
    title: 'Connect / reconnect to Edge',
    description: 'Start Microsoft Edge if it is not running (dedicated profile, loopback-only debug port) and rebuild the browser connection. Use after Edge was closed/crashed or when browser_* calls report a connection error.',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Optional page to open when Edge has to be launched.' } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'browser_reload',
    title: 'Reload page',
    description: 'Reload the current page in Edge (the wrapped Playwright MCP has no reload tool).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'browser_navigate_forward',
    title: 'Go forward',
    description: 'Go forward one step in the current tab\'s history (counterpart of browser_navigate_back).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
];

const COMPOSITE = {
  browser_reload: 'async (page) => { await page.reload(); }',
  browser_navigate_forward: 'async (page) => { await page.goForward(); }',
};

const text = obj => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }] });

export function makeOwnToolHandler(session) {
  return async (name, args, proxy) => {
    if (name === 'edge_status') return text(await session.status());
    if (COMPOSITE[name]) return proxy.callChild('browser_run_code_unsafe', { code: COMPOSITE[name] });
    if (name === 'edge_connect') {
      if (args.url) session.cfg.startUrl = args.url;
      session.invalidate();
      await session.ensureReady(proxy);
      if (session.cfg.mode !== 'extension') await proxy.restartChild('edge_connect requested');
      return text({ message: 'Connected.', ...(await session.status()) });
    }
    throw new Error(`Unknown tool ${name}`);
  };
}

// Errors that mean the browser connection itself is gone (not a page-level failure such as net::ERR_CONNECTION_REFUSED).
const LOST = /Target (?:page, context or browser )?has been closed|browser has been closed|Browser closed|ECONNREFUSED|WebSocket (?:error|is not open)|Connection closed|Protocol error[^\n]*(?:closed|disconnected)/i;

/** Decide whether a failed call can be repaired; returning true makes the proxy retry it once. */
export function makeRecovery(session, getProxy) {
  return async (name, errorText) => {
    if (session.cfg.mode === 'extension') return false;
    if (LOST.test(errorText)) {
      session.invalidate();
      await getProxy().restartChild('browser connection lost');
      return true;
    }
    if (name === 'browser_take_screenshot' && /Timeout \d+ms exceeded/.test(errorText)) return session.restoreMinimizedWindow().catch(() => false);
    return false;
  };
}

/** Maximum time to wait for the browser per call; after that the model gets an explanation instead of waiting forever. */
export function makeWatchdog(session) {
  let extensionConnected = false;
  return {
    onCallOk: () => {
      if (session.cfg.mode === 'extension') extensionConnected = true;
    },
    watchdog: (name, args) => {
      const baseMs = (session.cfg.callTimeoutSec ?? 120) * 1000;
      if (!baseMs) return undefined;
      if (session.cfg.mode === 'extension' && !extensionConnected) {
        const { dir } = session.extensionProfile();
        return {
          ms: Math.min(baseMs, 25000),
          message: `Still waiting for you to approve the connection in Microsoft Edge (profile "${dir}"). Switch to the Edge window: a "Playwright Extension" tab asks you to click "Allow & select". Then call this tool again. If no such tab appeared, run edge_status to check that the extension is installed in that profile.`,
        };
      }
      const ms = baseMs + (name === 'browser_wait_for' ? (Number(args.time) || 0) * 1000 : 0);
      return {
        ms,
        message: `${name} did not finish within ${Math.round(ms / 1000)}s, so edge-mcp stopped waiting (Edge may still be working on it). Possible causes: a dialog or the Edge window needs attention, or the page is busy. Call browser_snapshot or edge_status to check, then retry.`,
      };
    },
  };
}
