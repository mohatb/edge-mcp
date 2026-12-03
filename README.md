# Edge Browser for Copilot

Use **Microsoft Edge** from GitHub Copilot Chat, instead of VS Code's built-in browser.

<img src="docs/images/status-bar-on.png" width="740" alt="The Edge: ON switch and the profile picker in the VS Code status bar">

- **One switch.** Click **Edge: OFF** in the status bar to turn Edge on. Click it again to go back.
- **Copilot drives Edge.** In Agent mode, Copilot can open pages, read them, click, type, take screenshots and read console errors, all in Edge.
- **Out of your way.** By default Edge runs in the background with no window, so it never takes over your keyboard or mouse.
- **Your own profile, if you want it.** Copilot can use your real Edge profile, with your open tabs and logins.
- **Easy to undo.** Turning it off puts your VS Code settings back exactly as they were, and one command removes everything.

> This is an independent project, not an official Microsoft or GitHub product. It builds on [Playwright MCP](https://github.com/microsoft/playwright-mcp).

**Jump to:** [Install](#install) · [Use it](#use-it) · [Choose a profile](#choose-which-edge-profile-copilot-uses) · [Turn it off](#turn-it-off) · [Update](#update) · [Uninstall](#uninstall) · [Troubleshooting](#troubleshooting) · [Privacy and safety](#privacy-and-safety)

## Requirements

- **VS Code 1.101 or newer** with GitHub Copilot Chat (Agent mode).
- **Microsoft Edge.**
- **Node.js 22 or newer**, on the machine where your VS Code window runs. Check with `node --version`. If you use WSL, SSH or a dev container, that means inside it. Get Node.js from [nodejs.org](https://nodejs.org).

## Install

1. Download **edge-mcp.vsix** from the [latest release](https://github.com/mohatb/edge-mcp/releases/latest).
2. In VS Code open the Extensions view (**Ctrl+Shift+X**), click **…**, choose **Install from VSIX…** and pick the file you downloaded.

   <img src="docs/images/install-from-vsix.png" width="600" alt="The Extensions view menu with Install from VSIX highlighted">

3. VS Code asks *"Use Microsoft Edge instead of the integrated browser?"* Click **Turn on**. (If you miss it, use the status bar switch, see below.)

   <img src="docs/images/first-run-prompt.png" width="470" alt="The prompt after installing: Use Microsoft Edge instead of the integrated browser? with Turn on and Not now buttons">

Prefer a terminal? These commands download and install the latest version, and they work for updates too:

```bash
# macOS, Linux, WSL
curl -fsSL -o edge-mcp.vsix https://github.com/mohatb/edge-mcp/releases/latest/download/edge-mcp.vsix
code --install-extension edge-mcp.vsix --force
```

```powershell
# Windows PowerShell
curl.exe -fsSL -o edge-mcp.vsix https://github.com/mohatb/edge-mcp/releases/latest/download/edge-mcp.vsix
code --install-extension edge-mcp.vsix --force
```

Using **WSL, SSH or a dev container**? Do the steps in that VS Code window, so the extension is installed where your project lives.

## Use it

1. Look at the bottom-right corner of the VS Code window. Click **Edge: OFF**. It changes to **Edge: ON**.

   <img src="docs/images/status-bar-off.png" width="640" alt="The status bar with Edge: OFF and the profile name, both outlined in red">

   Hover over the switch to see what it is doing.

2. Start a **new chat** in **Agent** mode. A chat that was already open keeps its old tools.
3. Ask Copilot to do something in the browser, for example:

   > Open http://localhost:3000 in Edge, click through the app and tell me about any console errors.

4. The first time, VS Code may ask you to trust the folder and the **Microsoft Edge** server. Say yes. You can check that the server is running with **Ctrl+Shift+P** → **MCP: List Servers**.

   <img src="docs/images/mcp-server-running.png" width="614" alt="MCP: List Servers showing Microsoft Edge as Running">

VS Code still asks you to confirm tool calls the way it normally does.

All Edge commands are in the Command Palette (**Ctrl+Shift+P**, then type *Edge Browser*):

<img src="docs/images/command-palette.png" width="614" alt="The Command Palette filtered by Edge Browser, listing all commands">

## Choose which Edge profile Copilot uses

By default Copilot uses a **dedicated profile** that belongs to this extension. To pick another one, click the profile name next to the switch, or run **Edge Browser: Select Edge profile…**

<img src="docs/images/profile-picker.png" width="614" alt="The profile picker listing the dedicated profile and two Edge profiles">

| | Dedicated profile (default) | Your own Edge profile |
|---|---|---|
| Setup | None | Install the [Playwright Extension](https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm) in that profile, once. The picker tells you if it is missing and can open the install page. |
| What Copilot sees | A clean browser. Log in to a site there once and it stays logged in. | Your open tabs and signed-in sessions |
| Approval | None | You click **Allow & select** in Edge, once per session |
| Window | None, it runs in the background | Your normal Edge window |
| Your keyboard and mouse | Never taken | Edge comes to the front once per session, for the approval |

**Want to watch Copilot work, or log in to a site (for example with MFA)?** Run **Edge Browser: Show / hide the Edge window**. A visible window can take the keyboard focus when it opens or switches tabs, which is why it is hidden by default. Hide it again when you are done. Your logins are kept.

## Turn it off

Click **Edge: ON** again. It changes back to **Edge: OFF**, your VS Code settings are put back exactly as they were, and Copilot uses the VS Code integrated browser again. Start a new chat to pick up the change.

**Is the integrated browser removed while Edge is on?** No. Copilot just stops using it, and `localhost` links open in Edge. You can still open the integrated browser yourself (**Browser: Open Integrated Browser**).

## Update

Install the new `.vsix` the same way as the first time (the terminal commands above work too), then reload the window if VS Code asks. Your choices (on or off, and the profile) are kept.

## Uninstall

### The easy way: one command

1. Press **Ctrl+Shift+P** and run **Edge Browser: Remove everything and uninstall…**
2. Click **Remove everything**.

<img src="docs/images/uninstall-confirm.png" width="456" alt="The confirmation dialog of the Remove everything command">

That turns Edge off (your VS Code settings are put back), closes the Edge it started, deletes the dedicated profile and the logins saved in it, and uninstalls the extension. **Your own Edge profiles are never touched.** Reload the window if VS Code asks you to.

### By hand

1. Click **Edge: ON** to turn it **OFF**. Do this first, it restores your settings.
2. Open the Extensions view, find **Edge Browser for Copilot**, click the gear icon and choose **Uninstall**. Then reload the window.

   <img src="docs/images/uninstall-manual.png" width="600" alt="The gear menu of the extension with Uninstall highlighted">

3. Optional: delete the folders where it keeps its data (the dedicated Edge profile and a small cache). Close Edge's background window first, or restart your computer.

   | Where VS Code runs | Delete |
   |---|---|
   | Windows | `%LOCALAPPDATA%\edge-mcp` |
   | WSL | `%LOCALAPPDATA%\edge-mcp` on Windows (in WSL: `/mnt/c/Users/<you>/AppData/Local/edge-mcp`) and `~/.local/state/edge-mcp` |
   | macOS | `~/Library/Application Support/edge-mcp` and `~/.local/state/edge-mcp` |
   | Linux | `~/.local/state/edge-mcp` |

4. Only if you used your own profile: remove the Playwright Extension from Edge (`edge://extensions`).

Already uninstalled it while it was ON? See [what to do](docs/troubleshooting.md#i-uninstalled-the-extension-while-edge-was-on).

## Troubleshooting

| Problem | What to try |
|---|---|
| Copilot still opens the VS Code browser | Check that the status bar says **Edge: ON**, then start a **new** chat. Run **MCP: List Servers** and check that **Microsoft Edge** is **Running**. |
| The **Microsoft Edge** server does not start | Check that Node.js 22 or newer is installed where VS Code runs (`node --version`), then reload the window. |
| Something hangs or fails | Run **Edge Browser: Show Edge connection status**. It says what is wrong and what to do. |
| Using your own profile, and it says the extension is missing | Install the Playwright Extension in that Edge profile, see [Choose a profile](#choose-which-edge-profile-copilot-uses). |

More help: [docs/troubleshooting.md](docs/troubleshooting.md).

## Privacy and safety

- Edge's debugging port listens on your own computer only (`127.0.0.1`). It is not reachable from the network.
- Copilot can do anything in the pages it controls, including sites you are logged in to. In the dedicated profile that is only what you log in to there. With your own profile you choose which tab to share, and you approve each session.
- Whatever Copilot reads from a page (text, screenshots, console output) becomes part of your chat, like the result of any other tool.
- The extension itself does not collect or send any data.
- If you use **Settings Sync**, the VS Code settings that the switch changes can sync to your other computers. Either install the extension there too, or add `workbench.browser.enableChatTools`, `workbench.browser.openLocalhostLinks`, `workbench.externalBrowser` and `chat.hookFilesLocations` to the `settingsSync.ignoredSettings` setting.

<details>
<summary>What exactly does the switch change?</summary>

When you turn it **ON**:

- It registers a **Microsoft Edge** server that Copilot uses to control Edge (this is an MCP server, the standard way Copilot talks to tools; it runs Playwright MCP).
- It sets three VS Code user settings and saves their previous values: `workbench.browser.enableChatTools` = `false`, `workbench.browser.openLocalhostLinks` = `false` and `workbench.externalBrowser` = `"edge"`.
- It adds a small guard script that blocks the one integrated-browser tool that stays registered (`openBrowserPage`). The script lives in `~/.copilot/hooks` and `~/.edge-mcp/hooks` (the second one is registered in `chat.hookFilesLocations`).

When you turn it **OFF**, the settings are restored, the guard script is removed and the server is unregistered. Nothing is written into your projects.

</details>

## Tested on

Windows 11 with WSL2, VS Code 1.146 and Edge 158. The code also supports Windows, macOS and Linux without WSL, but those have not been tested yet. Please [open an issue](https://github.com/mohatb/edge-mcp/issues) if something does not work for you.

## More documentation

- [Advanced guide](docs/advanced.md): modes, settings, all tools, command line, security model, building from source and tests.
- [Troubleshooting](docs/troubleshooting.md).

## License

[MIT](LICENSE). Browser automation is done by [Playwright MCP](https://github.com/microsoft/playwright-mcp) (Apache-2.0).
