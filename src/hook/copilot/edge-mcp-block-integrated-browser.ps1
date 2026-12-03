# Copilot "preToolUse" hook installed by the Edge Browser for Copilot VS Code extension (Windows variant).
# Denies VS Code's integrated-browser tools so Copilot uses the Microsoft Edge tools instead.
# A hook that cannot run makes Copilot deny every tool call, so any parsing problem falls through to "no decision".
try {
    $raw = [Console]::In.ReadToEnd()
    $payload = $raw | ConvertFrom-Json
    $name = if ($payload.toolName) { [string]$payload.toolName } else { [string]$payload.tool_name }
    $key = ($name -replace '[^A-Za-z]', '').ToLowerInvariant()
    $safe = $name -replace '[^A-Za-z0-9_.:-]', ''
    $blocked = @('openbrowserpage', 'readpage', 'screenshotpage', 'navigatepage', 'clickelement', 'typeinpage', 'hoverelement', 'dragelement', 'handledialog', 'runplaywrightcode', 'opensimplebrowser')
    if ($blocked -contains $key) {
        $reason = "$safe uses the VS Code integrated browser, which is switched off while Edge Browser is ON. Use the Microsoft Edge tools instead: browser_navigate, browser_snapshot, browser_click, browser_type, browser_take_screenshot, browser_console_messages, browser_tabs. Call edge_status or edge_connect if Edge is not connected."
        @{ permissionDecision = 'deny'; permissionDecisionReason = $reason } | ConvertTo-Json -Compress
    } else {
        '{}'
    }
} catch {
    '{}'
}
exit 0
