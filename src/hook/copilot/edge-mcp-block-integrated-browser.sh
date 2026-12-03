#!/bin/bash
# Copilot "preToolUse" hook installed by the Edge Browser for Copilot VS Code extension.
# Denies VS Code's integrated-browser tools so Copilot uses the Microsoft Edge tools instead.
# Plain shell on purpose: a hook that cannot start (for example node missing from PATH) makes Copilot deny EVERY tool call.

input=$(cat)

# Works for the Copilot payload ("toolName") and the Claude-style alias ("tool_name"); the first match is the real field.
name=$(printf '%s' "$input" | grep -oE '"tool_?[Nn]ame"[[:space:]]*:[[:space:]]*"[^"]*"' | head -1 | sed 's/.*:[[:space:]]*"\(.*\)"/\1/')
safe=$(printf '%s' "$name" | tr -cd 'A-Za-z0-9_.:-')
key=$(printf '%s' "$name" | tr 'A-Z' 'a-z' | tr -cd 'a-z')

if [ -f "$HOME/.edge-mcp/hook-debug" ]; then
  mkdir -p "$HOME/.edge-mcp" && printf '%s %s\n' "$(date -u +%FT%TZ)" "$name" >> "$HOME/.edge-mcp/hook-debug.log"
fi

case "$key" in
  openbrowserpage|readpage|screenshotpage|navigatepage|clickelement|typeinpage|hoverelement|dragelement|handledialog|runplaywrightcode|opensimplebrowser)
    printf '{"permissionDecision":"deny","permissionDecisionReason":"%s uses the VS Code integrated browser, which is switched off while Edge Browser is ON. Use the Microsoft Edge tools instead: browser_navigate, browser_snapshot, browser_click, browser_type, browser_take_screenshot, browser_console_messages, browser_tabs. Call edge_status or edge_connect if Edge is not connected."}' "$safe"
    ;;
  *)
    printf '{}'
    ;;
esac
exit 0
