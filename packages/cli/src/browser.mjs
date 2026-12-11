// Cross-platform system browser launcher with strict URL validation and Windows PowerShell safety.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { resolvePowerShellBinary } from '../../core/src/index.mjs';

export function validateBrowserUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || /[\x00-\x1f\x7f\s"`'<>|^&]/.test(s)) {
    throw new Error('Refusing to open unsafe or malformed URL in system browser.');
  }
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error('Refusing to open invalid URL in system browser.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Refusing to open non-HTTP(S) URL scheme in browser: ${parsed.protocol}`);
  }
  return parsed.toString();
}

export function openUrlInSystemBrowser(
  targetUrl,
  {
    platform = process.platform,
    env = process.env,
    spawnFn = spawn,
    resolvePowerShell = resolvePowerShellBinary,
  } = {},
) {
  const safeUrl = validateBrowserUrl(targetUrl);
  try {
    if (platform === 'darwin') {
      const child = spawnFn('/usr/bin/open', [safeUrl], { detached: true, stdio: 'ignore' });
      child?.on?.('error', () => {});
      child?.unref?.();
      return true;
    }
    if (platform === 'win32') {
      const ps = resolvePowerShell({ env, platform });
      if (ps) {
        // Pass the URL via environment variable rather than trailing `-Command` args:
        // PowerShell concatenates `-Command` tokens into one script string, so `param($u) ... $u`
        // leaves `$u` empty and fails silently. Reading `$env:AGY_FAMILY_OPEN_URL` avoids both
        // argument splitting and shell metacharacter injection.
        const child = spawnFn(
          ps,
          [
            '-NoProfile',
            '-NonInteractive',
            '-WindowStyle',
            'Hidden',
            '-Command',
            'Start-Process -FilePath $env:AGY_FAMILY_OPEN_URL',
          ],
          {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            env: { ...env, AGY_FAMILY_OPEN_URL: safeUrl },
          },
        );
        child?.on?.('error', () => {});
        child?.unref?.();
        return true;
      }
      const sysRoot = env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows';
      const child = spawnFn(
        join(sysRoot, 'System32', 'rundll32.exe'),
        ['url.dll,FileProtocolHandler', safeUrl],
        {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        },
      );
      child?.on?.('error', () => {});
      child?.unref?.();
      return true;
    }
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) {
      return false;
    }
    const child = spawnFn('xdg-open', [safeUrl], { detached: true, stdio: 'ignore' });
    child?.on?.('error', () => {});
    child?.unref?.();
    return true;
  } catch {
    return false;
  }
}
