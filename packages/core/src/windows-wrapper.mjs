// Windows `.cmd` wrapper generator for Antigravity CLI `statusLine`, hooks, and ConPTY quota probe.
// On Windows, Antigravity (`agy`, written in Go) executes configured shell commands via
// `exec.Command("cmd", "/c", command)` without `SysProcAttr.CmdLine`. Go's `syscall.EscapeArg`
// escapes every `"` into `\"`, which `cmd.exe` does NOT unescape — breaking quoted paths with
// spaces (e.g. `Author Software\nvm`, `Program Files`) and turning `-e "..."` into a JS string
// literal no-op. Writing a per-event `.cmd` wrapper and placing a quote-free invocation in JSON
// keeps absolute Node pinning intact while remaining compatible with both escaped and raw `cmd /c`.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renameFileAtomic } from './quiet-sqlite-warning.mjs';

const AGY_CONFIG_SEGMENT = join('.config', 'agy-family');
const UNSAFE_WIN_EXE_RE = /["\r\n&|<>^%]/;
const UNSAFE_UNQUOTED_CMD_PATH_RE = /[\s"&|<>^%\r\n;,=]/;
const UNSAFE_CD_DIR_RE = /["&|<>^%\r\n]/;
const NON_ASCII_RE = /[^\x20-\x7E]/;

export const WINDOWS_HOOK_WRAPPER_NAMES = Object.freeze({
  'pre-invocation': 'agy-family-hook-run-pre-invocation.cmd',
  stop: 'agy-family-hook-run-stop.cmd',
  statusline: 'agy-family-statusline.cmd',
});

export function windowsWrapperPath(home, eventArg) {
  const name = WINDOWS_HOOK_WRAPPER_NAMES[eventArg];
  if (!name) {
    throw new Error(`Unsupported hook event: ${eventArg}`);
  }
  return join(home, '.config', 'agy-family', name);
}

function splitPathForCommand(targetPath) {
  if (String(targetPath).includes('\\')) {
    return {
      dir: win32.dirname(targetPath),
      file: win32.basename(targetPath),
      joinFn: win32.join,
    };
  }
  return {
    dir: dirname(targetPath),
    file: basename(targetPath),
    joinFn: join,
  };
}

export function resolveWindowsShortPath(targetPath) {
  if (process.platform !== 'win32') return '';
  const target = String(targetPath || '').trim();
  if (!target || !existsSync(target)) return '';
  const cmdExe = process.env.ComSpec || 'cmd.exe';
  try {
    // Pass the target path via an environment variable so cmd.exe never parses metacharacters in it.
    const res = spawnSync(cmdExe, ['/d', '/c', 'for %I in ("%AGF_SHORT_PATH_TARGET%") do @echo %~sI'], {
      env: { ...process.env, AGF_SHORT_PATH_TARGET: target },
      encoding: 'utf8',
      windowsVerbatimArguments: true,
      windowsHide: true,
      timeout: 3000,
    });
    if (res.status !== 0) return '';
    const line = String(res.stdout || '').trim().split(/\r?\n/)[0]?.trim() || '';
    if (!line || !existsSync(line)) return '';
    return line;
  } catch {
    return '';
  }
}

export function buildWindowsNodeArgsTail(cliPath, eventArg) {
  if (!Object.prototype.hasOwnProperty.call(WINDOWS_HOOK_WRAPPER_NAMES, eventArg)) {
    throw new Error(`Unsupported hook event: ${eventArg}`);
  }
  const encoded = Buffer.from(pathToFileURL(cliPath).href).toString('base64');
  return `-e "process.argv=['node','agy-family','hook-run','${eventArg}'];import(Buffer.from('${encoded}','base64').toString())"`;
}

export function buildWindowsNodeModuleArgsTail(scriptPath) {
  const encoded = Buffer.from(pathToFileURL(scriptPath).href).toString('base64');
  return `-e "import(Buffer.from('${encoded}','base64').toString())"`;
}

export function buildWindowsWrapperScript(
  executable,
  argsTail,
  { resolveShortPath = resolveWindowsShortPath } = {},
) {
  const exe = String(executable || '').trim();
  if (!exe || UNSAFE_WIN_EXE_RE.test(exe)) {
    throw new Error('Invalid Node.js executable path for Windows command.');
  }
  const tail = String(argsTail || '').trim();
  if (!tail || /[\r\n]/.test(tail)) {
    throw new Error('Invalid Node.js arguments for Windows wrapper.');
  }

  let effectiveExe = exe;
  if (NON_ASCII_RE.test(effectiveExe) && typeof resolveShortPath === 'function') {
    const shortExe = String(resolveShortPath(effectiveExe) || '').trim();
    if (shortExe && !UNSAFE_WIN_EXE_RE.test(shortExe) && !NON_ASCII_RE.test(shortExe)) {
      effectiveExe = shortExe;
    }
  }

  const lines = ['@echo off'];
  if (NON_ASCII_RE.test(effectiveExe)) {
    lines.push('chcp 65001 >nul');
  }
  lines.push('setlocal DisableDelayedExpansion');
  lines.push(`"${effectiveExe}" ${tail}`);
  lines.push('exit /b %ERRORLEVEL%');
  return `${lines.join('\r\n')}\r\n`;
}

export function formatWindowsWrapperCommand(
  wrapperPath,
  { resolveShortPath = resolveWindowsShortPath } = {},
) {
  const target = String(wrapperPath || '').trim();
  if (!target) {
    throw new Error('Windows wrapper path is required.');
  }
  if (!UNSAFE_UNQUOTED_CMD_PATH_RE.test(target)) {
    return target;
  }

  const { dir, file, joinFn } = splitPathForCommand(target);
  if (!file || UNSAFE_UNQUOTED_CMD_PATH_RE.test(file)) {
    throw new Error('Invalid Windows wrapper filename.');
  }

  if (typeof resolveShortPath === 'function') {
    const shortDir = String(resolveShortPath(dir) || '').trim();
    if (shortDir) {
      const candidate = joinFn(shortDir, file);
      if (!UNSAFE_UNQUOTED_CMD_PATH_RE.test(candidate)) {
        return candidate;
      }
    }
  }

  // Last-resort quote-free fallback when 8.3 short names are disabled on a space-containing volume:
  // `cd /d` accepts unquoted paths with spaces in cmd.exe without triggering Go's `\"` escaping.
  if (dir && !UNSAFE_CD_DIR_RE.test(dir) && !/[ \t]$/.test(dir)) {
    return `cd /d ${dir} && ${file}`;
  }

  throw new Error('Invalid Windows wrapper directory path for command.');
}

export function writeWindowsNodeWrapper({
  wrapperPath,
  executable,
  argsTail,
  resolveShortPath = resolveWindowsShortPath,
} = {}) {
  const target = String(wrapperPath || '').trim();
  if (!target) {
    throw new Error('Windows wrapper path is required.');
  }
  if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Unsafe Windows wrapper path (symlink): ${target}`);
  }

  const script = buildWindowsWrapperScript(executable, argsTail, { resolveShortPath });
  const dir = dirname(target);
  const isPrivateConfigDir = dir.includes(AGY_CONFIG_SEGMENT);
  mkdirSync(dir, { recursive: true, ...(isPrivateConfigDir ? { mode: 0o700 } : {}) });
  if (isPrivateConfigDir) {
    try {
      chmodSync(dir, 0o700);
    } catch {}
  }

  const tmpPath = `${target}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmpPath, script, { encoding: 'utf8', mode: 0o700 });
  try {
    chmodSync(tmpPath, 0o700);
  } catch {}
  try {
    renameFileAtomic(tmpPath, target);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {}
    throw err;
  }
  try {
    chmodSync(target, 0o700);
  } catch {}

  return formatWindowsWrapperCommand(target, { resolveShortPath });
}

export function removeWindowsWrapper(wrapperPath) {
  if (!wrapperPath) return false;
  try {
    if (!existsSync(wrapperPath) && !lstatSync(wrapperPath, { throwIfNoEntry: false })) {
      return false;
    }
    rmSync(wrapperPath, { force: true });
    return true;
  } catch {
    return false;
  }
}
