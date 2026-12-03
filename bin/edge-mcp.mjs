#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseConfig, USAGE } from '../src/config.mjs';

const log = msg => process.stderr.write(`[edge-mcp] ${msg}\n`);

function playwrightCli() {
  const pkgPath = createRequire(import.meta.url).resolve('@playwright/mcp/package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  return path.join(path.dirname(pkgPath), pkg.bin['playwright-mcp']);
}

let cfg;
try {
  cfg = parseConfig(process.argv.slice(2));
} catch (e) {
  process.stderr.write(`${e.message}\n\n${USAGE}\n`);
  process.exit(2);
}

if (cfg.help) {
  console.log(USAGE);
} else if (cfg.command === 'setup') {
  const { setup } = await import('../src/setup.mjs');
  await setup(cfg);
} else if (cfg.command === 'uninstall') {
  const { uninstall } = await import('../src/setup.mjs');
  await uninstall(cfg);
} else if (cfg.command === 'profiles') {
  const { profiles } = await import('../src/doctor.mjs');
  process.exitCode = profiles(cfg);
} else if (cfg.command === 'doctor') {
  const { doctor } = await import('../src/doctor.mjs');
  process.exitCode = await doctor(cfg, playwrightCli());
} else if (cfg.command && cfg.command !== 'serve') {
  process.stderr.write(`Unknown command "${cfg.command}"\n\n${USAGE}\n`);
  process.exit(2);
} else {
  const { EdgeSession } = await import('../src/session.mjs');
  const { McpProxy } = await import('../src/proxy.mjs');
  const { INSTRUCTIONS, OWN_TOOLS, makeOwnToolHandler, makeRecovery, makeWatchdog, instructionsFor, patchPlaywrightTools } = await import('../src/tools.mjs');

  const session = new EdgeSession(cfg, log);
  let proxy;
  const { watchdog, onCallOk } = makeWatchdog(session);
  proxy = new McpProxy({
    childCommand: process.execPath,
    childArgs: () => [playwrightCli(), ...session.playwrightArgs()],
    ownTools: OWN_TOOLS,
    patchTools: patchPlaywrightTools,
    callOwnTool: makeOwnToolHandler(session),
    beforeCall: (_name, p) => session.ensureReady(p),
    recover: makeRecovery(session, () => proxy),
    watchdog,
    onCallOk,
    instructions: instructionsFor(cfg),
    log,
  });
  process.on('exit', () => session.close());
  log(`mode=${cfg.mode} platform=${session.platform} edge=${session.edgePath ?? 'not found'}`);
  proxy.start();
}
