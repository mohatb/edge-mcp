# edge-mcp — Microsoft Edge for VS Code Copilot Chat

Lets GitHub Copilot Chat (Agent mode) drive **Microsoft Edge** instead of VS Code's integrated browser.

It reuses [Playwright MCP](https://github.com/microsoft/playwright-mcp) for all browser automation and adds only
what was missing: Edge launch/reconnect, WSL→Windows connectivity, authorization checks, and a guard that keeps
Copilot off the integrated browser. **No VS Code extension is needed.**

```
Copilot Chat ──MCP/stdio──▶ edge-mcp ──stdio──▶ @playwright/mcp ──CDP──▶ Microsoft Edge
                              │  adds edge_status / edge_connect, lazy launch, auto-reconnect,
                              │  loopback-only debug port, WSL tunnel, attach authorization
```

## Quick start (VS Code extension — one-click toggle)

```bash
git clone <this repo> edge-mcp && cd edge-mcp && npm install
npm run package                                  # builds edge-mcp-0.1.0.vsix
code --install-extension edge-mcp-0.1.0.vsix     # or: Extensions view → ⋯ → Install from VSIX…
```

Reload the window. A **`Edge: OFF`** item appears at the right of the status bar:

* **Click it** (or run **Edge Browser: Toggle Microsoft Edge for Copilot**) → **`Edge: ON`**. Copilot Chat in Agent mode now uses Microsoft Edge.
* **Click it again** → back to the VS Code integrated browser, with your previous settings restored exactly.

Requirements: Node.js ≥ 22 (on the machine where the VS Code window runs: local, WSL, SSH or container), Microsoft Edge, VS Code ≥ 1.101 with Copilot.

What the toggle does (all user-level, so it applies to every workspace; nothing is written into your projects):

| ON | OFF |
|---|---|
| Registers the **Microsoft Edge** MCP server with VS Code (no `mcp.json` needed) | Unregisters it |
| `workbench.browser.enableChatTools=false`, `workbench.browser.openLocalhostLinks=false`, `workbench.externalBrowser="edge"` (previous values are saved) | Restores those three settings to exactly what they were (or unsets them) |
| Installs a guard hook that denies the integrated-browser tools that remain (`openBrowserPage`): `~/.copilot/hooks/edge-mcp-block-integrated-browser.{json,sh,ps1}` for the **Copilot harness** (the default), plus `~/.edge-mcp/hooks` registered in `chat.hookFilesLocations` for the deprecated **Local harness** | Removes both; your own hook files and locations are kept |

### Choose the profile and window mode

| Command (Command Palette → "Edge Browser: …") | What it does |
|---|---|
| **Select Edge profile…** | Pick what Copilot drives: the **dedicated edge-mcp profile** (default) or **one of your real Edge profiles** (listed by name/email). A real profile means its open tabs and signed-in sessions, through the Playwright Extension; the command tells you whether the extension is installed in each profile and offers to open its install page in that profile. |
| **Show / hide the Edge window** | Dedicated profile only. Default: **no window** (see below). Offers to restart Edge so the change applies at once. |
| Open Edge (start / open URL), Show Edge connection status, Enable / Disable | Helpers; Enable/Disable are explicit versions of the toggle. |

Settings: `edgeBrowser.mode`, `edgeBrowser.profileDirectory`, `edgeBrowser.showWindow`, `edgeBrowser.port`,
`edgeBrowser.userDataDir`, `edgeBrowser.edgePath`, `edgeBrowser.allowAttach` (the first three are set by the commands above).

The status bar has two items at the bottom right: **`Edge: ON/OFF`** (click to toggle) and, right next to it, the **current profile** (`Dedicated (background)` or the name of your Edge profile; click to choose another).

**Why the default is "no window":** a visible Edge window takes keyboard focus when it starts and whenever Copilot opens or
switches tabs (measured: launch, `browser_tabs new/select` steal focus; snapshot, click, type, screenshot and navigate do not; the mouse
pointer is never moved). Your typing then lands in Edge. Without a window (headless) nothing can touch your input. Turn the window on
when you want to watch, or to log in (MFA/SSO) once in the dedicated profile; logins persist.

After turning it ON, VS Code may ask you to trust/start the "Microsoft Edge" MCP server (**MCP: List Servers**); then in
Agent mode ask e.g. *"Open http://localhost:3000 in Edge, inspect the page, click through it and report console errors."*
Check **Configure Tools** to see the Edge tools ticked.

Notes and limits:
* All `edgeBrowser.*` settings are machine-scoped (a workspace cannot change them), which is why the extension is enabled in Restricted Mode. If a *workspace* sets `workbench.browser.enableChatTools` itself, it overrides the user-level value; the toggle warns you.
* **Turn it OFF before uninstalling the extension**, otherwise the three settings above stay changed (restore them by hand or see "Remove / clean up").
* The integrated browser itself is part of VS Code's core and cannot be forked or replaced by an extension. Edge opens as a normal Edge window next to VS Code, which is what Copilot controls and what you watch.

The CLI-only setup (no extension, per workspace files) still exists and is described in the sections below. Use *either* the extension *or* `setup`, not both, or you will get two `edge` servers.

## Contents

1. [Manual setup without the extension (per workspace)](#1-install)
2. [Use it from Copilot Chat](#2-use-it-from-copilot-chat)
3. [Modes](#3-modes)
4. [What happens to the integrated browser](#4-what-happens-to-the-integrated-browser)
5. [Revert to the VS Code integrated browser](#5-revert-to-the-vs-code-integrated-browser)
6. [Remove / clean up](#6-remove--clean-up)
7. [Tools and options](#7-tools-and-options)
8. [Security model](#8-security-model)
9. [Platforms](#9-platforms)
10. [Demo and tests](#10-demo-and-tests)
11. [Troubleshooting](#11-troubleshooting)

---

## 1. Install (manual, per workspace — alternative to the extension)

Requirements: Node.js ≥ 22, Microsoft Edge, VS Code with Copilot (Agent mode).

```bash
git clone <this repo> edge-mcp && cd edge-mcp
npm install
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

If `.vscode/*.json` contains comments, `setup` skips that file and says so; add the entries by hand from the table.
Setup options: `--mode launch|attach|extension`, `--port <n>`. Re-running it is safe (idempotent).

Then **reload the VS Code window**.

### Why settings *and* a hook?
With `workbench.browser.enableChatTools=false` VS Code unregisters the read / click / type / screenshot / navigate tools, but it
**keeps a URL-only `openBrowserPage` tool** that still opens a page in the integrated browser (verified in VS Code 1.142 and 1.146).
The hook denies that tool with a message that points the model to the Edge tools. Verified live: in a fresh Copilot session
`openBrowserPage` returns *"Denied by preToolUse hook: … Use the Microsoft Edge tools instead"*; before the hook was in the
Copilot format, the same call opened a page.

Hooks are per harness. VS Code's agent sessions use the **Copilot harness**, which reads `~/.copilot/hooks/*.json`
(`version: 1`, `preToolUse`, `toolName`) when a session **starts**: so turn the toggle on *before* starting a chat, or start a new
chat afterwards. The deprecated Local harness reads `chat.hookFilesLocations` instead; the extension writes both.
The hook is plain shell (no node): a hook command that fails to start makes Copilot deny *every* tool call.
The Edge tools' descriptions also say to prefer them over the integrated browser, because not every client shows server instructions.

## 2. Use it from Copilot Chat

1. After reloading, run **MCP: List Servers → edge → Start Server** if it is not already running.
   (Edge itself is launched lazily on the first browser call.)
2. Switch Copilot Chat to **Agent** mode.
3. Open **Configure Tools** and make sure the `edge` server's tools are ticked.
4. Ask normally, or name the tools explicitly:

   > Open my localhost application in Microsoft Edge, inspect the interface, click through the application, identify any errors, fix them in the source code, and verify the changes in Edge.

   > Use #browser_navigate to open http://localhost:3000, then #browser_snapshot and #browser_console_messages.

Useful helpers: `edge_status` (mode, endpoint, profile, authorization, open tabs) and `edge_connect` (start/restart
Edge and rebuild the connection). If a browser call fails with a connection error, Copilot is told to call these and retry.

Server logs: **MCP: List Servers → edge → Show Output**.

## 3. Modes

| Mode | What it controls | Sessions / logins | Authorization |
|---|---|---|---|
| `launch` (default) | A **dedicated Edge profile** (`%LOCALAPPDATA%\edge-mcp\profile` on Windows/WSL, `~/Library/Application Support/edge-mcp/profile` on macOS, `~/.local/state/edge-mcp/profile` on Linux) started on demand with a loopback-only debug port | Persist in that profile — log in once, it stays logged in | Separate from your daily profile; attaching to any *other* Edge requires `--allow-attach` |
| `extension` | Your **everyday Edge window/profile and its open tabs**, via the [Playwright extension](https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm) | Your real sessions | Edge shows a connect dialog per session: you approve it and choose the tab |
| `attach` | An Edge you started yourself with `--remote-debugging-port` | Whatever that Edge has | Requires `--allow-attach` / `EDGE_MCP_ALLOW_ATTACH=1` |

Why not attach to the default profile? Chromium/Edge (≥ 136) refuse `--remote-debugging-port` on the default user
data directory precisely to protect signed-in sessions. For your real profile use `extension` mode.

**Using one of your real profiles (extension mode)**

1. Run **Edge Browser: Select Edge profile…** and pick the profile. (CLI: `node bin/edge-mcp.mjs profiles` lists them.)
2. If it says the *Playwright Extension* is not installed in that profile, accept "Open install page in Edge", install it
   from the Chrome Web Store page (Edge asks to allow extensions from other stores), and you are done. Without it, browser calls
   fail immediately with these instructions (before, they waited forever).
3. On the first browser call Edge opens a *Playwright Extension* tab: choose the tab to share and click **Allow & select**.
   That is the one moment focus moves to Edge. If you do not approve within 25 s the call returns a message telling you what
   to do instead of blocking; approve, then ask again.

**Does it take over your input in this mode?** Measured (Edge 155, Playwright Extension 0.6.0, your window already open, Windows
foreground window and mouse pointer sampled every 100 ms): the mouse pointer never moved; `browser_navigate`, `browser_snapshot`,
`browser_type`, `browser_click`, `browser_take_screenshot`, `browser_evaluate` and `browser_tabs new` caused **no** focus change.
Focus moved to Edge only (1) when the *Playwright Extension* connect tab opens (once per session, and again if the connection is
rebuilt) and (2) on `browser_tabs select`, which raises the window; the server's instructions tell Copilot to avoid `select` in this mode.
Not measured: whether a new tab becomes the visible tab in your window while you are looking at it. Setting `PLAYWRIGHT_MCP_EXTENSION_TOKEN` (shown on the
dialog) skips the approval, which weakens the authorization step, so it is off by default.

## 4. What happens to the integrated browser

It is **not removed**, and only the workspace where you ran `setup` is affected (everything is workspace-scoped).

| Part | After setup |
|---|---|
| Copilot using it | Read/click/type/screenshot/navigate tools are gone (`enableChatTools=false`); `openBrowserPage` is denied by the hook |
| `localhost` links in terminal/chat | Open in Edge (`openLocalhostLinks=false`, `externalBrowser="edge"`) |
| Title-bar globe button | Hidden (`showInTitleBar=false`) |
| You using it by hand | Still works: **Browser: Open Integrated Browser**, **View > Browser**, `Ctrl+Alt+/` |

## 5. Revert to the VS Code integrated browser

### With the extension (recommended)

Click **`Edge: ON`** in the status bar (or run **Edge Browser: Use the VS Code integrated browser (turn off)**).
The three settings are restored to their previous values (if `workbench.browser.enableChatTools` was already `false` before you turned Edge on, it
goes back to `false` and the toggle tells you, because then Copilot has no integrated-browser tools either), the hooks and the Edge MCP server are removed, and Copilot
uses the integrated browser again. No reload needed; check with *"open http://localhost:3000 in the integrated browser"*.
The toggle is global; to keep Edge on for some projects only, leave it ON and use Option B-style workspace overrides.

### Without the extension (per-workspace `setup`)

Pick one of the three options below. They take effect after **Developer: Reload Window**.

### Option A — one command (undo everything `setup` did)

```bash
node /path/to/edge-mcp/bin/edge-mcp.mjs uninstall --dir /path/to/your/project
```

This removes the `edge` server from `.vscode/mcp.json`, the four `workbench.browser.*` keys from
`.vscode/settings.json`, the hook file, and the edge-mcp block in `.github/copilot-instructions.md`. Your other
settings, MCP servers and instructions are left untouched; files that become empty are deleted. (If a VS Code
JSON file contains comments, the command skips it and tells you which entries to delete manually.)
Because `setup` overwrote any previous values of those four settings, they go back to VS Code's **defaults**
(chat tools on, links open in the integrated browser, globe visible), not to whatever you had before.

### Option B — keep edge-mcp installed, just let Copilot use the integrated browser again

Edit the workspace files:

1. `.vscode/settings.json`: set `"workbench.browser.enableChatTools": true` (or delete the key). Optionally delete
   `openLocalhostLinks`, `externalBrowser` and `showInTitleBar` to restore localhost links and the globe button.
2. Delete `.github/hooks/edge-only-browser.json` (otherwise the hook still denies the integrated browser tools).
3. Delete the `<!-- edge-mcp:start --> … <!-- edge-mcp:end -->` block from `.github/copilot-instructions.md`
   (otherwise Copilot is still told to prefer Edge).
4. Either keep the `edge` server (Copilot may then pick either browser) or stop it: **MCP: List Servers → edge →
   Stop Server**, or untick it under **Configure Tools**.

### Option C — temporary, without touching files

* In Copilot Chat → **Configure Tools**: untick the `edge` server and tick the built-in **browser** tool set.
* The hook still blocks the integrated browser tools, so also delete (or rename) the hook file as in Option B.

### Check it worked

Ask Copilot to "open http://localhost:3000 in the integrated browser". An editor tab with the VS Code browser should
open and Copilot should be able to read the page. Run **Browser: Open Integrated Browser** to check the manual path.

## 6. Remove / clean up

### Extension install
1. Click **`Edge: ON`** → **OFF** (restores your settings). Do this first.
2. Extensions view → **Edge Browser for Copilot** → **Uninstall** (or `code --uninstall-extension edge-mcp.edge-mcp`), then reload.
3. Optional: delete edge-mcp's data. The dedicated Edge profile (cookies/logins of sites opened there) lives in
   `%LOCALAPPDATA%\edge-mcp` on Windows/WSL (WSL: `/mnt/c/Users/<you>/AppData/Local/edge-mcp`),
   `~/Library/Application Support/edge-mcp` on macOS or `~/.local/state/edge-mcp` on Linux; the launch record is in
   `~/.local/state/edge-mcp`. Close the edge-mcp Edge window first, then
   `node bin/edge-mcp.mjs uninstall --purge --dir <any empty temp dir>` removes these (or delete the folders by hand).
4. Delete the cloned `edge-mcp` folder and the `.vsix`.

If you uninstalled while ON and the settings were left behind: delete `workbench.browser.enableChatTools`,
`workbench.browser.openLocalhostLinks` and `workbench.externalBrowser` from your user settings, remove
`~/.edge-mcp/hooks` from `chat.hookFilesLocations`, delete the `~/.edge-mcp` folder, and delete
`~/.copilot/hooks/edge-mcp-block-integrated-browser.json`, `.sh` and `.ps1`.

### Manual (`setup`) install

Do these in order; skip the parts that don't apply.

1. **Revert each workspace you ran `setup` in** (Section 5, Option A). Add `--purge` on the last one to also delete
   edge-mcp's data (step 3):
   ```bash
   node /path/to/edge-mcp/bin/edge-mcp.mjs uninstall --dir /path/to/your/project --purge
   ```
2. **Stop what is running.** Stop the `edge` server (**MCP: List Servers → edge → Stop Server**), close the Edge window
   that edge-mcp launched, and stop `npm run demo` if you started it. (Close Edge *before* `--purge`, otherwise
   Windows refuses to delete the locked profile.)
3. **Delete edge-mcp's data** (`uninstall --purge` does this; manual equivalents):

   | OS | Delete |
   |---|---|
   | Windows / WSL | `%LOCALAPPDATA%\edge-mcp` (WSL: `/mnt/c/Users/<you>/AppData/Local/edge-mcp`) — the dedicated Edge profile and any `test-*` profiles |
   | macOS | `~/Library/Application Support/edge-mcp` |
   | Linux | `~/.local/state/edge-mcp` (or `$XDG_STATE_HOME/edge-mcp`) |

   The launch record `launched.json` is stored separately: `%LOCALAPPDATA%\edge-mcp\` on native Windows (same folder as
   above), otherwise `$XDG_STATE_HOME/edge-mcp` or `~/.local/state/edge-mcp` — on WSL and macOS too, so delete that
   directory as well. The dedicated profile contains cookies and logins of sites you opened there, so deleting
   it also signs you out of them.
4. **Extension mode only:** remove the *Playwright Extension* in Edge (`edge://extensions`) and remove any
   `PLAYWRIGHT_MCP_EXTENSION_TOKEN` you exported.
5. **Delete the tool itself:** remove the `edge-mcp` folder (`rm -rf /path/to/edge-mcp`). Nothing is installed
   globally and no system settings were changed, so nothing else needs undoing. `.playwright-mcp/` folders
   (snapshots, console logs, screenshots) may have been created in the directory where the server ran; delete them if
   you don't need them.
6. **Reload the VS Code window.**

Verify nothing is left (WSL/Linux/macOS shell):

```bash
grep -rn "edge-mcp" .vscode .github 2>/dev/null        # expect no output in your workspace
ls ~/.local/state/edge-mcp 2>&1                       # expect "No such file or directory"
```

## 7. Tools and options

All Playwright MCP tools — `browser_navigate`, `browser_snapshot` (accessibility/DOM tree), `browser_click`,
`browser_type`, `browser_fill_form`, `browser_take_screenshot`, `browser_console_messages`,
`browser_network_requests`, `browser_evaluate`, `browser_tabs` (list/new/select/close), … — plus `edge_status` and
`edge_connect`.

Added by edge-mcp because the wrapped server lacks them: `browser_reload`, `browser_navigate_forward`.

### Compared with VS Code's integrated browser tools (1.146)

| Integrated browser tool | Edge equivalent |
|---|---|
| `open_browser_page`, `navigate_page` (url) | `browser_navigate`, `browser_tabs` (new) |
| `navigate_page` back / forward / reload | `browser_navigate_back`, `browser_navigate_forward`, `browser_reload` |
| `read_page` | `browser_snapshot` (+ `browser_find`) |
| `screenshot_page` | `browser_take_screenshot` |
| `click_element`, `hover_element`, `drag_element` | `browser_click`, `browser_hover`, `browser_drag` |
| `type_in_page` (text / key / submit) | `browser_type`, `browser_press_key`, `browser_fill_form` |
| `handle_dialog` | `browser_handle_dialog` |
| `run_playwright_code` | `browser_run_code_unsafe`, `browser_evaluate` |
| – | extras: console and network (`browser_console_messages`, `browser_network_requests`), `browser_select_option`, `browser_file_upload`, `browser_wait_for`, `browser_resize`, `browser_emulate_media`, `browser_tabs` close/select |

Not available for Edge: the integrated browser's UI features ("share page with agent", "Add element/screenshot to Chat").
Coordinate-based mouse, PDF and tracing/video tools exist in Playwright MCP behind `--caps vision,pdf,devtools`
(pass them after `--`); they are off by default to keep the tool list small.

Connection management: Edge is launched lazily on the first browser call. If you close Edge or it crashes, the next
call relaunches it and reconnects transparently. Failures return explicit messages (Edge not found, endpoint not
authorized, port busy, …).

Commands:

```
edge-mcp [options] [-- <extra @playwright/mcp args>]    run the MCP server (what VS Code starts)
edge-mcp setup     [--dir <workspace>] [--mode ...] [--port <n>]
edge-mcp uninstall [--dir <workspace>] [--purge]
edge-mcp doctor
```

| Option | Env var | Meaning |
|---|---|---|
| `--mode` | `EDGE_MCP_MODE` | `launch` (default), `attach`, `extension` |
| `--port` | `EDGE_MCP_PORT` | debug port, default 9222 |
| `--user-data-dir` | `EDGE_MCP_USER_DATA_DIR` | dedicated profile directory |
| `--profile-directory` | `EDGE_MCP_PROFILE_DIRECTORY` | Edge profile name (extension mode / inside the user data dir) |
| `--edge-path` | `EDGE_PATH` | `msedge` executable (auto-detected otherwise) |
| `--headless` | `EDGE_MCP_HEADLESS=1` | run Edge without a window (the VS Code extension passes this unless `edgeBrowser.showWindow` is on) |
| `--call-timeout` | `EDGE_MCP_CALL_TIMEOUT` | seconds to wait for a browser call before explaining instead of blocking (default 120, 0 = never) |
| `--allow-attach` | `EDGE_MCP_ALLOW_ATTACH=1` | authorize attaching to an Edge edge-mcp did not launch |
| `--no-launch` | `EDGE_MCP_NO_LAUNCH=1` | never start Edge, only connect |
| `--start-url` | | page opened when Edge is launched |

Extra Playwright MCP options go after `--` in the server args, for example
`"args": [".../edge-mcp.mjs", "--", "--caps", "devtools", "--console-level", "warning"]`.

## 8. Security model

* The debug port is always bound to `127.0.0.1` (`--remote-debugging-address=127.0.0.1`); `--remote-allow-origins` is
  never set, so web pages cannot talk to it.
* `launch` mode only touches the dedicated profile. An Edge on the port that edge-mcp did not launch (checked against
  a recorded browser id) is refused unless you opt in with `--allow-attach`; its tabs are not listed before that.
* `extension` mode requires an explicit approval dialog in Edge for each session. Chromium blocks `--remote-debugging-port` on the default profile on purpose; this tool does not work around that. (Edge 155 also has an opt-in "Allow remote debugging for this browser instance" switch at `edge://inspect/#remote-debugging`; I could not verify it works with Playwright MCP, so it is not used.)
* VS Code's normal per-tool confirmation dialogs apply to every browser tool call.
* WSL: Windows Edge listens on Windows loopback only, which WSL2 cannot reach. edge-mcp opens an ephemeral
  `127.0.0.1` listener inside WSL and pipes each connection over stdio through `powershell.exe` to Windows loopback.
  Nothing is bound to a network interface and no firewall/portproxy change is needed. (The WSL-side port must differ
  from Edge's port, otherwise WSL's localhost forwarding steals the Windows port; this is handled.)
* Treat the dedicated profile like any browser profile: sites you log into there are controllable by Copilot while the
  server runs. Use `uninstall --purge` to wipe it.

## 9. Platforms

Windows, macOS, Linux and **WSL2** (Windows Edge driven from WSL; an app on WSL `localhost` is reachable from Edge via
WSL localhost forwarding). Edge is auto-detected; `EDGE_PATH` overrides.

## 10. Demo and tests

```bash
npm run demo     # http://localhost:3000 — a todo app with two deliberate bugs (see demo/public/app.js)
npm test         # unit + end-to-end tests (headless Edge on port 9333; skipped if Edge is missing)
npm run package  # build the .vsix
```

The end-to-end test starts the demo app, launches Edge through MCP, finds the console `TypeError` and the failing
`POST /api/todo` (404), clicks through the UI, patches the source, reloads in Edge and verifies the fix; it then closes
Edge and checks it reconnects, and covers multi-tab handling, reload/forward, the attach authorization, the clean console,
and that output goes to the cache folder. Other tests cover the proxy (watchdog, one-shot recovery, calls run one at a time),
the hooks (the shell script is executed in an empty environment), `setup`/`uninstall`, profile detection, and the extension's toggle
logic against a fake `vscode` API (with throwaway home folders, so tests never touch your real `~/.copilot`).

Verified by hand on a real machine (Windows 11 + WSL2, VS Code 1.146, Edge 158), through the installed extension:
open → inspect → click through → find both bugs → fix → reload → verify (`POST /api/todos → 201`); form fill/select/upload,
hover, drag, key press, confirm dialog, wait, media emulation, resize, tabs, back/forward/reload; recovery after Edge was killed;
no foreground-window change and no mouse movement over ~35 tool calls while another app was in use; the hook denying
`openBrowserPage` in a fresh Copilot session.

Extension mode was verified manually (Playwright extension 0.4.0 and 0.6.0 in throwaway Edge profiles on WSL; connect dialog
approved; navigation, snapshot and tab use worked; focus behaviour measured). It is not in `npm test` because it needs the extension
installed and a click in Edge.

## 11. Troubleshooting

Run `node bin/edge-mcp.mjs doctor` first; server logs: **MCP: List Servers → Microsoft Edge → Show Output**.

Things that used to look like "stuck, waiting for something", and what happens now (each was reproduced):

| Cause | Now |
|---|---|
| Extension mode, Playwright Extension not installed in the profile: the call blocked forever | Fails at once with install steps |
| Extension mode, waiting for you to click *Allow & select* | After 25 s the call returns what to click; approve and retry |
| Edge already open on the dedicated profile without a debug port (22 s wait, then error) | Reported within ~3 s: close that Edge window or pick another profile |
| Window minimized: screenshots time out after 5 s | The window is restored and the screenshot retried once |
| Edge closed or crashed between calls | The call is repaired and retried once |
| Slow `powershell.exe` tunnel probe before every call (WSL; ~0.5 s, more under load) | Readiness is cached for 10 s |
| A JavaScript `alert()` is open | Not a hang: tools answer "modal state"; call `browser_handle_dialog` |
| Any other call that never answers | After `--call-timeout` (120 s) the model gets an explanation |
| The model issued several tool calls at once (they all drive one page and mouse, so they interfered: a hover cancelled a drag) | Browser calls now run one at a time, in order |

Other messages:
* **"…not the dedicated edge-mcp profile … Refusing to attach"**: something else owns the port. Pick another `edgeBrowser.port`, or opt in with `--allow-attach` if intended.
* **WSL**: `powershell.exe` must work (`[interop] enabled=true` in `/etc/wsl.conf`).
* **Copilot still opens the integrated browser**: reload the window, check the toggle says `Edge: ON`, that the `edge` tools are ticked in **Configure Tools**, and that no workspace setting overrides `workbench.browser.enableChatTools`. Tools are loaded per chat session, so start a new chat after toggling.
* **`Console: N errors` includes errors you did not cause?** The dedicated profile now launches with `--disable-extensions`, because Edge's built-in extensions logged a "Permissions policy violation" on every page. (Your own profile in extension mode is untouched.)
* **Where do screenshots, snapshots and logs go?** To `~/.local/state/edge-mcp/output` (`%LOCALAPPDATA%\edge-mcp\output` on Windows), capped at 200 MB: not into your project. `browser_file_upload` only accepts files inside the open workspace folder (Playwright MCP's default sandbox).
* **Tools missing after an update**: `@playwright/mcp` is pinned in `package.json` because its 0.0.x releases change tool schemas; bump it deliberately and re-run `npm test`.
