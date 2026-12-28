// Tracks focus time since the last rest and decides when to suggest a break.
export const DEFAULT_REMIND_MINUTES = 50;
export const MAX_REMIND_MINUTES = 240;

const num = (v, fallback = 0) => (Number.isFinite(v) && v >= 0 ? v : fallback);

export function normalizeReminder(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const after = Number.isInteger(r.after) && r.after >= 1 && r.after <= MAX_REMIND_MINUTES
    ? r.after : DEFAULT_REMIND_MINUTES;
  return {
    after,
    focused: num(r.focused),
    seen: num(r.seen),
    sessionId: typeof r.sessionId === 'string' ? r.sessionId : null,
    dismissedAt: Number.isFinite(r.dismissedAt) ? r.dismissedAt : null,
    lastActive: num(r.lastActive),
  };
}

const cleared = r => ({ ...r, focused: 0, dismissedAt: null });

export function trackFocus(reminder, timer, nowMs) {
  const r = normalizeReminder(reminder);
  if (!timer?.on) return r;
  // Starting a break counts as resting.
  if (timer.mode === 'break') return timer.run ? cleared(r) : r;

  const elapsed = Math.max(0, timer.total - timer.left);
  const added = elapsed - (r.sessionId === timer.sessionId ? r.seen : 0);
  const next = { ...r, sessionId: timer.sessionId, seen: elapsed };
  if (added > 0) return { ...next, focused: r.focused + added, lastActive: nowMs };
  // So does being idle for at least as long as a short break.
  return r.focused && nowMs - r.lastActive >= timer.shortBreak * 1000 ? cleared(next) : next;
}

export function shouldRemind(reminder) {
  const r = normalizeReminder(reminder);
  return r.focused - (r.dismissedAt ?? 0) >= r.after * 60;
}

export function dismissReminder(reminder) {
  const r = normalizeReminder(reminder);
  return { ...r, dismissedAt: r.focused };
}
