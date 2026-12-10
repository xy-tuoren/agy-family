// Billing cycle/period windows, settings loader, per-member USD caps, client lock policy evaluation,
// and shared AI Credits reconciliation.

import { clampSyncIntervalSeconds } from '../../../core/src/sync-interval-policy.mjs';
import { DEFAULT_SETTINGS } from '../schema.mjs';
import { computeBucketUsdServer, DAY_MS, HOUR_MS, roundPct, roundUsd } from './pricing-format.mjs';

export function computeCycleInfo({ now = Date.now(), timezoneOffsetMin = 480, cycleResetDay = 1 } = {}) {
  const offsetMs = (Number(timezoneOffsetMin) || 0) * 60 * 1000;
  const localNow = new Date(now + offsetMs);
  const y = localNow.getUTCFullYear();
  const m = localNow.getUTCMonth();
  const d = localNow.getUTCDate();
  const resetDay = Math.max(1, Math.min(28, Math.floor(Number(cycleResetDay) || 1)));

  let cy = y;
  let cm = m;
  if (d < resetDay) {
    cm -= 1;
    if (cm < 0) {
      cm = 11;
      cy -= 1;
    }
  }
  let ny = cy;
  let nm = cm + 1;
  if (nm > 11) {
    nm = 0;
    ny += 1;
  }

  const cycleStartMs = Date.UTC(cy, cm, resetDay, 0, 0, 0) - offsetMs;
  const nextResetMs = Date.UTC(ny, nm, resetDay, 0, 0, 0) - offsetMs;
  const daysTotal = Math.max(28, Math.round((nextResetMs - cycleStartMs) / DAY_MS));
  const daysElapsedExact = Math.max(0.05, (now - cycleStartMs) / DAY_MS);
  const daysRemainingExact = Math.max(0, (nextResetMs - now) / DAY_MS);
  const daysRemaining = Math.max(0, Math.ceil(daysRemainingExact));
  const nextResetLabel = `${nm + 1}/${resetDay}`;

  return {
    resetDay,
    cycleStartMs,
    nextResetMs,
    nextResetLabel,
    daysTotal,
    daysElapsed: Math.max(1, Math.floor(daysElapsedExact) + 1),
    daysElapsedExact: Math.round(daysElapsedExact * 100) / 100,
    daysRemaining,
    daysRemainingExact: Math.round(daysRemainingExact * 10) / 10,
  };
}

function parseIsoDateParts(raw) {
  const m = String(raw || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2020 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return { y, mo, d, key: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}

function formatLocalDateKey(utcMs, offsetMs) {
  const dt = new Date(utcMs + offsetMs);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function getPeriodWindow(
  period,
  { now = Date.now(), timezoneOffsetMin = 480, cycleResetDay = 1, from = '', to = '' } = {},
) {
  const offsetMs = (Number(timezoneOffsetMin) || 0) * 60 * 1000;
  const localNow = new Date(now + offsetMs);
  const y = localNow.getUTCFullYear();
  const m = localNow.getUTCMonth();
  const d = localNow.getUTCDate();

  const localDayStartUtc = Date.UTC(y, m, d, 0, 0, 0) - offsetMs;
  const dateKey = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  if (period === 'custom' || (from && parseIsoDateParts(from))) {
    const pFrom = parseIsoDateParts(from);
    const pTo = parseIsoDateParts(to) || pFrom;
    if (pFrom && pTo) {
      let startDayUtc = Date.UTC(pFrom.y, pFrom.mo - 1, pFrom.d, 0, 0, 0) - offsetMs;
      let endDayUtc = Date.UTC(pTo.y, pTo.mo - 1, pTo.d, 0, 0, 0) - offsetMs;
      if (startDayUtc > endDayUtc) {
        const tmp = startDayUtc;
        startDayUtc = endDayUtc;
        endDayUtc = tmp;
      }
      // Cap custom window at 366 days
      if (endDayUtc - startDayUtc > 365 * DAY_MS) {
        startDayUtc = endDayUtc - 365 * DAY_MS;
      }
      const endMs = endDayUtc + DAY_MS - 1;
      const fromDate = formatLocalDateKey(startDayUtc, offsetMs);
      const toDate = formatLocalDateKey(endDayUtc, offsetMs);
      const days = Math.max(1, Math.round((endDayUtc - startDayUtc) / DAY_MS) + 1);
      return {
        period: 'custom',
        startMs: startDayUtc,
        endMs,
        fromDate,
        toDate,
        days,
        dateKey,
        windowKey: `custom:${fromDate}..${toDate}`,
      };
    }
  }

  if (period === 'yesterday') {
    const startMs = localDayStartUtc - DAY_MS;
    const endMs = localDayStartUtc - 1;
    const yKey = formatLocalDateKey(startMs, offsetMs);
    return {
      period: 'yesterday',
      startMs,
      endMs,
      fromDate: yKey,
      toDate: yKey,
      days: 1,
      dateKey,
      windowKey: `yesterday:${yKey}`,
    };
  }

  if (period === '7d') {
    // ISO week key for alert deduplication (Monday-start local week)
    const dow = (localNow.getUTCDay() + 6) % 7;
    const weekStartDate = new Date(Date.UTC(y, m, d - dow, 0, 0, 0));
    const weekKey = `${weekStartDate.getUTCFullYear()}-${String(weekStartDate.getUTCMonth() + 1).padStart(2, '0')}-${String(weekStartDate.getUTCDate()).padStart(2, '0')}`;
    const startMs = localDayStartUtc - 6 * DAY_MS;
    return {
      period: '7d',
      startMs,
      endMs: now,
      fromDate: formatLocalDateKey(startMs, offsetMs),
      toDate: dateKey,
      days: 7,
      dateKey,
      weekKey,
      windowKey: `7d:${weekKey}`,
    };
  }

  if (period === '30d') {
    const startMs = localDayStartUtc - 29 * DAY_MS;
    return {
      period: '30d',
      startMs,
      endMs: now,
      fromDate: formatLocalDateKey(startMs, offsetMs),
      toDate: dateKey,
      days: 30,
      dateKey,
      windowKey: `30d:${dateKey}`,
    };
  }

  if (period === 'cycle') {
    const resetDay = Math.max(1, Math.min(28, Math.floor(Number(cycleResetDay) || 1)));
    let cy = y;
    let cm = m;
    if (d < resetDay) {
      cm -= 1;
      if (cm < 0) {
        cm = 11;
        cy -= 1;
      }
    }
    const startMs = Date.UTC(cy, cm, resetDay, 0, 0, 0) - offsetMs;
    const cycleKey = `${cy}-${String(cm + 1).padStart(2, '0')}-${String(resetDay).padStart(2, '0')}`;
    const days = Math.max(1, Math.floor((localDayStartUtc - startMs) / DAY_MS) + 1);
    return {
      period: 'cycle',
      startMs,
      endMs: now,
      fromDate: cycleKey,
      toDate: dateKey,
      days,
      dateKey,
      windowKey: `cycle:${cycleKey}`,
    };
  }

  return {
    period: 'today',
    startMs: localDayStartUtc,
    endMs: now,
    fromDate: dateKey,
    toDate: dateKey,
    days: 1,
    dateKey,
    windowKey: `today:${dateKey}`,
  };
}

export async function loadSettings(db, envDefaults = {}) {
  const rows = await db.all('SELECT key, value FROM settings');
  const merged = { ...DEFAULT_SETTINGS, ...envDefaults };
  for (const row of rows || []) {
    if (!row || !row.key) continue;
    try {
      merged[row.key] = JSON.parse(row.value);
    } catch {
      merged[row.key] = row.value;
    }
  }
  merged.syncIntervalSeconds = clampSyncIntervalSeconds(merged.syncIntervalSeconds);
  return merged;
}

export function resolveMemberCap(member, period, settings) {
  if (period === 'today') {
    return member.daily_cap_usd !== null && member.daily_cap_usd !== undefined
      ? Number(member.daily_cap_usd)
      : Number(settings.defaultDailyCapUsd || 0);
  }
  if (period === '7d') {
    return member.weekly_cap_usd !== null && member.weekly_cap_usd !== undefined
      ? Number(member.weekly_cap_usd)
      : Number(settings.defaultWeeklyCapUsd || 0);
  }
  return member.cycle_cap_usd !== null && member.cycle_cap_usd !== undefined
    ? Number(member.cycle_cap_usd)
    : Number(settings.defaultCycleCapUsd || 0);
}

export function normalizeOverQuotaAction(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'auto-lock' || s === 'manual-lock' || s === 'notify') return s;
  return 'notify';
}

export function normalizeMemberLockMode(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'locked' || s === 'unlocked' || s === 'auto') return s;
  return 'auto';
}

export function sanitizeLockReason(raw) {
  return String(raw ?? '')
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .slice(0, 160);
}

/**
 * Evaluate effective client lock state for a member.
 * - Manual `locked` always blocks the bound family account until unlocked or `lock_until` expires.
 * - Manual `unlocked` explicitly exempts the member from `auto-lock` until cleared or `lock_until` expires.
 * - Under global `overQuotaAction === 'auto-lock'`, non-manager members reaching confirmed `over` quota
 *   (never provisional) or explicit USD cap `over` are automatically locked until `resetAt`.
 */
export function evaluateMemberLockState({
  member = {},
  settings = {},
  quotaMode = 'relative',
  quotaStatus = 'ok',
  quotaProvisional = false,
  quotaPct = null,
  subscriptionUsage = null,
  capStatus = 'ok',
  capReason = '',
  resetAt = null,
  now = Date.now(),
} = {}) {
  const policy = normalizeOverQuotaAction(settings?.overQuotaAction);
  const rawMode = normalizeMemberLockMode(member?.lock_mode ?? member?.lockMode);
  const rawUntil = member?.lock_until ?? member?.lockUntil;
  const parsedUntil = rawUntil !== null && rawUntil !== undefined && rawUntil !== '' ? Number(rawUntil) : NaN;
  const lockUntil = Number.isFinite(parsedUntil) && parsedUntil > 0 ? Math.round(parsedUntil) : null;
  const lockExpired = Boolean(lockUntil && lockUntil <= now);
  const mode = lockExpired ? 'auto' : rawMode;
  const reason = sanitizeLockReason(member?.lock_reason ?? member?.lockReason ?? '');
  const rawLockedAt = member?.locked_at ?? member?.lockedAt;
  const parsedLockedAt = rawLockedAt !== null && rawLockedAt !== undefined && rawLockedAt !== '' ? Number(rawLockedAt) : NaN;
  const lockedAt = Number.isFinite(parsedLockedAt) && parsedLockedAt > 0 ? Math.round(parsedLockedAt) : null;

  if (mode === 'locked') {
    return {
      locked: true,
      source: 'manual',
      mode: 'locked',
      rawMode,
      reason,
      until: lockUntil,
      lockedAt,
      policy,
    };
  }

  if (mode === 'unlocked') {
    return {
      locked: false,
      source: 'exempt',
      mode: 'unlocked',
      rawMode,
      reason,
      until: lockUntil,
      lockedAt: null,
      policy,
    };
  }

  const isManager = member?.role === 'manager';
  if (policy === 'auto-lock' && !isManager) {
    const confirmedQuotaOver = quotaStatus === 'over' && !quotaProvisional;
    const hasExplicitMemberCap = Boolean(
      (Number(member?.daily_cap_usd) || 0) > 0 ||
        (Number(member?.weekly_cap_usd) || 0) > 0 ||
        (Number(member?.cycle_cap_usd) || 0) > 0,
    );
    // In subscription/pool quota modes, ignore legacy defaultDailyCapUsd ($10) unless the admin set an explicit per-member cap.
    const confirmedCapOver =
      capStatus === 'over' && (quotaMode === 'relative' || hasExplicitMemberCap);
    if (confirmedQuotaOver || confirmedCapOver) {
      // In dual-pool subscription mode, when only one pool (e.g. tiny Claude pool) is exceeded
      // while the other pool still has quota available, scope auto-lock to that pool so the member
      // can switch models (e.g. back to Gemini) instead of getting locked out completely.
      // Explicit 0% web-only members and explicit USD cap breaches remain full-locked.
      let lockedPools = null;
      let effectiveResetAt = resetAt;
      const isZeroQuota = quotaPct !== null && quotaPct !== undefined && Number(quotaPct) === 0;
      if (confirmedQuotaOver && !confirmedCapOver && !isZeroQuota && quotaMode === 'subscription' && subscriptionUsage) {
        const gPool = subscriptionUsage.gemini;
        const tpPool = subscriptionUsage.thirdParty;
        const gAvail = Boolean(gPool?.available);
        const cAvail = Boolean(tpPool?.available);
        const gOver = gAvail && gPool.status === 'over';
        const cOver = cAvail && tpPool.status === 'over';
        if (cOver && !gOver && gAvail) {
          lockedPools = ['thirdParty'];
          effectiveResetAt = tpPool.resetAt || resetAt;
        } else if (gOver && !cOver && cAvail) {
          lockedPools = ['gemini'];
          effectiveResetAt = gPool.resetAt || resetAt;
        }
      }
      return {
        locked: true,
        source: confirmedQuotaOver ? 'auto-quota' : 'auto-cap',
        mode: 'auto',
        rawMode,
        reason: '',
        until: confirmedQuotaOver && effectiveResetAt && Number(effectiveResetAt) > now ? Number(effectiveResetAt) : null,
        lockedAt: null,
        capReason: confirmedCapOver ? String(capReason || '') : '',
        ...(lockedPools ? { lockedPools } : {}),
        policy,
      };
    }
  }

  return {
    locked: false,
    source: 'none',
    mode: 'auto',
    rawMode,
    reason: '',
    until: null,
    lockedAt: null,
    policy,
  };
}

export function evaluateCapStatus(usedUsd, capUsd, warnPct = 80) {
  if (!capUsd || capUsd <= 0) return { pct: 0, status: 'ok' };
  const pct = Math.round((usedUsd / capUsd) * 1000) / 10;
  if (pct >= 100) return { pct, status: 'over' };
  if (pct >= warnPct) return { pct, status: 'warn' };
  return { pct, status: 'ok' };
}

export async function computeMemberCapsSnapshot(db, member, settings, now = Date.now()) {
  const dailyWin = getPeriodWindow('today', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  });
  const weeklyWin = getPeriodWindow('7d', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  });
  const cycleWin = getPeriodWindow('cycle', {
    now,
    timezoneOffsetMin: settings.timezoneOffsetMin,
    cycleResetDay: settings.cycleResetDay,
  });

  const earliest = Math.min(dailyWin.startMs, weeklyWin.startMs, cycleWin.startMs);
  const rows = await db.all(
    'SELECT bucket_hour_ms, model, est_usd, input_tokens, output_tokens, cache_read_tokens FROM usage_buckets WHERE member_id = ? AND bucket_hour_ms >= ?',
    [member.id, earliest],
  );

  let dailyUsedUsd = 0;
  let weeklyUsedUsd = 0;
  let cycleUsedUsd = 0;
  for (const r of rows || []) {
    const usd = computeBucketUsdServer(r, settings);
    if (r.bucket_hour_ms >= dailyWin.startMs) dailyUsedUsd += usd;
    if (r.bucket_hour_ms >= weeklyWin.startMs) weeklyUsedUsd += usd;
    if (r.bucket_hour_ms >= cycleWin.startMs) cycleUsedUsd += usd;
  }

  dailyUsedUsd = roundUsd(dailyUsedUsd);
  weeklyUsedUsd = roundUsd(weeklyUsedUsd);
  cycleUsedUsd = roundUsd(cycleUsedUsd);

  const dailyCapUsd = resolveMemberCap(member, 'today', settings);
  const weeklyCapUsd = resolveMemberCap(member, '7d', settings);
  const cycleCapUsd = resolveMemberCap(member, 'cycle', settings);

  const dailyEval = evaluateCapStatus(dailyUsedUsd, dailyCapUsd, settings.warnPct);
  const weeklyEval = evaluateCapStatus(weeklyUsedUsd, weeklyCapUsd, settings.warnPct);
  const cycleEval = evaluateCapStatus(cycleUsedUsd, cycleCapUsd, settings.warnPct);

  const statusOrder = { ok: 0, warn: 1, over: 2 };
  const candidates = [
    { scope: 'daily', status: dailyEval.status, pct: dailyEval.pct },
    { scope: 'weekly', status: weeklyEval.status, pct: weeklyEval.pct },
    { scope: 'cycle', status: cycleEval.status, pct: cycleEval.pct },
  ].sort((a, b) => statusOrder[b.status] - statusOrder[a.status] || b.pct - a.pct);

  const worst = candidates[0] || { scope: null, status: 'ok' };
  const worstStatus = worst.status;
  const capReason = worstStatus === 'ok' ? null : worst.scope;

  return {
    dateKey: dailyWin.dateKey,
    weekKey: weeklyWin.windowKey,
    cycleKey: cycleWin.windowKey,
    dailyUsedUsd,
    dailyCapUsd,
    dailyPct: dailyEval.pct,
    dailyStatus: dailyEval.status,
    weeklyUsedUsd,
    weeklyCapUsd,
    weeklyPct: weeklyEval.pct,
    weeklyStatus: weeklyEval.status,
    cycleUsedUsd,
    cycleCapUsd,
    cyclePct: cycleEval.pct,
    cycleStatus: cycleEval.status,
    capStatus: worstStatus,
    capReason,
  };
}

export async function computeCreditsReconciliation(db, members, settings, cycleInfo = null) {
  const snapshots = await db.all(
    'SELECT id, balance, note, recorded_at FROM credit_snapshots ORDER BY recorded_at DESC LIMIT 12',
  );
  if (!snapshots || snapshots.length === 0) {
    return {
      hasSnapshots: false,
      latest: null,
      previous: null,
      snapshots: [],
      deltaCredits: null,
      reportedUsd: null,
      reportedSteps: null,
      expectedUsdFromDrop: null,
      dailyBurnCredits: null,
      estimatedDaysLeft: null,
      runsOutBeforeReset: false,
      unattributedWarning: false,
      offlineDuringWindow: [],
      zeroReportedOnlineDuringWindow: [],
      mismatchDuringWindow: [],
    };
  }

  const latest = snapshots[0];
  const previous = snapshots[1] || null;
  if (!previous) {
    return {
      hasSnapshots: true,
      latest,
      previous: null,
      snapshots,
      deltaCredits: 0,
      reportedUsd: 0,
      reportedSteps: 0,
      expectedUsdFromDrop: 0,
      dailyBurnCredits: null,
      estimatedDaysLeft: null,
      runsOutBeforeReset: false,
      unattributedWarning: false,
      offlineDuringWindow: [],
      zeroReportedOnlineDuringWindow: [],
      mismatchDuringWindow: [],
    };
  }

  const winStartHour = Math.floor(previous.recorded_at / HOUR_MS) * HOUR_MS;
  const winEndHour = Math.floor(latest.recorded_at / HOUR_MS) * HOUR_MS + HOUR_MS;
  const rawWinBuckets = await db.all(
    'SELECT member_id, model, input_tokens, output_tokens, cache_read_tokens, steps, est_usd FROM usage_buckets WHERE bucket_hour_ms >= ? AND bucket_hour_ms < ?',
    [winStartHour, winEndHour],
  );

  let reportedUsd = 0;
  let reportedSteps = 0;
  const reportedByMember = new Map();
  for (const r of rawWinBuckets || []) {
    const usd = computeBucketUsdServer(r, settings);
    const steps = Number(r.steps) || 0;
    reportedUsd += usd;
    reportedSteps += steps;
    const prev = reportedByMember.get(r.member_id) || { usd: 0, steps: 0 };
    reportedByMember.set(r.member_id, { usd: prev.usd + usd, steps: prev.steps + steps });
  }
  reportedUsd = roundUsd(reportedUsd);

  const deltaCredits = Math.round((Number(previous.balance) - Number(latest.balance)) * 100) / 100;
  const creditsPerUsd = Math.max(1, Number(settings.creditsPerUsd) || 100);
  const expectedUsdFromDrop = deltaCredits > 0 ? roundUsd(deltaCredits / creditsPerUsd) : 0;

  const windowDays = Math.max(0.05, (Number(latest.recorded_at) - Number(previous.recorded_at)) / DAY_MS);
  const dailyBurnCredits = deltaCredits > 0 ? Math.round(deltaCredits / windowDays) : null;
  const latestBalance = Math.max(0, Number(latest.balance) || 0);
  const estimatedDaysLeft =
    dailyBurnCredits && dailyBurnCredits > 0
      ? Math.round((latestBalance / dailyBurnCredits) * 10) / 10
      : null;
  const runsOutBeforeReset = Boolean(
    estimatedDaysLeft !== null &&
      cycleInfo &&
      Number.isFinite(cycleInfo.daysRemainingExact) &&
      estimatedDaysLeft < cycleInfo.daysRemainingExact,
  );

  // Flag unattributed drop when credits clearly decreased (>= 50 credits) yet almost no usage was reported.
  const unattributedWarning =
    deltaCredits >= 50 && (reportedSteps === 0 || (expectedUsdFromDrop >= 0.5 && reportedUsd < expectedUsdFromDrop * 0.25));

  const offlineDuringWindow = (members || [])
    .filter((m) => m.active && (!m.last_seen_at || m.last_seen_at < previous.recorded_at))
    .map((m) => ({ id: m.id, name: m.name, lastSeenAt: m.last_seen_at || null }));

  // Also surface "Ghost Online" members: sent heartbeats during the window yet reported 0 steps / $0
  // (excluding members known to be paused on a non-family Google account, who are surfaced separately).
  const mismatchDuringWindow = (members || [])
    .filter(
      (m) =>
        m.active &&
        m.expected_email_hash &&
        m.last_account_status === 'mismatch' &&
        m.last_seen_at &&
        m.last_seen_at >= previous.recorded_at,
    )
    .map((m) => ({ id: m.id, name: m.name, lastSeenAt: m.last_seen_at || null }));

  const zeroReportedOnlineDuringWindow = (members || [])
    .filter((m) => {
      if (!m.active || !m.last_seen_at || m.last_seen_at < previous.recorded_at) return false;
      if (m.expected_email_hash && m.last_account_status === 'mismatch') return false;
      const rep = reportedByMember.get(m.id);
      return !rep || (rep.steps === 0 && rep.usd === 0);
    })
    .map((m) => ({ id: m.id, name: m.name, lastSeenAt: m.last_seen_at || null }));

  return {
    hasSnapshots: true,
    latest,
    previous,
    snapshots,
    deltaCredits,
    reportedUsd,
    reportedSteps,
    expectedUsdFromDrop,
    dailyBurnCredits,
    estimatedDaysLeft,
    runsOutBeforeReset,
    unattributedWarning,
    offlineDuringWindow,
    zeroReportedOnlineDuringWindow,
    mismatchDuringWindow,
  };
}
