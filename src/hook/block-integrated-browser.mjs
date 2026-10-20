#!/usr/bin/env node
// VS Code agent hook (PreToolUse): deny the integrated-browser tools so Copilot uses the Edge MCP tools.
const BLOCKED = new Set([
  'openbrowserpage', 'readpage', 'screenshotpage', 'navigatepage', 'clickelement', 'typeinpage',
  'hoverelement', 'dragelement', 'handledialog', 'runplaywrightcode', 'opensimplebrowser',
]);

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => (raw += d));
process.stdin.on('end', () => {
  let name = '';
  try {
    name = String(JSON.parse(raw).tool_name ?? '');
  } catch {
    // unparsable input: do not interfere
  }
  const key = name.replace(/[^a-z]/gi, '').toLowerCase();
  if (!BLOCKED.has(key)) return;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `"${name}" uses VS Code's integrated browser, which is disabled in this workspace. Use the Microsoft Edge tools instead: browser_navigate, browser_snapshot, browser_click, browser_type, browser_take_screenshot, browser_console_messages, browser_tabs (MCP server "edge"). Call edge_status / edge_connect if Edge is not connected.`,
    },
  }));
});
