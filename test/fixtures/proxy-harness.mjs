// Runs McpProxy in front of fake-mcp with short timers (spawned by proxy.test.mjs).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpProxy } from '../../src/proxy.mjs';
import { patchPlaywrightTools } from '../../src/tools.mjs';

const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-mcp.mjs');
const proxy = new McpProxy({
  childCommand: process.execPath,
  childArgs: () => [fake],
  ownTools: [{ name: 'composite', inputSchema: { type: 'object' } }],
  patchTools: patchPlaywrightTools,
  callOwnTool: async (name, args, p) => p.callChild('browser_run_code_unsafe', { code: 'x()' }),
  beforeCall: async () => {},
  recover: async (_name, text) => /has been closed/.test(text),
  watchdog: name => (name === 'hang' ? { ms: 250, message: 'WATCHDOG: stopped waiting' } : undefined),
  instructions: '',
});
proxy.start();
