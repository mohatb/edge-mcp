// Tiny MCP server used to test the proxy deterministically.
import readline from 'node:readline';
let flaky = 0;
const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const ok = (id, text) => send({ id, result: { content: [{ type: 'text', text }] } });
const closed = id => send({ id, result: { isError: true, content: [{ type: 'text', text: 'Error: Target page, context or browser has been closed' }] } });
readline.createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '0' } } });
  if (m.method === 'tools/list') return send({ id: m.id, result: { tools: [{ name: 'fake_tool', description: 'Navigate to a URL', inputSchema: { type: 'object' } }, { name: 'browser_navigate', description: 'Navigate to a URL', inputSchema: { type: 'object' } }] } });
  if (m.method !== 'tools/call') return;
  const name = m.params.name;
  if (name === 'stamp') { const start = Date.now(); return void setTimeout(() => ok(m.id, JSON.stringify({ start, end: Date.now() })), 250); }
  if (name === 'hang') return void setTimeout(() => ok(m.id, 'late reply'), 900);
  if (name === 'flaky') return ++flaky === 1 ? closed(m.id) : ok(m.id, `recovered on attempt ${flaky}`);
  if (name === 'alwaysclosed') return closed(m.id);
  if (name === 'browser_run_code_unsafe') return ok(m.id, `ran: ${m.params.arguments.code}`);
  ok(m.id, 'ok');
});
