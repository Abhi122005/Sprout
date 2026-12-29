import { describe, expect, it } from 'vitest';
import { trackFocus, shouldRemind, dismissReminder, normalizeReminder } from '../src/break-reminder.js';

const timer = (elapsed, extra = {}) => ({
  on: true, mode: 'focus', run: true, sessionId: 'a', total: 1500, left: 1500 - elapsed, shortBreak: 300, ...extra,
});
const start = { after: 30 };

describe('break reminder', () => {
  it('adds focus time across back-to-back sessions without double counting', () => {
    let r = trackFocus(start, timer(1500), 1000);
    r = trackFocus(r, timer(1500), 2000);
    expect(shouldRemind(r)).toBe(false);
    r = trackFocus(r, timer(300, { sessionId: 'b' }), 3000);
    expect(r.focused).toBe(1800);
    expect(shouldRemind(r)).toBe(true);
  });
  it('stays dismissed until another full interval passes', () => {
    let r = dismissReminder(trackFocus({ after: 1 }, timer(60), 1000));
    expect(shouldRemind(r)).toBe(false);
    expect(shouldRemind(trackFocus(r, timer(119), 2000))).toBe(false);
    expect(shouldRemind(trackFocus(r, timer(120), 3000))).toBe(true);
  });
  it('resets after a break or a long pause, but not a short pause', () => {
    const r = trackFocus(start, timer(600), 0);
    expect(trackFocus(r, timer(0, { mode: 'break' }), 1).focused).toBe(0);
    expect(trackFocus(r, timer(600, { run: false }), 60_000).focused).toBe(600);
    expect(trackFocus(r, timer(600, { run: false }), 300_000).focused).toBe(0);
  });
  it('falls back to 50 minutes for invalid settings', () => {
    expect(normalizeReminder({ after: -3 }).after).toBe(50);
  });
});
