'use strict';
const path = require('node:path');
const vscode = require('vscode');
const { EdgeToggle } = require('./core.cjs');

function activate(context) {
  const output = vscode.window.createOutputChannel('Edge Browser');
  const log = msg => output.appendLine(msg);
  const toggle = new EdgeToggle({ vscode, context, root: path.resolve(__dirname, '..'), log });
  context.subscriptions.push(output);

  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  bar.command = 'edgeBrowser.toggle';
  const render = () => {
    const on = toggle.enabled;
    bar.text = on ? '$(globe) Edge: ON' : '$(globe) Edge: OFF';
    bar.tooltip = on
      ? 'Copilot uses Microsoft Edge (Playwright MCP). Click to switch back to the VS Code integrated browser.'
      : 'Copilot uses the VS Code integrated browser. Click to use Microsoft Edge instead.';
    bar.backgroundColor = on ? new vscode.ThemeColor('statusBarItem.prominentBackground') : undefined;
    bar.show();
  };
  render();
  context.subscriptions.push(bar, toggle.onDidChange(render));

  context.subscriptions.push(
    vscode.lm.registerMcpServerDefinitionProvider('edgeBrowser.server', {
      onDidChangeMcpServerDefinitions: toggle.onDidChange,
      provideMcpServerDefinitions: () => toggle.mcpDefinitions(),
      resolveMcpServerDefinition: def => def,
    }),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('edgeBrowser') && toggle.enabled) toggle.emitter.fire();
    }),
  );

  const report = async (what, warnings) => {
    if (warnings.length) {
      const pick = await vscode.window.showWarningMessage(`${what}, with issues:\n${warnings.join('\n')}`, 'Open Settings');
      if (pick) vscode.commands.executeCommand('workbench.action.openSettings', 'workbench.browser');
    } else {
      vscode.window.showInformationMessage(what);
    }
  };
  const turnOn = async () => report('Edge Browser is ON: Copilot will use Microsoft Edge (start the "Microsoft Edge" server from MCP: List Servers if prompted).', await toggle.enable());
  const turnOff = async () => report('Edge Browser is OFF: Copilot uses the VS Code integrated browser again.', await toggle.disable());

  context.subscriptions.push(
    vscode.commands.registerCommand('edgeBrowser.toggle', () => (toggle.enabled ? turnOff() : turnOn())),
    vscode.commands.registerCommand('edgeBrowser.enable', turnOn),
    vscode.commands.registerCommand('edgeBrowser.disable', turnOff),
    vscode.commands.registerCommand('edgeBrowser.openEdge', async () => {
      const url = await vscode.window.showInputBox({ prompt: 'URL to open in Microsoft Edge (leave empty to just start Edge)', value: 'http://localhost:3000' });
      if (url === undefined) return;
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Starting Microsoft Edge…' }, async () => {
        try {
          await toggle.openEdge(url || undefined);
        } catch (e) {
          vscode.window.showErrorMessage(`Edge Browser: ${e.message}`);
        }
      });
    }),
    vscode.commands.registerCommand('edgeBrowser.showStatus', async () => {
      try {
        const s = await toggle.status();
        log(JSON.stringify(s, null, 2));
        output.show(true);
      } catch (e) {
        vscode.window.showErrorMessage(`Edge Browser: ${e.message}`);
      }
    }),
  );

  toggle.refresh();
  if (!context.globalState.get('edgeBrowser.prompted') && !toggle.enabled) {
    context.globalState.update('edgeBrowser.prompted', true);
    vscode.window.showInformationMessage('Edge Browser for Copilot is installed. Use Microsoft Edge instead of the integrated browser?', 'Turn on', 'Not now').then(pick => {
      if (pick === 'Turn on') turnOn();
    });
  }
}

function deactivate() {}

module.exports = { activate, deactivate };
