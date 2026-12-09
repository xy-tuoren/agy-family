// Confirm dialog, custom selects, auto-refresh timer, date-range calendar popover, and boot wiring.

export const SCRIPT_CONTROLS = `// --- Unified Custom Select Popover & Confirm Dialog Engine ---
let activeCustomSelect = null;
let activeCustomBtn = null;
let activeCustomFocusIdx = -1;
let confirmResolver = null;

function syncModalScrollLock() {
  const anyOpen = Boolean(document.querySelector('#adminOverlay.open, #guideOverlay.open, #confirmOverlay.open'));
  document.documentElement.classList.toggle('modal-open', anyOpen);
  document.body.classList.toggle('modal-open', anyOpen);
}

function resolveConfirmDialog(val) {
  const ov = document.getElementById('confirmOverlay');
  if (ov) ov.classList.remove('open');
  syncModalScrollLock();
  if (confirmResolver) {
    const fn = confirmResolver;
    confirmResolver = null;
    fn(Boolean(val));
  }
}

function showConfirmDialog(opts) {
  const ov = document.getElementById('confirmOverlay');
  if (!ov) return Promise.resolve(false);
  closeCustomSelect();
  const titleEl = document.getElementById('confirmTitle');
  const msgEl = document.getElementById('confirmMsg');
  const okBtn = document.getElementById('confirmOkBtn');
  const cancelBtn = document.getElementById('confirmCancelBtn');
  if (titleEl) titleEl.textContent = (opts && opts.title) || (lang === 'zh' ? '确认操作' : 'Confirm action');
  if (msgEl) msgEl.textContent = (opts && opts.message) || '';
  if (okBtn) okBtn.textContent = (opts && opts.confirmText) || (lang === 'zh' ? '确认' : 'Confirm');
  if (cancelBtn) cancelBtn.textContent = (opts && opts.cancelText) || (lang === 'zh' ? '取消' : 'Cancel');
  ov.classList.add('open');
  syncModalScrollLock();
  setTimeout(() => okBtn?.focus(), 20);
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

document.getElementById('confirmCancelBtn')?.addEventListener('click', () => resolveConfirmDialog(false));
document.getElementById('confirmOkBtn')?.addEventListener('click', () => resolveConfirmDialog(true));
document.getElementById('confirmOverlay')?.addEventListener('click', (e) => {
  if (e.target === e.currentTarget) resolveConfirmDialog(false);
});

function closeCustomSelect(returnFocus) {
  const menu = document.getElementById('agfSelectMenu');
  if (menu) {
    menu.classList.remove('open', 'is-compact');
    menu.setAttribute('aria-hidden', 'true');
    menu.innerHTML = '';
  }
  if (activeCustomBtn) {
    activeCustomBtn.classList.remove('open');
    activeCustomBtn.setAttribute('aria-expanded', 'false');
    if (returnFocus) activeCustomBtn.focus();
  }
  activeCustomSelect = null;
  activeCustomBtn = null;
  activeCustomFocusIdx = -1;
}

function updateCustomSelectTrigger(sel) {
  if (!sel || !sel._cselectBtn) return;
  const btn = sel._cselectBtn;
  const lbl = btn.querySelector('.cselect-label');
  const opt = sel.options[sel.selectedIndex] || sel.options[0];
  if (lbl) lbl.textContent = opt ? opt.textContent : '';
  if (sel.title) btn.title = sel.title;
  const ariaLbl = sel.getAttribute('aria-label');
  if (ariaLbl) btn.setAttribute('aria-label', ariaLbl);
}

function setMenuFocusIndex(idx) {
  const menu = document.getElementById('agfSelectMenu');
  if (!menu) return;
  const items = Array.from(menu.querySelectorAll('.cselect-opt'));
  if (!items.length) return;
  const clamped = ((idx % items.length) + items.length) % items.length;
  activeCustomFocusIdx = clamped;
  items.forEach((el, i) => el.classList.toggle('is-focused', i === clamped));
  items[clamped]?.scrollIntoView({ block: 'nearest' });
}

function openCustomSelect(sel, btn) {
  const menu = document.getElementById('agfSelectMenu');
  if (!menu || !sel || !btn) return;
  if (activeCustomSelect === sel && menu.classList.contains('open')) {
    closeCustomSelect(false);
    return;
  }
  if (typeof closeRangePopover === 'function') closeRangePopover();
  closeCustomSelect(false);

  const isCompact = sel.getAttribute('data-compact') === 'true';
  const checkSvg = '<svg class="cselect-check" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.2 8.4L6.4 11.6L12.8 4.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  menu.classList.toggle('is-compact', isCompact);
  const opts = Array.from(sel.options);
  menu.innerHTML = opts.map((o, idx) => {
    const selected = idx === sel.selectedIndex;
    return '<button type="button" class="cselect-opt' + (selected ? ' is-selected' : '') + '" role="option" aria-selected="' + (selected ? 'true' : 'false') + '" data-idx="' + idx + '">' +
      '<span class="cselect-opt-text">' + esc(o.textContent || '') + '</span>' + checkSvg +
    '</button>';
  }).join('');

  activeCustomSelect = sel;
  activeCustomBtn = btn;
  activeCustomFocusIdx = Math.max(0, sel.selectedIndex);
  btn.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');
  menu.setAttribute('aria-hidden', 'false');

  // Position menu cleanly within viewport, flipping upward if near bottom
  menu.style.visibility = 'hidden';
  menu.classList.add('open');
  const rect = btn.getBoundingClientRect();
  const minW = Math.max(Math.round(rect.width), isCompact ? 112 : 168);
  menu.style.minWidth = minW + 'px';
  menu.style.maxWidth = Math.max(minW, Math.min(440, window.innerWidth - 16)) + 'px';
  const mRect = menu.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom - 10;
  const spaceAbove = rect.top - 10;
  let top = rect.bottom + 5;
  if (spaceBelow < mRect.height && spaceAbove > spaceBelow) {
    top = Math.max(8, rect.top - mRect.height - 5);
  }
  let left = rect.left;
  if (left + mRect.width > window.innerWidth - 8) {
    left = Math.max(8, window.innerWidth - mRect.width - 8);
  }
  menu.style.top = Math.round(top) + 'px';
  menu.style.left = Math.round(left) + 'px';
  menu.style.visibility = '';
  setMenuFocusIndex(activeCustomFocusIdx);
}

function enhanceCustomSelect(sel) {
  if (!sel || sel.tagName !== 'SELECT') return;
  if (sel._cselectBtn && sel._cselectBtn.isConnected) {
    updateCustomSelectTrigger(sel);
    return;
  }
  const isCompact = sel.getAttribute('data-compact') === 'true';
  sel.classList.add('cselect-native');
  sel.setAttribute('tabindex', '-1');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cselect-trigger' + (isCompact ? ' is-compact' : '');
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  const chevSize = isCompact ? 10 : 12;
  btn.innerHTML =
    '<span class="cselect-label"></span>' +
    '<svg class="cselect-chev" width="' + chevSize + '" height="' + chevSize + '" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
      '<path d="M4.2 6.2L8 10L11.8 6.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';
  sel.insertAdjacentElement('afterend', btn);
  sel._cselectBtn = btn;
  updateCustomSelectTrigger(sel);

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    openCustomSelect(sel, btn);
  });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (activeCustomSelect !== sel) {
        openCustomSelect(sel, btn);
      } else if (e.key === 'ArrowDown') {
        setMenuFocusIndex(activeCustomFocusIdx + 1);
      } else if (e.key === 'ArrowUp') {
        setMenuFocusIndex(activeCustomFocusIdx - 1);
      } else if (activeCustomFocusIdx >= 0) {
        const picked = sel.options[activeCustomFocusIdx];
        if (picked) {
          sel.value = picked.value;
          updateCustomSelectTrigger(sel);
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        closeCustomSelect(true);
      }
    }
  });
  sel.addEventListener('change', () => updateCustomSelectTrigger(sel));
}

function syncCustomSelects(root) {
  const scope = root || document;
  scope.querySelectorAll('select').forEach((s) => enhanceCustomSelect(s));
}

document.getElementById('agfSelectMenu')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const optBtn = e.target.closest('.cselect-opt');
  if (!optBtn || !activeCustomSelect) return;
  const idx = Number(optBtn.getAttribute('data-idx'));
  const opt = activeCustomSelect.options[idx];
  if (opt) {
    const changed = activeCustomSelect.value !== opt.value;
    activeCustomSelect.value = opt.value;
    updateCustomSelectTrigger(activeCustomSelect);
    if (changed) activeCustomSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }
  closeCustomSelect(true);
});

window.addEventListener('resize', () => closeCustomSelect(false));
document.getElementById('adminContent')?.addEventListener('scroll', () => closeCustomSelect(false), { passive: true });

const ALLOWED_REFRESH_SECS = [0, 5, 10, 15, 30, 60, 300];
let autoRefreshSec = (() => {
  const raw = localStorage.getItem('agf_refresh_sec');
  if (raw === null || raw === '') return 30;
  const n = Number(raw);
  return ALLOWED_REFRESH_SECS.includes(n) ? n : 30;
})();
let autoRefreshTimer = null;
let lastBoardFetchedAt = 0;

function formatRefreshLabel(sec) {
  if (!sec) return lang === 'zh' ? '关闭' : 'Off';
  if (sec < 60) return sec + 's';
  return Math.round(sec / 60) + 'm';
}

function scheduleAutoRefresh(delayOverrideMs) {
  if (autoRefreshTimer) {
    clearTimeout(autoRefreshTimer);
    autoRefreshTimer = null;
  }
  const sel = document.getElementById('autoRefreshSelect');
  if (sel && String(sel.value) !== String(autoRefreshSec)) sel.value = String(autoRefreshSec);
  if (sel) updateCustomSelectTrigger(sel);
  const dot = document.getElementById('syncDot');
  if (dot) dot.classList.toggle('paused', autoRefreshSec <= 0);
  if (autoRefreshSec > 0 && !boardInFlight && !boardAuthGated) {
    const delay = typeof delayOverrideMs === 'number' && delayOverrideMs >= 0
      ? delayOverrideMs
      : autoRefreshSec * 1000;
    autoRefreshTimer = setTimeout(() => {
      autoRefreshTimer = null;
      if (document.hidden) {
        scheduleAutoRefresh();
        return;
      }
      fetchBoard({ silent: true }).catch(() => {});
    }, delay);
  }
}

function maybeWakeAutoRefresh() {
  if (document.hidden || autoRefreshSec <= 0 || boardInFlight || boardAuthGated) return;
  const elapsed = Date.now() - lastBoardFetchedAt;
  const intervalMs = autoRefreshSec * 1000;
  if (elapsed >= intervalMs) {
    fetchBoard({ silent: true }).catch(() => {});
  } else if (!autoRefreshTimer) {
    scheduleAutoRefresh(Math.max(300, intervalMs - elapsed));
  }
}

document.getElementById('autoRefreshSelect')?.addEventListener('change', (ev) => {
  const n = Number(ev.target.value);
  autoRefreshSec = ALLOWED_REFRESH_SECS.includes(n) ? n : 30;
  localStorage.setItem('agf_refresh_sec', String(autoRefreshSec));
  showToast(
    autoRefreshSec > 0
      ? (lang === 'zh' ? '已设为每 ' + formatRefreshLabel(autoRefreshSec) + ' 自动刷新' : 'Auto-refresh set to every ' + formatRefreshLabel(autoRefreshSec))
      : (lang === 'zh' ? '已关闭自动刷新' : 'Auto-refresh turned off'),
  );
  if (autoRefreshSec > 0 && !boardInFlight && !boardAuthGated) {
    const elapsed = Date.now() - lastBoardFetchedAt;
    const intervalMs = autoRefreshSec * 1000;
    if (elapsed >= intervalMs) {
      scheduleAutoRefresh();
      fetchBoard({ silent: true }).catch(() => {});
    } else {
      scheduleAutoRefresh(Math.max(300, intervalMs - elapsed));
    }
  } else {
    scheduleAutoRefresh();
  }
});

document.addEventListener('visibilitychange', maybeWakeAutoRefresh);
window.addEventListener('focus', maybeWakeAutoRefresh);

document.getElementById('refreshBtn')?.addEventListener('click', () => {
  fetchBoard();
});

function fmtShortDate(isoKey) {
  const parts = String(isoKey || '').split('-');
  if (parts.length !== 3) return String(isoKey || '');
  return parts[1] + '/' + parts[2];
}

function getTodayBoardKey() {
  const d = new Date(Date.now() + (Number(boardTzOffsetMin) || 0) * 60000);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}

function isoDateDiffDays(aKey, bKey) {
  const pa = String(aKey || '').split('-').map(Number);
  const pb = String(bKey || '').split('-').map(Number);
  if (pa.length !== 3 || pb.length !== 3) return 1;
  const ta = Date.UTC(pa[0], pa[1] - 1, pa[2]);
  const tb = Date.UTC(pb[0], pb[1] - 1, pb[2]);
  return Math.round(Math.abs(tb - ta) / 86400000) + 1;
}

function updateRangeTriggerLabel(winObj) {
  const lblEl = document.getElementById('rangeLabel');
  const datesEl = document.getElementById('rangeDates');
  if (!lblEl || !datesEl) return;

  const wFrom = winObj?.fromDate || (period === 'custom' ? customFrom : '');
  const wTo = winObj?.toDate || (period === 'custom' ? (customTo || customFrom) : '');
  const presetLabels = {
    today: t('today'),
    yesterday: lang === 'zh' ? '昨日' : 'Yesterday',
    '7d': t('week'),
    cycle: t('cycle'),
    '30d': t('days30'),
  };

  if (period === 'custom' && wFrom) {
    const s = fmtShortDate(wFrom);
    const e = fmtShortDate(wTo || wFrom);
    const days = winObj?.days || isoDateDiffDays(wFrom, wTo || wFrom);
    lblEl.textContent = s === e ? s : s + ' – ' + e;
    datesEl.textContent = days === 1
      ? (lang === 'zh' ? '单日' : '1d')
      : (lang === 'zh' ? days + ' 天' : days + 'd');
  } else {
    lblEl.textContent = presetLabels[period] || t('today');
    if (wFrom) {
      const s = fmtShortDate(wFrom);
      const e = fmtShortDate(wTo || wFrom);
      datesEl.textContent = s === e ? s : s + '–' + e;
    } else {
      datesEl.textContent = '';
    }
  }

  document.querySelectorAll('#periodPresets button').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-p') === period);
  });
}

function renderRangeCalendar() {
  const titleEl = document.getElementById('calMonthTitle');
  const wkEl = document.getElementById('calWeekdays');
  const daysEl = document.getElementById('calDays');
  const sumEl = document.getElementById('calSummary');
  const applyBtn = document.getElementById('calApplyBtn');
  const nextBtn = document.getElementById('calNextBtn');
  if (!titleEl || !wkEl || !daysEl) return;

  const todayKey = getTodayBoardKey();
  const todayParts = todayKey.split('-').map(Number);
  const enMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  titleEl.textContent = lang === 'zh'
    ? calYear + '年 ' + String(calMonth + 1).padStart(2, '0') + '月'
    : enMonths[calMonth] + ' ' + calYear;

  if (nextBtn) {
    nextBtn.disabled = calYear > todayParts[0] || (calYear === todayParts[0] && calMonth >= todayParts[1] - 1);
  }

  const wds = lang === 'zh' ? ['一', '二', '三', '四', '五', '六', '日'] : ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  wkEl.innerHTML = wds.map((w) => '<span>' + w + '</span>').join('');

  const firstDow = (new Date(Date.UTC(calYear, calMonth, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(calYear, calMonth + 1, 0)).getUTCDate();
  const prevMonthDays = new Date(Date.UTC(calYear, calMonth, 0)).getUTCDate();

  let rangeA = draftFrom;
  let rangeB = draftTo || (draftFrom && hoverDay ? hoverDay : '');
  if (rangeA && rangeB && rangeA > rangeB) {
    const tmp = rangeA;
    rangeA = rangeB;
    rangeB = tmp;
  }

  const cells = [];
  for (let i = 0; i < 42; i++) {
    let y = calYear;
    let m = calMonth;
    let d = 1;
    let isOther = false;
    if (i < firstDow) {
      isOther = true;
      m -= 1;
      if (m < 0) { m = 11; y -= 1; }
      d = prevMonthDays - firstDow + i + 1;
    } else if (i >= firstDow + daysInMonth) {
      isOther = true;
      m += 1;
      if (m > 11) { m = 0; y += 1; }
      d = i - firstDow - daysInMonth + 1;
    } else {
      d = i - firstDow + 1;
    }
    const key = y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    const isFuture = key > todayKey;
    const isEdge = Boolean((rangeA && key === rangeA) || (rangeB && key === rangeB));
    const inRange = Boolean(rangeA && rangeB && key > rangeA && key < rangeB);
    const cls = ['cal-day'];
    if (isOther) cls.push('other-month');
    if (key === todayKey) cls.push('is-today');
    if (isEdge) cls.push('edge');
    else if (inRange) cls.push('in-range');
    cells.push(
      '<button type="button" class="' + cls.join(' ') + '" data-day="' + key + '"' + (isFuture ? ' disabled' : '') + '>' + d + '</button>',
    );
  }
  daysEl.innerHTML = cells.join('');

  if (sumEl) {
    if (draftFrom && draftTo) {
      const a = draftFrom <= draftTo ? draftFrom : draftTo;
      const b = draftFrom <= draftTo ? draftTo : draftFrom;
      const cnt = isoDateDiffDays(a, b);
      sumEl.textContent = a === b
        ? fmtShortDate(a) + (lang === 'zh' ? ' (单日)' : ' (1d)')
        : fmtShortDate(a) + ' → ' + fmtShortDate(b) + ' · ' + cnt + (lang === 'zh' ? ' 天' : 'd');
    } else if (draftFrom) {
      sumEl.textContent = lang === 'zh'
        ? '起点 ' + fmtShortDate(draftFrom) + '，再点选结束日'
        : 'Start ' + fmtShortDate(draftFrom) + ', pick end date';
    } else {
      sumEl.textContent = lang === 'zh' ? '点击日期选择起止范围' : 'Click start & end dates';
    }
  }
  if (applyBtn) {
    applyBtn.disabled = !draftFrom;
  }
}

function openRangePopover() {
  closeCustomSelect(false);
  const picker = document.getElementById('rangePicker');
  const trigger = document.getElementById('rangeTrigger');
  if (!picker || !trigger) return;
  const win = lastBoardData?.window;
  const todayKey = getTodayBoardKey();
  draftFrom = period === 'custom' && customFrom ? customFrom : (win?.fromDate || todayKey);
  draftTo = period === 'custom' && (customTo || customFrom) ? (customTo || customFrom) : (win?.toDate || todayKey);
  hoverDay = '';
  const anchorParts = (draftTo || todayKey).split('-').map(Number);
  if (anchorParts.length === 3) {
    calYear = anchorParts[0];
    calMonth = anchorParts[1] - 1;
  }
  renderRangeCalendar();
  picker.classList.add('open');
  trigger.setAttribute('aria-expanded', 'true');
}

function closeRangePopover() {
  const picker = document.getElementById('rangePicker');
  const trigger = document.getElementById('rangeTrigger');
  if (picker) picker.classList.remove('open');
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

document.getElementById('rangeTrigger')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const picker = document.getElementById('rangePicker');
  if (picker?.classList.contains('open')) closeRangePopover();
  else openRangePopover();
});

document.getElementById('rangePopover')?.addEventListener('click', (e) => {
  e.stopPropagation();
});

document.addEventListener('click', () => {
  closeRangePopover();
  closeCustomSelect(false);
});
document.addEventListener('keydown', (e) => {
  if (confirmResolver) {
    if (e.key === 'Escape') {
      e.preventDefault();
      resolveConfirmDialog(false);
    }
    return;
  }
  if (activeCustomSelect) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeCustomSelect(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setMenuFocusIndex(activeCustomFocusIdx + 1);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setMenuFocusIndex(activeCustomFocusIdx - 1);
      return;
    }
    if (e.key === 'Home') {
      e.preventDefault();
      setMenuFocusIndex(0);
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      setMenuFocusIndex(activeCustomSelect.options.length - 1);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const opt = activeCustomSelect.options[activeCustomFocusIdx];
      if (opt) {
        const changed = activeCustomSelect.value !== opt.value;
        activeCustomSelect.value = opt.value;
        updateCustomSelectTrigger(activeCustomSelect);
        if (changed) activeCustomSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
      closeCustomSelect(true);
      return;
    }
  }
  if (e.key === 'Escape') closeRangePopover();
});

document.querySelectorAll('#periodPresets button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextPeriod = btn.getAttribute('data-p') || 'today';
    period = nextPeriod;
    customFrom = '';
    customTo = '';
    if (!chartModeManual) {
      chartMode = (period === 'today' || period === 'yesterday') ? 'hourly' : 'daily';
    }
    updateRangeTriggerLabel(null);
    closeRangePopover();
    fetchBoard({ triggerBtn: document.getElementById('rangeTrigger') });
  });
});

document.getElementById('calPrevBtn')?.addEventListener('click', () => {
  calMonth -= 1;
  if (calMonth < 0) { calMonth = 11; calYear -= 1; }
  renderRangeCalendar();
});
document.getElementById('calNextBtn')?.addEventListener('click', () => {
  calMonth += 1;
  if (calMonth > 11) { calMonth = 0; calYear += 1; }
  renderRangeCalendar();
});

document.getElementById('calDays')?.addEventListener('click', (e) => {
  const btn = e.target.closest('button.cal-day');
  if (!btn || btn.disabled) return;
  const day = btn.getAttribute('data-day');
  if (!day) return;
  if (!draftFrom || (draftFrom && draftTo)) {
    draftFrom = day;
    draftTo = '';
    hoverDay = '';
  } else {
    if (day < draftFrom) {
      draftTo = draftFrom;
      draftFrom = day;
    } else {
      draftTo = day;
    }
    hoverDay = '';
  }
  renderRangeCalendar();
});

document.getElementById('calDays')?.addEventListener('mouseover', (e) => {
  if (!draftFrom || draftTo) return;
  const btn = e.target.closest('button.cal-day');
  if (!btn || btn.disabled) return;
  const day = btn.getAttribute('data-day') || '';
  if (day !== hoverDay) {
    hoverDay = day;
    renderRangeCalendar();
  }
});

document.getElementById('calApplyBtn')?.addEventListener('click', () => {
  if (!draftFrom) return;
  const a = draftTo && draftTo < draftFrom ? draftTo : draftFrom;
  const b = draftTo ? (draftTo < draftFrom ? draftFrom : draftTo) : draftFrom;
  period = 'custom';
  customFrom = a;
  customTo = b;
  const days = isoDateDiffDays(a, b);
  if (!chartModeManual) {
    chartMode = days === 1 ? 'hourly' : 'daily';
  }
  updateRangeTriggerLabel({ fromDate: a, toDate: b, days });
  closeRangePopover();
  fetchBoard({ triggerBtn: document.getElementById('rangeTrigger') });
});

document.querySelectorAll('#sourceFilter button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextSrc = btn.getAttribute('data-src') || 'all';
    document.querySelectorAll('#sourceFilter button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    sourceFilter = nextSrc;
    fetchBoard({ triggerBtn: btn });
  });
});

document.querySelectorAll('#chartModeTabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    chartMode = btn.getAttribute('data-mode') || 'hourly';
    chartModeManual = true;
    if (lastBoardData) renderActivityChart(lastBoardData);
  });
});

document.getElementById('memberTableHead')?.addEventListener('click', (e) => {
  const th = e.target.closest('th.sortable');
  if (!th) return;
  const key = th.getAttribute('data-sort');
  if (!key) return;
  if (sortKey === key) {
    sortDir = sortDir === 'desc' ? 'asc' : 'desc';
  } else {
    sortKey = key;
    sortDir = 'desc';
  }
  if (lastBoardData) {
    renderMemberRows(lastBoardData);
    triggerReveal(document.getElementById('memberRows'));
    if (expandedMemberId) loadMemberDetail(expandedMemberId);
  }
});

document.getElementById('exportCsvBtn').addEventListener('click', async () => {
  const btn = document.getElementById('exportCsvBtn');
  await withBtnLoading(btn, async () => {
    const qs = buildBoardQueryParams(true);
    try {
      const res = await fetch('/api/board/export.csv?' + qs.toString(), { headers: viewHeaders(), credentials: 'same-origin', redirect: 'error' });
      if (!res.ok) return;
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      const tag = period === 'custom' && customFrom ? (customFrom + '_' + (customTo || customFrom)) : period;
      a.download = 'agy-family-' + tag + (sourceFilter !== 'all' ? '-' + sourceFilter : '') + '.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(objUrl);
      showToast(lang === 'zh' ? 'CSV 报表已导出' : 'CSV exported');
    } catch {}
  });
});

function openGuideModal() {
  renderGuideBody();
  document.getElementById('guideOverlay').classList.add('open');
  syncModalScrollLock();
}
document.getElementById('guideBtn').addEventListener('click', openGuideModal);
document.getElementById('boardVersionBadge')?.addEventListener('click', openGuideModal);
document.getElementById('closeGuide').addEventListener('click', () => {
  document.getElementById('guideOverlay').classList.remove('open');
  syncModalScrollLock();
});
document.getElementById('guideOverlay').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) {
    document.getElementById('guideOverlay').classList.remove('open');
    syncModalScrollLock();
  }
});

document.getElementById('langBtn').addEventListener('click', () => {
  lang = lang === 'zh' ? 'en' : 'zh';
  localStorage.setItem('agf_lang', lang);
  applyI18n();
  fetchBoard();
});
document.getElementById('themeBtn').addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('agf_theme', theme);
  applyTheme();
});
document.getElementById('adminBtn').addEventListener('click', () => {
  document.getElementById('adminOverlay').classList.add('open');
  syncModalScrollLock();
  if (hasAdminAuth()) {
    updateAdminHeaderTitle();
    loadAdmin().catch(() => {
      adminKey = '';
      isAdminSession = false;
      setAdminUnlockedState(false);
      updateAdminHeaderTitle();
    });
  } else {
    setAdminUnlockedState(false);
    updateAdminHeaderTitle();
    setTimeout(() => document.getElementById('adminKeyInput')?.focus(), 30);
  }
});
document.getElementById('closeAdmin').addEventListener('click', () => {
  document.getElementById('adminOverlay').classList.remove('open');
  syncModalScrollLock();
});
document.getElementById('adminOverlay').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) {
    document.getElementById('adminOverlay').classList.remove('open');
    syncModalScrollLock();
  }
});
document.getElementById('adminLockBtn').addEventListener('click', async () => {
  adminKey = '';
  const wasCookieAdmin = isAdminSession;
  isAdminSession = false;
  sessionStorage.removeItem('agf_admin_key');
  if (wasCookieAdmin) {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'agy-family' } }).catch(() => {});
  }
  if (lastBoardData?.viewer?.authMode === 'cli-only') {
    location.reload();
    return;
  }
  setAdminUnlockedState(false);
  document.getElementById('adminKeyInput').value = '';
  updateAdminHeaderTitle();
  setTimeout(() => document.getElementById('adminKeyInput')?.focus(), 30);
});
document.getElementById('adminLoginBtn').addEventListener('click', async () => {
  const btn = document.getElementById('adminLoginBtn');
  const enteredKey = document.getElementById('adminKeyInput').value.trim();
  document.getElementById('adminAuthErr').textContent = '';
  if (!enteredKey) return;
  await withBtnLoading(btn, async () => {
    try {
      const r = await fetch('/api/auth/admin-session', {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Key': enteredKey, 'X-Requested-With': 'agy-family' },
        body: '{}',
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
      isAdminSession = true;
      adminKey = '';
      document.getElementById('adminKeyInput').value = '';
      await loadAdmin();
    } catch (e) {
      adminKey = '';
      document.getElementById('adminAuthErr').textContent = e.message;
    }
  });
});
document.getElementById('adminKeyInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('adminLoginBtn').click();
});

document.getElementById('createMemberBtn').addEventListener('click', async () => {
  const btn = document.getElementById('createMemberBtn');
  const name = document.getElementById('newMemberName').value.trim();
  const errEl = document.getElementById('createMemberErr');
  if (errEl) errEl.textContent = '';
  if (!name) return;
  const rawQuota = document.getElementById('newQuotaPct').value.trim();
  const quotaPct = rawQuota === '' ? null : Number(rawQuota);
  const rawEmail = (document.getElementById('newMemberEmail')?.value || '').trim();
  await withBtnLoading(btn, async () => {
    try {
      const res = await adminReq('/api/admin/members', {
        method: 'POST',
        body: JSON.stringify({
          name,
          role: document.getElementById('newMemberRole').value,
          color: document.getElementById('newMemberColor').value,
          quotaPct,
          ...(rawEmail ? { email: rawEmail } : {}),
        }),
      });
      document.getElementById('newMemberName').value = '';
      document.getElementById('newQuotaPct').value = '';
      if (document.getElementById('newMemberEmail')) document.getElementById('newMemberEmail').value = '';
      showInvite(res.inviteUri, res.member.name);
      showToast(lang === 'zh' ? '成员已创建，点击按钮即可复制接入命令' : 'Member created');
      await loadAdmin();
      await fetchBoard({ silent: true });
    } catch (e) {
      if (errEl) errEl.textContent = e.message;
    }
  });
});
document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
  const btn = document.getElementById('saveSettingsBtn');
  const nextViewKey = document.getElementById('setViewKey').value.trim();
  const msg = document.getElementById('settingsMsg');
  await withBtnLoading(btn, async () => {
    try {
      await adminReq('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          boardTitle: document.getElementById('setBoardTitle').value.trim(),
          overQuotaAction: document.getElementById('setOverQuotaAction')?.value || 'notify',
          boardAccessMode: document.getElementById('setAccessMode')?.value === 'cli-only' ? 'cli-only' : 'public',
          maskPublicEmail: document.getElementById('setMaskEmail')?.value === 'true',
          maskPublicIp: document.getElementById('setMaskIp')?.value === 'true',
          defaultDailyCapUsd: 0,
          defaultWeeklyCapUsd: 0,
          defaultCycleCapUsd: 0,
          warnPct: Number(document.getElementById('setWarnPct').value),
          offlineAlertHours: Number(document.getElementById('setOfflineHrs').value),
          syncIntervalSeconds: Number(document.getElementById('setSyncInterval').value),
          timezoneOffsetMin: Number(document.getElementById('setTimezone').value),
          boardViewKey: nextViewKey,
          minClientVersion: (document.getElementById('setMinClientVer')?.value || '').trim(),
        }),
      });
      if (nextViewKey) {
        urlKey = nextViewKey;
        localStorage.setItem('agf_view_key', nextViewKey);
      }
      msg.style.color = 'var(--good)';
      msg.textContent = lang === 'zh' ? '已保存' : 'Saved';
      showToast(lang === 'zh' ? '配置已保存' : 'Settings saved');
      await fetchBoard({ silent: true });
    } catch (e) {
      msg.style.color = 'var(--danger)';
      msg.textContent = e.message;
    }
  });
});
document.getElementById('saveNotifyBtn')?.addEventListener('click', async () => {
  const btn = document.getElementById('saveNotifyBtn');
  const msg = document.getElementById('notifyMsg');
  await withBtnLoading(btn, async () => {
    try {
      await adminReq('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          webhookType: document.getElementById('setWebhookType').value,
          webhookUrl: document.getElementById('setWebhookUrl').value.trim(),
        }),
      });
      if (msg) {
        msg.style.color = 'var(--good)';
        msg.textContent = lang === 'zh' ? '已保存' : 'Saved';
      }
      showToast(lang === 'zh' ? '通知设置已保存' : 'Notification settings saved');
    } catch (e) {
      if (msg) {
        msg.style.color = 'var(--danger)';
        msg.textContent = e.message;
      }
    }
  });
});
document.getElementById('syncPricingBtn')?.addEventListener('click', async () => {
  const btn = document.getElementById('syncPricingBtn');
  await withBtnLoading(btn, async () => {
    try {
      const res = await adminReq('/api/admin/pricing-sync', { method: 'POST', body: JSON.stringify({ source: 'auto' }) });
      showToast(
        lang === 'zh'
          ? '已从 ' + res.source + ' 同步 ' + res.count + ' 个模型最新单价'
          : 'Synced ' + res.count + ' model rates from ' + res.source,
      );
      await loadAdmin();
      await fetchBoard({ silent: true });
    } catch (e) {
      showToast(e.message, 'err');
    }
  });
});

document.getElementById('testWebhookBtn').addEventListener('click', async () => {
  const btn = document.getElementById('testWebhookBtn');
  const msg = document.getElementById('notifyMsg');
  await withBtnLoading(btn, async () => {
    try {
      const res = await adminReq('/api/admin/webhook-test', { method: 'POST' });
      if (msg) {
        msg.style.color = res.sent ? 'var(--good)' : 'var(--danger)';
        msg.textContent = res.sent ? (lang === 'zh' ? '测试通知已发送' : 'Test alert sent') : (res.error || res.reason || 'Failed');
      }
      if (res.sent) showToast(lang === 'zh' ? '测试通知已发送' : 'Test alert sent');
    } catch (e) {
      if (msg) {
        msg.style.color = 'var(--danger)';
        msg.textContent = e.message;
      }
    }
  });
});

applyI18n();
scheduleAutoRefresh();
fetchBoard();`;
