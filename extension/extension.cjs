'use strict';
const path = require('node:path');
const vscode = require('vscode');
const { EdgeToggle } = require('./core.cjs');

function activate(context) {
  const output = vscode.window.createOutputChannel('Edge Browser');
  const log = msg => output.appendLine(msg);
  const toggle = new EdgeToggle({ vscode, context, root: path.resolve(__dirname, '..'), log });
  context.subscriptions.push(output);

  // Priorities: the profile item (99) sits right next to the on/off switch (100).
  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  bar.command = 'edgeBrowser.toggle';
  const profileBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
  profileBar.command = 'edgeBrowser.selectProfile';
  let renderSeq = 0;
  const render = async () => {
    const seq = ++renderSeq;
    const on = toggle.enabled;
    bar.text = on ? '$(globe) Edge: ON' : '$(globe) Edge: OFF';
    bar.backgroundColor = on ? new vscode.ThemeColor('statusBarItem.prominentBackground') : undefined;
    bar.show();
    let label;
    try {
      label = await toggle.profileLabel();
    } catch (e) {
      label = { kind: 'dedicated', text: 'profile?', tooltip: e.message };
    }
    if (seq !== renderSeq) return; // a newer render superseded this one
    bar.tooltip = on
      ? `Copilot uses Microsoft Edge. ${label.tooltip} Click to switch back to the VS Code integrated browser.`
      : 'Copilot uses the VS Code integrated browser. Click to use Microsoft Edge instead.';
    profileBar.text = `${label.kind === 'real' && label.installed === false ? '$(warning)' : '$(account)'} ${label.text}`;
    profileBar.tooltip = `${label.tooltip} Click to choose another profile.`;
    profileBar.show();
  };
  render();
  context.subscriptions.push(bar, profileBar, toggle.onDidChange(render));

  context.subscriptions.push(
    vscode.lm.registerMcpServerDefinitionProvider('edgeBrowser.server', {
      onDidChangeMcpServerDefinitions: toggle.onDidChange,
      provideMcpServerDefinitions: () => toggle.mcpDefinitions(),
      resolveMcpServerDefinition: def => def,
    }),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (!e.affectsConfiguration('edgeBrowser')) return;
      if (toggle.enabled) toggle.emitter.fire();
      else render();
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
    vscode.commands.registerCommand('edgeBrowser.selectProfile', async () => {
      const { error, profiles = [] } = await toggle.listProfiles();
      if (error) return vscode.window.showErrorMessage(`Edge Browser: ${error}`);
      const current = toggle.selection().profile;
      const items = [
        {
          label: '$(globe) Dedicated Edge profile (recommended)',
          description: current === undefined ? 'current' : '',
          detail: 'Its own profile, no setup. Runs in the background and never takes your keyboard.',
          pick: { kind: 'dedicated' },
        },
        ...profiles.map(p => ({
          label: `$(account) ${p.name}`,
          description: `${p.dir}${p.user ? ` · ${p.user}` : ''}${current === p.dir ? ' · current' : ''}`,
          detail: `Your tabs and logins. ${p.extensionInstalled ? 'Approve each session in Edge.' : 'Playwright Extension missing: install it first.'}`,
          pick: { kind: 'real', dir: p.dir, name: p.name, installed: p.extensionInstalled },
        })),
      ];
      const chosen = await vscode.window.showQuickPick(items, { title: 'Edge Browser: choose the profile Copilot uses', matchOnDescription: true, matchOnDetail: true });
      if (!chosen) return;
      const { pick } = chosen;
      if (pick.kind === 'dedicated') {
        await toggle.useDedicatedProfile();
        vscode.window.showInformationMessage('Edge Browser: using the dedicated edge-mcp profile.');
      } else {
        await toggle.useRealProfile(pick.dir);
        if (pick.installed) {
          vscode.window.showInformationMessage(`Edge Browser: using your profile "${pick.name}". On the first browser call Edge opens a tab where you click "Allow & select" (that moves focus to Edge once).`);
        } else {
          const act = await vscode.window.showWarningMessage(`The Playwright Extension is not installed in "${pick.name}". Install it in that profile first, otherwise browser calls fail.`, 'Open install page in Edge');
          if (act) await toggle.openExtensionInstallPage(pick.dir);
        }
      }
      if (!toggle.enabled) {
        const act = await vscode.window.showInformationMessage('Edge Browser is OFF. Turn it on so Copilot uses this profile?', 'Turn on');
        if (act) await turnOn();
      }
    }),
    vscode.commands.registerCommand('edgeBrowser.toggleWindow', async () => {
      const cfg = vscode.workspace.getConfiguration('edgeBrowser');
      const show = !cfg.get('showWindow', false);
      await toggle.setShowWindow(show);
      const msg = show
        ? 'Edge window will be shown. Note that Edge then takes keyboard focus when it starts and when Copilot switches tabs.'
        : 'Edge will run in the background (no window), so it never takes your keyboard or mouse.';
      const restart = await vscode.window.showInformationMessage(`${msg} It applies the next time Edge starts.`, 'Restart Edge now');
      if (restart) {
        try {
          await toggle.restartEdge();
        } catch (e) {
          vscode.window.showErrorMessage(`Edge Browser: ${e.message}`);
        }
      }
    }),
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
    vscode.commands.registerCommand('edgeBrowser.uninstall', async () => {
      const confirm = 'Remove everything';
      const pick = await vscode.window.showWarningMessage(
        'Remove Edge Browser for Copilot?',
        {
          modal: true,
          detail: 'This turns Edge off (your VS Code settings are put back), closes the Edge it started, deletes its dedicated profile and the logins saved in it, and then uninstalls this extension.\n\nYour own Edge profiles are never touched.',
        },
        confirm,
      );
      if (pick !== confirm) return;
      const problems = [];
      try {
        problems.push(...(await toggle.disable()));
      } catch (e) {
        problems.push(`Could not turn Edge off: ${e.message}`);
      }
      try {
        for (const r of await toggle.deleteData()) {
          log(`${r.status}: ${r.dir} (${r.what})${r.reason ? ` - ${r.reason}` : ''}`);
          if (r.status === 'failed') problems.push(`Could not delete ${r.dir}: ${r.reason}`);
        }
      } catch (e) {
        problems.push(`Could not delete the browser data: ${e.message}`);
      }
      if (problems.length) vscode.window.showWarningMessage(`Edge Browser cleanup finished with issues:\n${problems.join('\n')}`);
      try {
        await vscode.commands.executeCommand('workbench.extensions.uninstallExtension', context.extension?.id ?? 'edge-mcp.edge-mcp');
      } catch (e) {
        vscode.window.showInformationMessage('Cleanup is done. Now uninstall "Edge Browser for Copilot" in the Extensions view.');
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
