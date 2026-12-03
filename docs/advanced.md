# Advanced guide

For the basics (install, use, uninstall) see the [README](../README.md). This guide has the details.

**Contents**

1. [How it works](#how-it-works)
2. [What ON and OFF change](#what-on-and-off-change)
3. [Commands and settings](#commands-and-settings)
4. [Profiles and modes](#profiles-and-modes)
5. [Window mode and your keyboard](#window-mode-and-your-keyboard)
6. [The VS Code integrated browser](#the-vs-code-integrated-browser)
7. [Tools](#tools)
8. [Command line and options](#command-line-and-options)
9. [Manual setup without the extension](#manual-setup-without-the-extension)
10. [Security model](#security-model)
11. [Platforms](#platforms)
12. [Build from source, demo and tests](#build-from-source-demo-and-tests)

## How it works

```
Copilot Chat ──MCP/stdio──▶ edge-mcp ──stdio──▶ @playwright/mcp ──CDP──▶ Microsoft Edge
                              │  adds edge_status / edge_connect, lazy launch, auto-reconnect,
                              │  loopback-only debug port, WSL tunnel, attach authorization
```

edge-mcp reuses [Playwright MCP](https://github.com/microsoft/playwright-mcp) for all browser automation and adds only what was missing: Edge launch and reconnect, WSL to Windows connectivity, authorization checks, and a guard that keeps Copilot off the integrated browser.

The VS Code extension is a thin layer on top: the status bar switch, the profile picker and the handling of the VS Code settings. The integrated browser is part of VS Code itself and cannot be replaced or forked by an extension, so the extension turns off Copilot's use of it and registers the Edge tools instead.

## What ON and OFF change

Everything is at user level, so it applies to every workspace. Nothing is written into your projects.

| ON | OFF |
|---|---|
| Registers the **Microsoft Edge** MCP server with VS Code (no `mcp.json` needed) | Unregisters it |
| Sets `workbench.browser.enableChatTools=false`, `workbench.browser.openLocalhostLinks=false` and `workbench.externalBrowser="edge"`. The previous values are saved. | Restores those three settings to exactly what they were (or unsets them) |
| Installs a guard hook that denies the integrated-browser tool that stays registered (`openBrowserPage`): `~/.copilot/hooks/edge-mcp-block-integrated-browser.{json,sh,ps1}` for the **Copilot harness** (the default), plus `~/.edge-mcp/hooks` registered in `chat.hookFilesLocations` for the deprecated **Local harness** | Removes both. Your own hook files and locations are kept. |

If `workbench.browser.enableChatTools` was already `false` before you turned Edge on, it goes back to `false`, and the extension tells you, because then Copilot has no integrated-browser tools either.

If a **workspace** sets `workbench.browser.enableChatTools` itself, it overrides the user-level value. The extension warns you when that happens.

### Why settings and a hook?

With `workbench.browser.enableChatTools=false`, VS Code unregisters the read, click, type, screenshot and navigate tools of the integrated browser. It **keeps a URL-only `openBrowserPage` tool** that still opens a page in the integrated browser (checked in VS Code 1.142 and 1.146). The hook denies that tool with a message that points the model to the Edge tools. In a fresh Copilot session `openBrowserPage` returns *"Denied by preToolUse hook: … Use the Microsoft Edge tools instead"*.

Hooks are per harness. VS Code agent sessions use the **Copilot harness**, which reads `~/.copilot/hooks/*.json` (`version: 1`, `preToolUse`, `toolName`) when a session **starts**. That is why you start a new chat after turning Edge on. The deprecated Local harness reads `chat.hookFilesLocations` instead, so the extension writes both.

The hook is plain shell (bash, or PowerShell on Windows), not Node.js: a hook command that fails to start makes Copilot deny *every* tool call. The descriptions of the Edge tools also say to prefer them over the integrated browser, because not every client shows server instructions.

## Commands and settings

Run these from the Command Palette (**Ctrl+Shift+P**, then type *Edge Browser*).

| Command | What it does |
|---|---|
| **Toggle Microsoft Edge for Copilot** | The status bar switch. |
| **Use Microsoft Edge for Copilot (turn on)** / **Use the VS Code integrated browser (turn off)** | Explicit versions of the switch. |
| **Select Edge profile…** | Pick the dedicated profile or one of your real Edge profiles (listed by name and email). It tells you whether the Playwright Extension is installed in each, and offers to open its install page in that profile. |
| **Show / hide the Edge window** | Dedicated profile only. Default: no window. Offers to restart Edge so the change applies at once. |
| **Open Edge (start / open URL)** | Starts the Edge window that Copilot controls, optionally on a URL. |
| **Show Edge connection status** | Mode, endpoint, profile, authorization and open tabs, plus a hint if something is wrong. |
| **Remove everything and uninstall…** | Turns Edge off, closes the Edge it started, deletes the dedicated profile and cache, and uninstalls the extension. Your own Edge profiles are never touched. Only folders named `edge-mcp` are deleted. |

Settings (all *machine* scoped, so a workspace cannot change them; this is also why the extension works in Restricted Mode):

| Setting | Meaning |
|---|---|
| `edgeBrowser.mode` | `launch` (default), `extension` or `attach`. Set by **Select Edge profile…**. |
| `edgeBrowser.profileDirectory` | Edge profile folder for `extension` mode, for example `Default` or `Profile 1`. Set by **Select Edge profile…**. |
| `edgeBrowser.showWindow` | Show the Edge window (dedicated profile only). Default off. Set by **Show / hide the Edge window**. |
| `edgeBrowser.port` | Remote debugging port, loopback only. Default 9222. |
| `edgeBrowser.userDataDir` | Dedicated profile folder. Default: a separate `edge-mcp` profile. |
| `edgeBrowser.edgePath` | Path to `msedge`. Auto-detected when empty. |
| `edgeBrowser.allowAttach` | Authorize attaching to an Edge that this extension did not start. Exposes its tabs and signed-in sessions to Copilot. |

The status bar has two items: **Edge: ON/OFF** (click to switch) and, next to it, the **current profile** (`Dedicated (background)` or the name of your Edge profile; click to choose another).

## Profiles and modes

| Mode | What it controls | Sessions and logins | Authorization |
|---|---|---|---|
| `launch` (default) | A **dedicated Edge profile** (`%LOCALAPPDATA%\edge-mcp\profile` on Windows and WSL, `~/Library/Application Support/edge-mcp/profile` on macOS, `~/.local/state/edge-mcp/profile` on Linux), started on demand with a loopback-only debug port | Kept in that profile: log in once and it stays logged in | Separate from your daily profile. Attaching to any *other* Edge needs `allowAttach` / `--allow-attach`. |
| `extension` | **Your everyday Edge profile and its open tabs**, through the [Playwright Extension](https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm) | Your real sessions | Edge shows a connect page for each session: you approve it and choose the tab |
| `attach` | An Edge you started yourself with `--remote-debugging-port` | Whatever that Edge has | Needs `allowAttach` / `--allow-attach` / `EDGE_MCP_ALLOW_ATTACH=1` |

**Why not attach to the default profile?** Chromium and Edge (version 136 and later) refuse `--remote-debugging-port` on the default user data directory, on purpose, to protect signed-in sessions. For your real profile use `extension` mode.

### Using one of your real profiles (`extension` mode)

1. Run **Edge Browser: Select Edge profile…** and pick the profile. (Command line: `node bin/edge-mcp.mjs profiles` lists them.)
2. If it says the Playwright Extension is not installed in that profile, accept **Open install page in Edge** and install it from the Chrome Web Store page (Edge asks you to allow extensions from other stores). Without it, browser calls fail at once with these instructions instead of waiting.
3. On the first browser call Edge opens a Playwright Extension tab: choose the tab to share and click **Allow & select**. That is the one moment focus moves to Edge. If you do not approve within 25 seconds, the call returns a message that says what to do instead of blocking. Approve, then ask again.

Setting `PLAYWRIGHT_MCP_EXTENSION_TOKEN` (shown on the approval page) skips the approval. That weakens the authorization step, so it is off by default.

**Does it take over your input in this mode?** Measured with Edge 155 and Playwright Extension 0.6.0, with the Edge window already open, sampling the Windows foreground window and the mouse pointer every 100 ms:

- The mouse pointer never moved.
- `browser_navigate`, `browser_snapshot`, `browser_type`, `browser_click`, `browser_take_screenshot`, `browser_evaluate` and `browser_tabs new` caused **no** focus change.
- Focus moved to Edge only when the Playwright Extension connect tab opens (once per session, and again if the connection is rebuilt) and on `browser_tabs select`, which raises the window. The server's instructions tell Copilot to avoid `select` in this mode.
- Not measured: whether a new tab becomes the visible tab in your window while you are looking at it.

### Edge Beta, Dev, Canary or a portable Edge

Set `EDGE_MCP_EDGE_USER_DATA_DIR` to that Edge's `User Data` folder, so the profile picker looks in the right place, and set `edgeBrowser.edgePath` to its `msedge` executable.

## Window mode and your keyboard

Default: **no window** (Edge runs headless). A visible Edge window takes keyboard focus when it starts and whenever Copilot opens or switches tabs. Measured: launch and `browser_tabs new/select` take focus; snapshot, click, type, screenshot and navigate do not; the mouse pointer is never moved. Your typing would then land in Edge. Without a window, nothing can touch your input.

Turn the window on when you want to watch, or to log in (MFA, SSO) once in the dedicated profile. Logins persist.

## The VS Code integrated browser

It is **not removed**. While Edge is ON:

| Part | Result |
|---|---|
| Copilot using it | The read, click, type, screenshot and navigate tools are gone (`enableChatTools=false`). `openBrowserPage` is denied by the hook. |
| `localhost` links in the terminal and chat | Open in Edge (`openLocalhostLinks=false`, `externalBrowser="edge"`) |
| You using it by hand | Still works: **Browser: Open Integrated Browser**, **View > Browser**, `Ctrl+Alt+/` |

## Tools

All Playwright MCP tools: `browser_navigate`, `browser_snapshot` (accessibility and DOM tree), `browser_click`, `browser_type`, `browser_fill_form`, `browser_take_screenshot`, `browser_console_messages`, `browser_network_requests`, `browser_evaluate`, `browser_tabs` (list, new, select, close) and more. In addition:

- `edge_status`: mode, endpoint, profile, authorization and open tabs.
- `edge_connect`: start or restart Edge and rebuild the connection. If a browser call fails with a connection error, Copilot is told to call these and retry.
- `browser_reload` and `browser_navigate_forward`, added because the wrapped server lacks them.

Connection management: Edge is started on the first browser call. If you close Edge or it crashes, the next call starts it again and reconnects. Failures return explicit messages (Edge not found, endpoint not authorized, Edge could not be started, …). Browser calls run one at a time, in order, because they all drive the same page and mouse.

### Compared with the integrated browser tools (VS Code 1.146)

| Integrated browser tool | Edge equivalent |
|---|---|
| `open_browser_page`, `navigate_page` (url) | `browser_navigate`, `browser_tabs` (new) |
| `navigate_page` back, forward, reload | `browser_navigate_back`, `browser_navigate_forward`, `browser_reload` |
| `read_page` | `browser_snapshot` (+ `browser_find`) |
| `screenshot_page` | `browser_take_screenshot` |
| `click_element`, `hover_element`, `drag_element` | `browser_click`, `browser_hover`, `browser_drag` |
| `type_in_page` (text, key, submit) | `browser_type`, `browser_press_key`, `browser_fill_form` |
| `handle_dialog` | `browser_handle_dialog` |
| `run_playwright_code` | `browser_run_code_unsafe`, `browser_evaluate` |
| – | extras: console and network (`browser_console_messages`, `browser_network_requests`), `browser_select_option`, `browser_file_upload`, `browser_wait_for`, `browser_resize`, `browser_emulate_media`, `browser_tabs` close and select |

Not available for Edge: the integrated browser's own UI features ("share page with agent", "Add element/screenshot to Chat"). Coordinate-based mouse, PDF and tracing/video tools exist in Playwright MCP behind `--caps vision,pdf,devtools` (pass them after `--`). They are off by default to keep the tool list small.

## Command line and options

The MCP server and a few helper commands can also be run directly:

```
edge-mcp [options] [-- <extra @playwright/mcp args>]    run the MCP server (what VS Code starts)
edge-mcp setup     [--dir <workspace>] [--mode ...] [--port <n>]
edge-mcp uninstall [--dir <workspace>] [--purge]
edge-mcp doctor                                         check Edge, WSL interop and connectivity
edge-mcp profiles                                       list your Edge profiles
```

(Run them as `node bin/edge-mcp.mjs …` from a clone of this repository, or from the extension folder.)

| Option | Env var | Meaning |
|---|---|---|
| `--mode` | `EDGE_MCP_MODE` | `launch` (default), `attach`, `extension` |
| `--port` | `EDGE_MCP_PORT` | debug port, default 9222 |
| `--user-data-dir` | `EDGE_MCP_USER_DATA_DIR` | dedicated profile folder |
| `--profile-directory` | `EDGE_MCP_PROFILE_DIRECTORY` | Edge profile name (`extension` mode, or inside the user data dir) |
| `--edge-path` | `EDGE_PATH` | `msedge` executable (auto-detected otherwise) |
| `--headless` | `EDGE_MCP_HEADLESS=1` | run Edge without a window (the extension passes this unless `edgeBrowser.showWindow` is on) |
| `--call-timeout` | `EDGE_MCP_CALL_TIMEOUT` | seconds to wait for a browser call before explaining instead of blocking (default 120, 0 = never) |
| `--allow-attach` | `EDGE_MCP_ALLOW_ATTACH=1` | authorize attaching to an Edge that edge-mcp did not start |
| `--no-launch` | `EDGE_MCP_NO_LAUNCH=1` | never start Edge, only connect |
| `--start-url` | | page opened when Edge is started |
| | `EDGE_MCP_EDGE_USER_DATA_DIR` | where Edge's own profiles live (for Edge Beta, Dev, Canary or tests) |

Extra Playwright MCP options go after `--` in the server arguments, for example `"args": [".../edge-mcp.mjs", "--", "--caps", "devtools", "--console-level", "warning"]`.

## Manual setup without the extension

This is the older, per-workspace way. Use **either** the extension **or** `setup`, not both, or you will get two `edge` servers.

```bash
git clone https://github.com/mohatb/edge-mcp.git && cd edge-mcp && npm install
node bin/edge-mcp.mjs doctor                              # checks Edge, WSL interop, connectivity
node bin/edge-mcp.mjs setup --dir /path/to/your/project   # configure one workspace
```

`setup` **merges** into (never overwrites) these files in the workspace:

| File | What is added |
|---|---|
| `.vscode/mcp.json` | the `edge` MCP server (`node <path>/bin/edge-mcp.mjs`) |
| `.vscode/settings.json` | `workbench.browser.enableChatTools: false`, `workbench.browser.openLocalhostLinks: false`, `workbench.externalBrowser: "edge"`, `workbench.browser.showInTitleBar: false` |
| `.github/hooks/edge-only-browser.json` | a `PreToolUse` hook that **denies** the integrated-browser tools |
| `.github/copilot-instructions.md` | a marked block telling Copilot to always use the Edge tools |

If `.vscode/*.json` contains comments, `setup` skips that file and says so; add the entries by hand from the table. Options: `--mode launch|attach|extension`, `--port <n>`. Running it again is safe. Then reload the VS Code window, run **MCP: List Servers → edge → Start Server** if needed, and use Agent mode.

### Undo a manual setup

**Option A: one command** (undoes everything `setup` did):

```bash
node /path/to/edge-mcp/bin/edge-mcp.mjs uninstall --dir /path/to/your/project
```

It removes the `edge` server from `.vscode/mcp.json`, the four `workbench.browser.*` keys from `.vscode/settings.json`, the hook file, and the edge-mcp block in `.github/copilot-instructions.md`. Your other settings, MCP servers and instructions stay; files that become empty are deleted. Because `setup` overwrote the previous values of those four settings, they go back to VS Code's **defaults**, not to whatever you had before. Add `--purge` to also delete edge-mcp's data (the dedicated profile and cache; close Edge first).

**Option B: keep edge-mcp, let Copilot use the integrated browser again.** Edit the workspace files:

1. `.vscode/settings.json`: set `"workbench.browser.enableChatTools": true` (or delete the key). Optionally delete `openLocalhostLinks`, `externalBrowser` and `showInTitleBar`.
2. Delete `.github/hooks/edge-only-browser.json`, otherwise the hook still denies the integrated browser tools.
3. Delete the `<!-- edge-mcp:start --> … <!-- edge-mcp:end -->` block from `.github/copilot-instructions.md`.
4. Keep the `edge` server (Copilot may then pick either browser) or stop it: **MCP: List Servers → edge → Stop Server**.

**Option C: temporary, without touching files.** In Copilot Chat → **Configure Tools**, untick the `edge` server and tick the built-in **browser** tool set. The hook still blocks the integrated browser tools, so also delete or rename the hook file.

To check, ask Copilot to "open http://localhost:3000 in the integrated browser". A VS Code browser tab should open.

### Remove everything from a manual setup

1. Run Option A in every workspace you ran `setup` in.
2. Stop the `edge` server, close the Edge window that edge-mcp started, and stop `npm run demo` if you started it. Close Edge **before** deleting its profile, because Windows refuses to delete a locked profile.
3. Delete the data folders (`uninstall --purge` does this):

   | OS | Delete |
   |---|---|
   | Windows, WSL | `%LOCALAPPDATA%\edge-mcp` (in WSL: `/mnt/c/Users/<you>/AppData/Local/edge-mcp`), which holds the dedicated profile and any `test-*` profiles |
   | macOS | `~/Library/Application Support/edge-mcp` |
   | Linux | `~/.local/state/edge-mcp` (or `$XDG_STATE_HOME/edge-mcp`) |

   The launch record `launched.json` is stored separately: in `%LOCALAPPDATA%\edge-mcp\` on native Windows (the same folder), otherwise in `$XDG_STATE_HOME/edge-mcp` or `~/.local/state/edge-mcp`, on WSL and macOS too. Delete that folder as well. The dedicated profile holds the cookies and logins of sites you opened there, so deleting it signs you out of them.
4. `extension` mode only: remove the Playwright Extension in Edge (`edge://extensions`) and any `PLAYWRIGHT_MCP_EXTENSION_TOKEN` you exported.
5. Delete the cloned `edge-mcp` folder. Nothing is installed globally and no system setting was changed. `.playwright-mcp/` folders (snapshots, console logs, screenshots) may exist where the server ran; delete them if you do not need them.
6. Reload the VS Code window.

Check that nothing is left (WSL, Linux, macOS):

```bash
grep -rn "edge-mcp" .vscode .github 2>/dev/null        # expect no output in your workspace
ls ~/.local/state/edge-mcp 2>&1                        # expect "No such file or directory"
```

## Security model

- The debug port is always bound to `127.0.0.1` (`--remote-debugging-address=127.0.0.1`). `--remote-allow-origins` is never set, so web pages cannot talk to it.
- `launch` mode only touches the dedicated profile. An Edge on the port that edge-mcp did not start (checked against a recorded browser id) is refused unless you opt in with `allowAttach`. Its tabs are not listed before that.
- `extension` mode needs an explicit approval in Edge for each session. Chromium blocks `--remote-debugging-port` on the default profile on purpose, and this tool does not work around that. (Edge 155 also has an opt-in "Allow remote debugging for this browser instance" switch at `edge://inspect/#remote-debugging`. It has not been verified to work with Playwright MCP, so it is not used.)
- VS Code's normal per-tool confirmation applies to every browser tool call.
- WSL: Windows Edge listens on Windows loopback only, which WSL2 cannot reach. edge-mcp opens a temporary `127.0.0.1` listener inside WSL and pipes each connection over stdio through `powershell.exe` to Windows loopback. Nothing is bound to a network interface, and no firewall or port proxy change is needed. (The WSL-side port must differ from Edge's port, otherwise WSL's localhost forwarding takes over the Windows port. This is handled.)
- Treat the dedicated profile like any browser profile: sites you log in to there can be controlled by Copilot while the server runs. **Remove everything and uninstall…** wipes it.
- The uninstall command only deletes folders named `edge-mcp`. A custom `edgeBrowser.userDataDir` outside such a folder is never deleted.

## Platforms

Windows, macOS, Linux and **WSL2** (Windows Edge driven from WSL; an app on WSL `localhost` is reachable from Edge through WSL localhost forwarding). Edge is auto-detected; `EDGE_PATH` or `edgeBrowser.edgePath` overrides.

Tested: Windows 11 with WSL2, VS Code 1.146, Edge 158. Windows without WSL, macOS and Linux are implemented but not yet tested.

## Build from source, demo and tests

```bash
git clone https://github.com/mohatb/edge-mcp.git && cd edge-mcp
npm install
npm run package  # builds edge-mcp-<version>.vsix
npm run demo     # http://localhost:3000, a todo app with two deliberate bugs (see demo/public/app.js)
npm test         # unit and end-to-end tests (headless Edge; skipped if Edge is missing)
```

The end-to-end test starts the demo app, starts Edge through MCP, finds the console `TypeError` and the failing `POST /api/todo` (404), clicks through the UI, patches the source, reloads in Edge and verifies the fix. It then closes Edge and checks that it reconnects. It also covers multiple tabs, reload and forward, the attach authorization, a clean console, and that output goes to the cache folder. Other tests cover the proxy (watchdog, one-shot recovery, calls run one at a time), the hooks (the shell script runs in an empty environment), `setup` and `uninstall`, profile detection, the data purge, and the extension's toggle logic against a fake `vscode` API. Tests use throwaway home folders and profiles, so they never touch your real `~/.copilot` or your Edge profile.

**Careful when you try *Remove everything and uninstall…* by hand in a test VS Code: it deletes real data** (the dedicated profile and the cache) unless the test is isolated first. Point `edgeBrowser.userDataDir` at a throwaway folder named `edge-mcp/profile`, give the VS Code process its own `HOME`, `COPILOT_HOME` and `XDG_STATE_HOME`, and check that **Edge Browser: Show Edge connection status** shows those paths before you run it. (A VS Code server or web build started with `--user-data-dir` reads machine-scoped settings from `<user-data-dir>/Machine/settings.json`.)

Checked by hand on Windows 11 with WSL2 (VS Code 1.146, Edge 158), through the installed extension: open, inspect, click through, find both bugs, fix, reload, verify; form fill, select and upload; hover, drag, key press, confirm dialog, wait, media emulation, resize, tabs, back, forward and reload; recovery after Edge was killed; no foreground window change and no mouse movement over about 35 tool calls while another application was in use; and the hook denying `openBrowserPage` in a fresh Copilot session.

`extension` mode was checked by hand (Playwright Extension 0.4.0 and 0.6.0 in throwaway Edge profiles on WSL; connect page approved; navigation, snapshot and tab use worked; focus behavior measured). It is not part of `npm test` because it needs the extension installed and a click in Edge.
