export const INSTRUCTIONS = `Browser automation in this workspace is provided by Microsoft Edge through the "edge" MCP server (browser_* tools plus edge_status / edge_connect).
ALWAYS use these tools for anything that needs a browser: opening or testing a web app, inspecting pages, clicking, filling forms, screenshots, console errors, network requests.
Do NOT use VS Code's integrated browser tools (openBrowserPage, readPage, screenshotPage, clickElement, ...) or open Simple Browser.
If a browser call fails with a connection error, call edge_status, then edge_connect, then retry. Use browser_tabs to list, select, open and close tabs.`;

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
];

const text = obj => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }] });

export function makeOwnToolHandler(session) {
  return async (name, args, proxy) => {
    if (name === 'edge_status') return text(await session.status());
    if (name === 'edge_connect') {
      if (args.url) session.cfg.startUrl = args.url;
      await session.ensureReady(proxy);
      if (session.cfg.mode !== 'extension') await proxy.restartChild('edge_connect requested');
      return text({ message: 'Connected.', ...(await session.status()) });
    }
    throw new Error(`Unknown tool ${name}`);
  };
}
