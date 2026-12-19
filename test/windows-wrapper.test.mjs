import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  agyCliSettingsPath,
  buildWindowsNodeArgsTail,
  buildWindowsNodeModuleArgsTail,
  buildWindowsWrapperScript,
  formatWindowsWrapperCommand,
  installStatusLineTap,
  isManagedStatusLineCommand,
  uninstallStatusLineTap,
  windowsWrapperPath,
  writeWindowsNodeWrapper,
} from '../packages/core/src/index.mjs';
import {
  agyHooksPath,
  configureMasterStopHook,
  FAMILY_HOOK_NAME,
  installAntigravityIntegration,
  uninstallAntigravityIntegration,
} from '../packages/cli/src/hook.mjs';

const CLI_BIN = fileURLToPath(new URL('../packages/cli/bin/agy-family.mjs', import.meta.url));

// Exact Go syscall.EscapeArg behavior used by `exec.Command("cmd", "/c", command)` on Windows.
function goEscapeWindowsArg(s) {
  if (!/[ \t"]/.test(s)) return s;
  const escaped = s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1');
  return `"${escaped}"`;
}

function runSimulatedGoCmdC(cmdStr, { input = '', env = process.env } = {}) {
  const goArg = goEscapeWindowsArg(cmdStr);
  return spawnSync(process.env.ComSpec || 'cmd.exe', ['/c', goArg], {
    input,
    env,
    encoding: 'utf8',
    windowsVerbatimArguments: true,
    windowsHide: true,
    timeout: 10_000,
  });
}

test('buildWindowsWrapperScript pins absolute Node path, encodes cliPath as ASCII base64, and rejects unsafe executables (#48)', () => {
  const exe = 'C:\\Users\\Alice\\AppData\\Local\\Author Software\\nvm\\installs\\v24.16.0\\node.exe';
  const argsTail = buildWindowsNodeArgsTail('C:\\Users\\张伟\\Author Software\\agy-family.mjs', 'statusline');
  const script = buildWindowsWrapperScript(exe, argsTail, { resolveShortPath: () => '' });

  assert.ok(script.startsWith('@echo off\r\nsetlocal DisableDelayedExpansion\r\n'));
  assert.ok(script.includes(`"${exe}" ${argsTail}\r\n`));
  assert.ok(script.endsWith('exit /b %ERRORLEVEL%\r\n'));
  assert.equal(/[^\x20-\x7E\r\n]/.test(script), false, 'ASCII exe + base64 cliPath must produce pure ASCII .cmd script');

  // Non-ASCII node.exe prefers 8.3 short path when available, otherwise enables UTF-8 codepage
  const cnExe = 'C:\\Users\\张伟\\nvm\\node.exe';
  const shortScript = buildWindowsWrapperScript(cnExe, argsTail, {
    resolveShortPath: () => 'C:\\Users\\7A2F~1\\nvm\\node.exe',
  });
  assert.ok(shortScript.includes('"C:\\Users\\7A2F~1\\nvm\\node.exe"'));
  assert.equal(shortScript.includes('chcp 65001'), false);

  const utf8FallbackScript = buildWindowsWrapperScript(cnExe, argsTail, {
    resolveShortPath: () => '',
  });
  assert.ok(utf8FallbackScript.includes('chcp 65001 >nul\r\n'));

  // Reject cmd metacharacters and invalid event names
  for (const badExe of ['', 'C:\\bad"node.exe', 'C:\\bad&calc\\node.exe', 'C:\\bad%PATH%\\node.exe', 'C:\\a\r\nb\\node.exe']) {
    assert.throws(() => buildWindowsWrapperScript(badExe, argsTail), /Invalid Node\.js executable/);
  }
  assert.throws(() => buildWindowsNodeArgsTail('C:\\a.mjs', 'evil'), /Unsupported hook event/);
});

test('formatWindowsWrapperCommand avoids double quotes across plain paths, 8.3 short paths, and space fallbacks (#48)', () => {
  const plain = 'C:\\Users\\Alice\\.config\\agy-family\\agy-family-statusline.cmd';
  assert.equal(formatWindowsWrapperCommand(plain, { resolveShortPath: () => '' }), plain);

  const spaced = 'C:\\Users\\John Doe\\.config\\agy-family\\agy-family-statusline.cmd';
  const viaShort = formatWindowsWrapperCommand(spaced, {
    resolveShortPath: (dir) => {
      assert.equal(dir, 'C:\\Users\\John Doe\\.config\\agy-family');
      return 'C:\\Users\\JOHNDO~1\\.config\\agy-family';
    },
  });
  assert.equal(viaShort, 'C:\\Users\\JOHNDO~1\\.config\\agy-family\\agy-family-statusline.cmd');
  assert.equal(viaShort.includes('"'), false);
  assert.equal(isManagedStatusLineCommand(viaShort), true);

  const viaCdFallback = formatWindowsWrapperCommand(spaced, { resolveShortPath: () => '' });
  assert.equal(viaCdFallback, 'cd /d C:\\Users\\John Doe\\.config\\agy-family && agy-family-statusline.cmd');
  assert.equal(viaCdFallback.includes('"'), false);
  assert.equal(isManagedStatusLineCommand(viaCdFallback), true);

  assert.throws(
    () => formatWindowsWrapperCommand('C:\\Users\\Bad&Dir\\agy-family-statusline.cmd', { resolveShortPath: () => '' }),
    /Invalid Windows wrapper directory/,
  );
});

test('Windows install/uninstall for statusLine, hooks, and master stop hook write quote-free .cmd wrappers and clean them up (#48)', (t) => {
  const fakeHome = mkdtempSync(join(tmpdir(), 'agf-win-wrap-'));
  t.after(() => rmSync(fakeHome, { recursive: true, force: true }));

  const spaceNode = 'C:\\Users\\Alice\\AppData\\Local\\Author Software\\nvm\\installs\\v24.16.0\\node.exe';
  const spaceCli = 'C:\\Users\\Alice\\AppData\\Local\\Author Software\\nvm\\installs\\v24.16.0\\node_modules\\agy-family\\packages\\cli\\bin\\agy-family.mjs';

  // 1. statusLine tap
  const tap = installStatusLineTap({
    home: fakeHome,
    executable: spaceNode,
    cliPath: spaceCli,
    platform: 'win32',
    resolveShortPath: () => '',
  });
  const slWrapper = windowsWrapperPath(fakeHome, 'statusline');
  assert.equal(existsSync(slWrapper), true);
  assert.equal(tap.tapCommand.includes('"'), false);
  assert.equal(isManagedStatusLineCommand(tap.tapCommand), true);
  assert.ok(readFileSync(slWrapper, 'utf8').includes(`"${spaceNode}"`));
  const settings = JSON.parse(readFileSync(agyCliSettingsPath(fakeHome), 'utf8'));
  assert.equal(settings.statusLine.command, tap.tapCommand);

  uninstallStatusLineTap({ home: fakeHome });
  assert.equal(existsSync(slWrapper), false, 'uninstallStatusLineTap must delete statusline .cmd wrapper');

  // 2. master-only Stop hook
  assert.equal(
    configureMasterStopHook({
      home: fakeHome,
      executable: spaceNode,
      cliPath: spaceCli,
      platform: 'win32',
      resolveShortPath: () => '',
    }),
    true,
  );
  const stopWrapper = windowsWrapperPath(fakeHome, 'stop');
  assert.equal(existsSync(stopWrapper), true);
  const masterHooks = JSON.parse(readFileSync(agyHooksPath(fakeHome), 'utf8'));
  assert.equal(masterHooks[FAMILY_HOOK_NAME].Stop[0].command.includes('"'), false);
  assert.ok(masterHooks[FAMILY_HOOK_NAME].Stop[0].command.includes('hook-run'));

  assert.equal(configureMasterStopHook({ home: fakeHome, remove: true }), true);
  assert.equal(existsSync(stopWrapper), false, 'removing master Stop hook must delete stop .cmd wrapper');

  // 3. full PreInvocation + Stop hooks
  installAntigravityIntegration({
    home: fakeHome,
    executable: spaceNode,
    cliPath: spaceCli,
    platform: 'win32',
    resolveShortPath: () => '',
  });
  const preWrapper = windowsWrapperPath(fakeHome, 'pre-invocation');
  assert.equal(existsSync(preWrapper), true);
  assert.equal(existsSync(stopWrapper), true);
  const hooks = JSON.parse(readFileSync(agyHooksPath(fakeHome), 'utf8'));
  assert.equal(hooks[FAMILY_HOOK_NAME].PreInvocation[0].command.includes('"'), false);
  assert.equal(hooks[FAMILY_HOOK_NAME].Stop[0].command.includes('"'), false);
  assert.ok(readFileSync(preWrapper, 'utf8').includes(`"${spaceNode}"`));
  assert.ok(readFileSync(stopWrapper, 'utf8').includes(`"${spaceNode}"`));

  uninstallAntigravityIntegration({ home: fakeHome });
  assert.equal(existsSync(preWrapper), false, 'uninstallAntigravityIntegration must delete pre-invocation .cmd wrapper');
  assert.equal(existsSync(stopWrapper), false, 'uninstallAntigravityIntegration must delete stop .cmd wrapper');
});

test('writeWindowsNodeWrapper refuses to overwrite a symlink target (#48)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'agf-win-sym-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const realFile = join(dir, 'real.txt');
  const linkPath = join(dir, 'agy-family-statusline.cmd');
  writeFileSync(realFile, 'keep', 'utf8');
  try {
    symlinkSync(realFile, linkPath);
  } catch (err) {
    // Windows without Developer Mode / admin privileges may reject file symlinks with EPERM.
    if (err?.code === 'EPERM' || err?.code === 'EACCES') {
      t.skip('symlink creation not permitted in this environment');
      return;
    }
    throw err;
  }
  assert.throws(
    () =>
      writeWindowsNodeWrapper({
        wrapperPath: linkPath,
        executable: 'C:\\nodejs\\node.exe',
        argsTail: buildWindowsNodeArgsTail('C:\\a.mjs', 'statusline'),
      }),
    /symlink/i,
  );
  assert.equal(readFileSync(realFile, 'utf8'), 'keep');
});

test('Windows end-to-end: .cmd wrappers execute statusLine, hooks, and probe cap.mjs cleanly under Go cmd /c escaping (#48)', { skip: process.platform !== 'win32' }, (t) => {
  const baseTmp = mkdtempSync(join(tmpdir(), 'agf win e2e '));
  const spacedHome = join(baseTmp, 'user 空格 测试');
  mkdirSync(spacedHome, { recursive: true });
  t.after(() => rmSync(baseTmp, { recursive: true, force: true }));

  const env = { ...process.env, USERPROFILE: spacedHome, HOME: spacedHome };

  // 1. statusLine wrapper (both default 8.3 resolution and cd /d fallback)
  const slPayload = JSON.stringify({
    cwd: spacedHome,
    email: 'win-test@example.com',
    plan_tier: 'Pro',
    quota: { 'gemini-weekly': { remaining_fraction: 0.85, reset_in_seconds: 3600 } },
  });
  for (const mode of ['default', 'cd-fallback']) {
    const tap = installStatusLineTap({
      home: spacedHome,
      executable: process.execPath,
      cliPath: CLI_BIN,
      platform: 'win32',
      ...(mode === 'cd-fallback' ? { resolveShortPath: () => '' } : {}),
    });
    assert.equal(tap.tapCommand.includes('"'), false, `statusLine command (${mode}) must contain no quotes`);
    const res = runSimulatedGoCmdC(tap.tapCommand, { input: slPayload, env });
    assert.equal(res.status, 0, `statusLine (${mode}) failed: ${res.stderr}`);
    assert.equal(res.stdout.trim(), 'Pro · Wk 85%');
  }

  // 2. PreInvocation and Stop hook wrappers
  installAntigravityIntegration({
    home: spacedHome,
    executable: process.execPath,
    cliPath: CLI_BIN,
    platform: 'win32',
  });
  const hooks = JSON.parse(readFileSync(agyHooksPath(spacedHome), 'utf8'));
  const preRes = runSimulatedGoCmdC(hooks[FAMILY_HOOK_NAME].PreInvocation[0].command, {
    input: JSON.stringify({ lastUserInput: '/family help', hookEventName: 'PreInvocation' }),
    env,
  });
  assert.equal(preRes.status, 0, `PreInvocation failed: ${preRes.stderr}`);
  const preOut = JSON.parse(preRes.stdout);
  assert.equal(preOut.terminationBehavior, 'terminate');
  assert.match(preOut.injectSteps[0].errorMessage.userMessage, /\/family/);

  const stopRes = runSimulatedGoCmdC(hooks[FAMILY_HOOK_NAME].Stop[0].command, {
    input: JSON.stringify({ hookEventName: 'Stop', fullyIdle: true }),
    env,
  });
  assert.equal(stopRes.status, 0, `Stop failed: ${stopRes.stderr}`);
  assert.deepEqual(JSON.parse(stopRes.stdout), {});

  // 3. ConPTY probe capture wrapper inside a space + non-ASCII directory
  const outFile = join(spacedHome, 'probe-out.json');
  const capScript = join(spacedHome, 'cap.mjs');
  writeFileSync(
    capScript,
    `import fs from 'node:fs';\n` +
      `const chunks = [];\n` +
      `for await (const c of process.stdin) chunks.push(c);\n` +
      `const j = JSON.parse(Buffer.concat(chunks).toString('utf8'));\n` +
      `fs.writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({ ok: true, plan: j.plan_tier }), 'utf8');\n`,
    'utf8',
  );
  const probeCmd = writeWindowsNodeWrapper({
    wrapperPath: join(spacedHome, 'agy-family-probe-statusline.cmd'),
    executable: process.execPath,
    argsTail: buildWindowsNodeModuleArgsTail(capScript),
  });
  assert.equal(probeCmd.includes('"'), false);
  const probeRes = runSimulatedGoCmdC(probeCmd, { input: slPayload, env });
  assert.equal(probeRes.status, 0, `probe wrapper failed: ${probeRes.stderr}`);
  assert.deepEqual(JSON.parse(readFileSync(outFile, 'utf8')), { ok: true, plan: 'Pro' });
});
