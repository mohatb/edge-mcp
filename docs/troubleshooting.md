# Troubleshooting

Back to the [README](../README.md) · [Advanced guide](advanced.md)

**Contents**

1. [First steps](#first-steps)
2. [Copilot still uses the VS Code browser](#copilot-still-uses-the-vs-code-browser)
3. [The Microsoft Edge server does not start](#the-microsoft-edge-server-does-not-start)
4. [Edge is not found, or the port is busy](#edge-is-not-found-or-the-port-is-busy)
5. [Things that look stuck](#things-that-look-stuck)
6. [Using your own profile](#using-your-own-profile)
7. [WSL](#wsl)
8. [I uninstalled the extension while Edge was ON](#i-uninstalled-the-extension-while-edge-was-on)
9. [Settings Sync](#settings-sync)
10. [Report a problem](#report-a-problem)

## First steps

1. Run **Edge Browser: Show Edge connection status** from the Command Palette (**Ctrl+Shift+P**). It shows the mode, the endpoint, the profile, whether it is authorized and the open tabs, with a hint when something is wrong.
2. Read the server log: **MCP: List Servers** → **Microsoft Edge** → **Show Output**.
3. If you have a clone of this repository: `node bin/edge-mcp.mjs doctor` checks Edge, WSL interop and connectivity.

## Copilot still uses the VS Code browser

- Check that the status bar says **Edge: ON**.
- Start a **new chat**. The guard hook is read when a chat session starts, and an open chat keeps its old tool list.
- Run **MCP: List Servers** and check that **Microsoft Edge** is **Running**. In Copilot Chat, **Configure Tools** should show the Edge tools ticked.
- If a workspace sets `workbench.browser.enableChatTools` itself, it overrides the user-level value. The extension shows a warning when that happens. Remove that line from the workspace settings.
- If `workbench.browser.enableChatTools` was already `false` before you turned Edge on, Copilot has no integrated-browser tools after you turn Edge off. Set it to `true` if you want them.

## The Microsoft Edge server does not start

- The server is started with `node`. Check `node --version` in a terminal **where the VS Code window runs**. It must be 22 or newer. In a WSL, SSH or dev container window, that means inside it. Reload the window after installing Node.js.
- VS Code may ask you to trust the folder and the server the first time. If you declined, run **MCP: List Servers** → **Microsoft Edge** → **Start Server**.
- The extension has to be installed in the window where your project lives (WSL, SSH, container), not only on the local side.

## Edge is not found, or the port is busy

| What you see | What to do |
|---|---|
| *Microsoft Edge was not found* | Install Edge, or set `edgeBrowser.edgePath` to your `msedge` executable. |
| *Edge could not be started with a debug port … an Edge window is already open on this profile* | Close that Edge window (it is the dedicated profile's window, not your everyday one) and try again, or choose another profile with **Edge Browser: Select Edge profile…**. If there is no such window, another program may be using the debug port: change `edgeBrowser.port`. |
| *An Edge instance is listening on 127.0.0.1:… but it is not the dedicated edge-mcp profile. Refusing to attach without explicit authorization* | Another Edge is using the debug port, and this extension did not start it, so it refuses to control it. Close that Edge, or change `edgeBrowser.port`. Only if you really want Copilot to control that Edge, turn on `edgeBrowser.allowAttach` (this exposes its tabs and logins to Copilot). |

## Things that look stuck

Each of these was reproduced and has a fix built in:

| Cause | What happens now |
|---|---|
| `extension` mode, and the Playwright Extension is not installed in the profile: the call used to wait forever | It fails at once and says how to install it |
| `extension` mode, waiting for you to click **Allow & select** | After 25 seconds the call returns what to click. Approve, then ask again. |
| Edge is already open on the dedicated profile without a debug port (used to wait 22 s, then fail) | Reported within about 3 seconds: close that Edge window, or pick another profile |
| The window is minimized and screenshots time out after 5 s | The window is restored and the screenshot is tried once more |
| Edge was closed or crashed between calls | The call is repaired and tried once more |
| Slow `powershell.exe` tunnel check before every call (WSL, about 0.5 s, more under load) | Readiness is cached for 10 seconds |
| A JavaScript `alert()` is open | Not a hang: the tools answer *modal state*. Call `browser_handle_dialog`. |
| Any other call that never answers | After `--call-timeout` (120 s) the model gets an explanation |
| The model started several tool calls at once. They share one page and mouse, so they interfered (a hover cancelled a drag). | Browser calls run one at a time, in order |

## Using your own profile

- The Playwright Extension must be installed **in that Edge profile**. **Select Edge profile…** says whether it is, and can open the install page. Edge asks you to allow extensions from other stores.
- Your Edge window must be open. On the first browser call, Edge opens a Playwright Extension tab: choose the tab to share and click **Allow & select**. Without a click within 25 seconds, Copilot is told what to do, then asks you again.
- Edge comes to the front once per session for that approval. Dedicated profile mode never does.
- If your organization blocks extensions or remote debugging in Edge, own-profile mode may not work. The dedicated profile does not need either.

## WSL

- Windows Edge is driven from WSL through `powershell.exe`, so **WSL interop must be enabled** (running `powershell.exe -NoProfile -Command "echo ok"` in WSL should print `ok`).
- An app on WSL `localhost` is reachable from Windows Edge through WSL localhost forwarding (the default in WSL2).
- The dedicated profile lives on the Windows side, in `%LOCALAPPDATA%\edge-mcp` (in WSL: `/mnt/c/Users/<you>/AppData/Local/edge-mcp`).

## I uninstalled the extension while Edge was ON

If you used **Remove everything and uninstall…**, or turned Edge OFF before uninstalling, there is nothing to do. If you uninstalled while Edge was ON, these things are left behind. Remove them by hand:

1. In your VS Code **user settings (JSON)**, delete `workbench.browser.enableChatTools`, `workbench.browser.openLocalhostLinks` and `workbench.externalBrowser`, or set them back to what you had before. (Open them with **Preferences: Open User Settings (JSON)**.)
2. In the same file, remove `~/.edge-mcp/hooks` from `chat.hookFilesLocations`. If it is the only entry, delete the setting.
3. Delete the folder `~/.edge-mcp` (Windows: `%USERPROFILE%\.edge-mcp`).
4. Delete `edge-mcp-block-integrated-browser.json`, `edge-mcp-block-integrated-browser.sh` and `edge-mcp-block-integrated-browser.ps1` from `~/.copilot/hooks` (Windows: `%USERPROFILE%\.copilot\hooks`).
5. Optional: delete the data folders, see [Uninstall](../README.md#uninstall) in the README.

## Settings Sync

If Settings Sync is on, the settings that the switch changes (`workbench.browser.enableChatTools`, `workbench.browser.openLocalhostLinks`, `workbench.externalBrowser`, `chat.hookFilesLocations`) can sync to your other computers, where this extension may not be installed. Either install the extension there too, or add these four settings to `settingsSync.ignoredSettings` and turn Edge OFF before the settings sync.

## Report a problem

[Open an issue](https://github.com/mohatb/edge-mcp/issues) and include:

- the text from **Edge Browser: Show Edge connection status**,
- the server log (**MCP: List Servers** → **Microsoft Edge** → **Show Output**),
- your VS Code version, Edge version, operating system, and whether you use WSL, SSH or a dev container.

Remove anything private (names, email addresses, internal URLs) before you post.
