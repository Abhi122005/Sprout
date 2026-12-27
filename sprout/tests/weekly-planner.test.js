import { describe, expect, it } from 'vitest';
import {
  completeOccurrence, occurrenceKey, removeSchedule, rollover, scheduleTask, undoCompletion,
} from '../src/recurrence.js';

// Resolve at test time so Vitest can collect every case before the engine exists.
const modulePath = '../src/weekly-planner.js';
const engine = () => import(/* @vite-ignore */ modulePath);
const mon = '2026-12-28', tue = '2026-12-29', wed = '2026-12-30', thu = '2026-12-31';
const fri = '2027-01-01', sat = '2027-01-02', sun = '2027-01-03';
const task = (id, fields = {}) => ({ id, s: 'Art', t: 'Read ' + id, m: 25, done: false, ...fields });
const capacity = (m = 0, t = 0, w = 0) => [m, t, w, 0, 0, 0, 0];
const entry = (key, date) => ({ key, date });
const one = (id, date) => entry('task:' + id, date);
const rows = result => result.assignments.map(({ key, date }) => entry(key, date));
const input = (tasks, fields = {}) => ({
  today: mon, tasks, availability: capacity(60, 60), ...fields,
});
async function plan(tasks, fields) {
  const { planWeek } = await engine();
  return planWeek(input(tasks, fields));
}

describe('local week and availability', () => {
  it.each([
    [sun, mon, sun],
    ['2028-02-29', '2028-02-28', '2028-03-05'],
    ['2026-03-08', '2026-03-02', '2026-03-08'],
    ['2026-11-01', '2026-10-26', '2026-11-01'],
  ])('includes the seven civil dates around %s even without tasks', async (today, start, end) => {
    const result = await plan([], { today });
    expect(new Set(result.days.map(day => day.date)).size).toBe(7);
    expect(result.days).toHaveLength(7);
    expect(result.days[0].date).toBe(start);
    expect(result.days[6].date).toBe(end);
    expect(result.days.map(day => day.date)).toContain(today);
    expect(result.assignments).toEqual([]);
    expect(result.unscheduled).toEqual([]);
  });

  it('retains elapsed days for display but only uses the rest of the week', async () => {
    const result = await plan([task(1)], { today: wed, availability: capacity(120, 120, 25) });
    expect(result.days.map(day => day.date)).toEqual([mon, tue, wed, thu, fri, sat, sun]);
    expect(rows(result)).toEqual([one(1, wed)]);
  });

  it.each(['2026-02-29', '2026-12-32', '12/28/2026'])('rejects invalid today %s', async today => {
    const { planWeek } = await engine();
    expect(() => planWeek(input([], { today }))).toThrow(RangeError);
  });

  it.each([
    [null], [[60]], [Array(8).fill(60)], [capacity(-1)], [capacity(1441)],
    [capacity(2.5)], [capacity('60')], [capacity(NaN)],
  ])('rejects malformed user availability %j', async availability => {
    const { planWeek } = await engine();
    expect(() => planWeek(input([], { availability }))).toThrow(RangeError);
  });

  it('recovers only valid persisted minutes without inventing available days', async () => {
    const { normalizeAvailability } = await engine();
    expect(normalizeAvailability(undefined)).toEqual(capacity());
    expect(normalizeAvailability([60])).toEqual(capacity());
    expect(normalizeAvailability([1440, 0, -1, '30', null, 20.5, 45]))
      .toEqual([1440, 0, 0, 0, 0, 0, 45]);
    expect((await plan([task(1)], { availability: capacity(1440) })).days[0].minutes).toBe(25);
  });
});

describe('selection, deadlines and whole-task placement', () => {
  const subjectPriorities = [['Math & <Art>', 'high'], ['__proto__', 'low']];
  it.each([
    ['urgency', { priority: 'high' }, { deadline: mon, priority: 'low' }],
    ['task priority', { s: 'Math & <Art>' }, { priority: 'high', s: '__proto__' }],
    ['subject priority', { deadline: tue }, { deadline: wed, s: 'Math & <Art>' }],
    ['unknown subject defaults to medium', { s: '__proto__' }, { s: '日本語' }],
    ['earlier deadline', { deadline: wed, m: 30 }, { deadline: tue }],
    ['longer estimate', {}, { m: 30 }],
  ])('gives the sole slot to the winner by %s', async (_, first, second) => {
    const result = await plan([task(1, first), task(2, second)], {
      availability: capacity(30), subjectPriorities,
    });
    expect(rows(result)).toEqual([one(2, mon)]);
    expect(result.unscheduled.map(item => item.key)).toEqual(['task:1']);
  });

  it('uses My Tasks order before identity and earlier dates on equal scores', async () => {
    const result = await plan([task(9), task(2)]);
    expect(rows(result)).toEqual([one(9, mon), one(2, tue)]);
  });

  it('takes the earliest feasible day for overdue work despite a better later score', async () => {
    const result = await plan([task(1, { deadline: '2026-12-27' })], {
      availability: capacity(10, 25, 120),
    });
    expect(rows(result)).toEqual([one(1, tue)]);
  });

  it.each([
    ['due today', mon, capacity(25, 100), mon],
    ['upcoming', tue, capacity(0, 25, 120), tue],
    ['outside week', '2027-01-12', capacity(0, 25, 120), wed],
  ])('respects deadline bounds for %s', async (_, deadline, availability, date) => {
    expect(rows(await plan([task(1, { deadline })], { availability }))).toEqual([one(1, date)]);
  });

  it.each([
    ['no-eligible-day', capacity(), {}, []],
    ['too-large', capacity(20, 20), {}, []],
    ['capacity', capacity(40), {}, [task(2, { priority: 'high' })]],
    ['deadline', capacity(0, 60), { deadline: mon }, []],
    ['deadline', capacity(15, 20, 60), { deadline: tue }, []],
  ])('explains %s without splitting or exceeding capacity (%j)', async (reason, availability, fields, others) => {
    const result = await plan([task(1, fields), ...others], { availability });
    expect(result.unscheduled).toMatchObject([{ key: 'task:1', reason }]);
    expect(rows(result)).toEqual(others.length ? [one(2, mon)] : []);
    result.days.forEach((day, i) => expect(day.minutes).toBeLessThanOrEqual(availability[i]));
  });

  it('balances projected fractions rather than raw minutes or current load', async () => {
    const result = await plan([task(1), task(2), task(3)], { availability: capacity(30, 90) });
    expect(rows(result)).toEqual([one(3, mon), one(1, tue), one(2, tue)]);
    expect(result.days.map(day => day.minutes)).toEqual(capacity(25, 50));
  });

  it.each([undefined, null, '60', NaN, 0, -10])('defaults invalid legacy estimate %s to 25', async m => {
    const result = await plan([task(1, { m })], { availability: capacity(24, 25) });
    expect(rows(result)).toEqual([one(1, tue)]);
    expect(result.days[1].minutes).toBe(25);
  });
});

describe('energy evidence', () => {
  const history = (k, e = 'Low') => ({ k, d: 'Mon', e, n: 10 });
  const focus = (date, energy, status = 'completed') => ({ date, energy, status, mode: 'focus' });
  const lowMondays = [history('2026-11-30'), history('2026-12-21')];

  it.each([
    ['two dates including day 28', { hist: lowMondays }, 'low'],
    ['outside window', { hist: [history('2026-11-23'), lowMondays[1]] }, null],
    ['one day repeated', { hist: [lowMondays[1], lowMondays[1]] }, null],
    ['invalid, future, today or demo', { hist: [history(), history('bad'), history(mon),
      history('2027-01-04'), history('2026-12-14', 'unknown'), lowMondays[1]] }, null],
    ['stale check-in', { energy: 'great', energyDate: '2026-12-27', hist: lowMondays }, 'low'],
    ['undated check-in', { energy: 'great' }, null],
    ['verified check-in', { hist: lowMondays, energy: 'great', energyDate: mon }, 'great'],
    ['explicit preference', { hist: lowMondays, energy: 'great', energyDate: mon,
      energyPreferences: ['okay', ...Array(6).fill('auto')] }, 'okay'],
    ['dated history takes precedence', { hist: lowMondays,
      focusHistory: [focus('2026-12-21', 'great')] }, 'low'],
    ['interrupted and cancelled', { hist: [lowMondays[0]], focusHistory: [
      focus('2026-12-21', 'low', 'interrupted'), focus('2026-12-14', 'low', 'cancelled')] }, null],
    ['two sessions on one date', { focusHistory: [
      focus('2026-12-21', 'low'), focus('2026-12-21', 'low')] }, null],
    ['completed focus supplements history', { hist: [lowMondays[0]],
      focusHistory: [focus('2026-12-21', 'low')] }, 'low'],
    ['tied weekday votes', { hist: [lowMondays[0], history('2026-12-21', 'Great')] }, null],
    ['same-date focus tie', { hist: [lowMondays[0]], focusHistory: [
      focus('2026-12-21', 'low'), focus('2026-12-21', 'great')] }, null],
    ['no energy in other activity', { completionHistory: [{ hour: 10, at: mon }],
      occurrenceHistory: [{ completedOn: mon }], focusHistory: [{ date: mon, durationMinutes: 60 }] }, null],
  ])('derives Monday preference from %s', async (_, fields, energy) => {
    const result = await plan([task(1, { m: 40 })], fields);
    expect(result.days[0].energy).toBe(energy);
    expect(rows(result)).toEqual([one(1, energy === 'low' || energy === 'okay' ? tue : mon)]);
  });

  it.each([[40, mon], [39, mon], [41, tue]])('applies the 0.25 penalty at Tuesday capacity %i', async (minutes, expected) => {
    // 30/60 + 0.25 = 0.75 on Monday. Tuesday has no penalty.
    const result = await plan([task(1, { m: 30 })], {
      availability: capacity(60, minutes), hist: lowMondays,
    });
    expect(rows(result)).toEqual([one(1, expected)]);
  });
});

describe('task identity and recurrence', () => {
  const daily = { frequency: 'daily' };
  const recurring = scheduleTask(task(7, { deadline: mon }), daily, mon);
  const current = entry('occ:7:' + mon, mon);
  const completed = completeOccurrence(recurring, [], mon, occurrenceKey(recurring));

  it.each([
    [daily, mon, mon],
    [{ frequency: 'weekly' }, tue, tue],
    [{ frequency: 'weekdays' }, '2026-12-26', mon],
    [{ frequency: 'custom', days: [3, 5] }, mon, wed],
  ])('uses only the actual %j occurrence, no projected copies', async (rule, start, date) => {
    const item = scheduleTask(task(7), rule, start);
    const result = await plan([item], { availability: Array(7).fill(25) });
    expect(rows(result)).toEqual([entry('occ:' + occurrenceKey(item), date)]);
    expect(result.days.reduce((sum, day) => sum + day.minutes, 0)).toBe(25);
  });

  it('keeps one missed occurrence without inventing a backlog', async () => {
    const late = scheduleTask(task(7), daily, '2026-12-20');
    expect(rows(await plan([late]))).toEqual([entry('occ:7:2026-12-20', mon)]);
  });

  it('omits completed one-offs, invalid recurrences and next-week work', async () => {
    const result = await plan([task(1, { done: true }), { ...recurring, scheduledFor: 'invalid' },
      scheduleTask(task(8), daily, '2027-01-04')]);
    expect(result.assignments).toEqual([]);
    expect(result.unscheduled).toEqual([]);
  });

  it('reserves a confirmed successor exactly once and retires the old pin after rollover', async () => {
    const fields = { occurrenceHistory: completed.history, pins: [current] };
    const next = entry('occ:7:' + tue, tue);
    const result = await plan([completed.task], fields);
    expect(rows(result)).toEqual([next]);
    expect(result.pins).toEqual([current]);
    const advanced = await plan([rollover(completed.task, tue)], { ...fields, today: tue });
    expect(rows(advanced)).toEqual([next]);
    expect(advanced.pins).toEqual([]);
  });

  it('undo restores the pinned occurrence and removes the superseded successor', async () => {
    const result = await plan([completed.task], { pins: [current], occurrenceHistory: completed.history });
    const undo = undoCompletion(completed.task, completed.history, mon, occurrenceKey(recurring));
    const restored = await plan([undo.task], { pins: result.pins, occurrenceHistory: undo.history });
    expect(rows(restored)).toEqual([current]);
    expect(restored.pins).toEqual([current]);
    expect(restored.conflicts).toEqual([]);
  });

  it.each([
    [scheduleTask(recurring, daily, tue), entry('occ:7:' + tue, tue)],
    [removeSchedule(recurring), one(7, mon)],
  ])('retiring a schedule key drops its obsolete references (%j)', async (item, expected) => {
    const result = await plan([item], { pins: [current] });
    expect(result.pins).toEqual([]);
    expect(rows(result)).toEqual([expected]);
  });
});

describe('manual intent and regeneration', () => {
  it('moves and reorders with ordered pins that survive generation', async () => {
    const tasks = [task(1), task(2), task(3)];
    const pins = [one(3, tue), one(1, tue)];
    const moved = await plan(tasks, { pins });
    expect(rows(moved)).toEqual([one(2, mon), ...pins]);
    expect(moved.pins).toEqual(pins);
    expect(await plan(tasks, { pins: moved.pins })).toEqual(moved);
    const reordered = await plan(tasks, { pins: [...pins].reverse() });
    expect(rows(reordered)).toEqual([one(2, mon), one(1, tue), one(3, tue)]);
  });

  it('removes, restores and resets manual intent without deleting a task', async () => {
    const tasks = [task(1)];
    const omitted = await plan(tasks, { excluded: ['task:1'], pins: [one(1, tue)] });
    expect(omitted.excluded).toEqual(['task:1']);
    expect(omitted.pins).toEqual([]);
    expect(omitted.assignments).toEqual([]);
    expect(omitted.unscheduled).toEqual([]);
    expect(rows(await plan(tasks, { excluded: [], pins: [one(1, tue)] }))).toEqual([one(1, tue)]);
    expect(rows(await plan(tasks))).toEqual([one(1, mon)]);
  });

  it.each([
    ['unavailable', task(1), tue, { availability: capacity(60) }],
    ['elapsed', task(1), mon, { today: tue }],
    ['outside-week', task(1), '2027-01-04', {}],
    ['capacity', task(1, { m: 65 }), tue, { availability: capacity(90, 60) }],
    ['deadline', task(1, { deadline: mon }), tue, {}],
    ['before-occurrence', scheduleTask(task(1), { frequency: 'daily' }, tue), mon, {}],
  ])('keeps a %s pin as a conflict without charging or moving it', async (reason, item, date, fields) => {
    const key = item.recurrence ? 'occ:' + occurrenceKey(item) : 'task:1';
    const pins = [entry(key, date)];
    const result = await plan([item], { ...fields, pins });
    expect(result.pins).toEqual(pins);
    expect(result.conflicts).toMatchObject([{ key, date, reason }]);
    expect(result.days.map(day => day.minutes)).toEqual(capacity());
    expect(result.assignments).toEqual([]);
    expect(result.unscheduled).toEqual([]);
  });

  it('honors the first pin when capacity shrinks and restores the other when it returns', async () => {
    const tasks = [task(1), task(2)];
    const pins = [one(2, tue), one(1, tue)];
    const result = await plan(tasks, { pins, availability: capacity(60, 30) });
    expect(rows(result)).toEqual([one(2, tue)]);
    expect(result.conflicts).toMatchObject([{ ...one(1, tue), reason: 'capacity' }]);
    expect(result.days[1].minutes).toBe(25);
    expect(rows(await plan(tasks, { pins: result.pins }))).toEqual(pins);
  });

  it('counts repeated input identities once, including recurring occurrences', async () => {
    const repeat = scheduleTask(task(2), { frequency: 'daily' }, mon);
    const result = await plan([task(1), task(1), repeat, { ...repeat }]);
    expect(rows(result)).toEqual([one(1, mon), entry('occ:2:' + mon, tue)]);
    expect(result.days.map(day => day.minutes)).toEqual(capacity(25, 25));
  });

  it('deduplicates references by first key and prunes deleted tasks', async () => {
    const result = await plan([task(1), task(2)], {
      pins: [one(1, tue), one(1, mon), one(3, mon)],
      excluded: ['task:2', 'task:2', 'task:4'],
    });
    expect(result.pins).toEqual([one(1, tue)]);
    expect(result.excluded).toEqual(['task:2']);
    expect(rows(result)).toEqual([one(1, tue)]);
    expect(result.days[1].minutes).toBe(25);
  });

  it('suspends a completed pin and rechecks its deadline on undo', async () => {
    const pins = [one(1, tue)];
    const done = await plan([task(1, { done: true })], { pins });
    expect(done.pins).toEqual(pins);
    expect(done.assignments).toEqual([]);
    expect(done.conflicts).toEqual([]);
    expect(rows(await plan([task(1)], { pins: done.pins }))).toEqual(pins);
    const changed = await plan([task(1, { deadline: mon })], { pins: done.pins });
    expect(changed.conflicts).toMatchObject([{ key: 'task:1', reason: 'deadline' }]);
  });

  it('does not mutate tasks, dates, recurrence, histories, manual or Today order', async () => {
    const { planWeek } = await engine();
    const source = input([task(2), scheduleTask(task(1), { frequency: 'daily' }, mon)], {
      pins: [one(2, tue)], recommendationOrder: ['2', '1:' + mon],
      hist: [], occurrenceHistory: [], completionHistory: [], focusHistory: [],
    });
    const original = structuredClone(source);
    const first = planWeek(source);
    expect(planWeek(source)).toEqual(first);
    expect(source).toEqual(original);
    expect(first.assignments).toEqual([entry('occ:1:' + mon, mon), one(2, tue)]);
  });
});

it('reproduces the seven-day plan and keeps a Friday move on regeneration', async () => {
  const tasks = [
    task(1, { s: 'Maths', m: 30, priority: 'high', deadline: '2026-12-27' }),
    task(2, { s: 'Biology', priority: 'high', deadline: tue }),
    task(3, { s: 'Physics', m: 45, priority: 'high', deadline: thu }),
    scheduleTask(task(4, { s: 'Biology', m: 20, deadline: fri }), { frequency: 'weekly' }, fri),
    task(5, { s: 'Maths', m: 60, deadline: sat }),
    task(6, { s: 'English', m: 10, priority: 'low' }),
    task(7, { s: 'Physics', m: 150, priority: 'high', deadline: sun }),
  ];
  const fields = {
    availability: [60, 30, 0, 90, 45, 120, 30],
    subjectPriorities: [['Maths', 'high'], ['Physics', 'low'], ['English', 'low']],
    energy: 'great', energyDate: mon,
    energyPreferences: ['auto', 'low', 'auto', 'auto', 'auto', 'great', 'auto'],
    hist: [
      ['2026-12-17', 'Great'], ['2026-12-24', 'Great'], ['2026-12-18', 'Okay'],
      ['2026-12-25', 'Okay'], ['2026-12-20', 'Low'], ['2026-12-27', 'Low'],
    ].map(([k, e]) => ({ k, e, n: 1 })),
  };
  const result = await plan(tasks, fields);
  expect(rows(result)).toEqual([one(1, mon), one(2, tue), one(3, thu),
    entry('occ:4:' + fri, fri), one(5, sat), one(6, sun)]);
  expect(result.days.map(day => day.minutes)).toEqual([30, 25, 0, 45, 20, 60, 10]);
  expect(result.unscheduled).toMatchObject([{ key: 'task:7', reason: 'too-large' }]);
  const moved = await plan(tasks, { ...fields, pins: [one(6, fri)] });
  expect(moved.days.map(day => day.minutes)).toEqual([30, 25, 0, 45, 30, 60, 0]);
  expect(rows(moved).filter(row => row.key === 'task:6')).toEqual([one(6, fri)]);
});
