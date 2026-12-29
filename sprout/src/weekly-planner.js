import { calendar, nextOccurrence, occurrenceKey, rollover } from './recurrence.js';
import { deadlineInfo, taskPriority } from './prioritization.js';

const levels = ['low', 'okay', 'great'];
const priorities = ['high', 'medium', 'low'];
const urgency = ['overdue', 'today', 'soon', 'later'];
const validMinutes = n => Number.isInteger(n) && n >= 0 && n <= 1440;
const weekArray = value => Array.isArray(value) && value.length === 7;
const weekday = date => (date.getUTCDay() + 6) % 7;

export function normalizeAvailability(value) {
  if (!weekArray(value)) return Array(7).fill(0);
  return Array.from(value, n => validMinutes(n) ? n : 0);
}

function offset(date, days) {
  const result = new Date(date.getTime());
  result.setUTCDate(result.getUTCDate() + days);
  if (result.getUTCFullYear() > 9999) throw new RangeError('Week exceeds supported dates');
  return result.toISOString().slice(0, 10);
}

function energy(value) {
  const level = typeof value === 'string' && value.toLowerCase();
  return levels.includes(level) ? level : null;
}

function consensus(votes) {
  const counts = levels.map(level => votes.filter(vote => vote === level).length);
  const best = Math.max(...counts);
  return counts.indexOf(best) === counts.lastIndexOf(best) ? levels[counts.indexOf(best)] : null;
}

function historicalEnergy({ today, hist = [], focusHistory = [] }, date) {
  const start = offset(date, -28);
  const daily = new Map();
  function observe(key, value) {
    const level = energy(value);
    if (!level || !calendar(key) || key < start || key >= today) return;
    if (!daily.has(key)) daily.set(key, []);
    daily.get(key).push(level);
  }
  for (const row of hist) observe(row?.k, row?.e);
  const logged = new Set(daily.keys());
  for (const row of focusHistory) {
    // date is the recorded local day. completedAt is a UTC instant.
    if (row?.mode !== 'focus' || row.status !== 'completed' || logged.has(row.date)) continue;
    if (row.completedAt !== undefined && (typeof row.completedAt !== 'string' ||
        !Number.isFinite(Date.parse(row.completedAt)))) continue;
    observe(row.date, row.energy);
  }

  const votes = Array.from({ length: 7 }, () => []);
  for (const [key, entries] of daily) {
    const level = consensus(entries);
    if (level) votes[weekday(calendar(key))].push(level);
  }
  return votes.map(entries => entries.length >= 2 ? consensus(entries) : null);
}

function weekDays(input) {
  const date = calendar(input.today);
  if (!date) throw new RangeError('Expected a local YYYY-MM-DD date');
  if (!weekArray(input.availability) || !Array.from(input.availability).every(validMinutes))
    throw new RangeError('Expected seven integer capacities from 0 to 1440 minutes');
  const history = historicalEnergy(input, date);
  const current = input.energyDate === input.today ? energy(input.energy) : null;
  return input.availability.map((capacity, i) => ({
    date: offset(date, i - weekday(date)), capacity, minutes: 0,
    energy: energy(input.energyPreferences?.[i]) ?? (i === weekday(date) ? current : null) ?? history[i],
  }));
}

function candidates({ tasks, today, subjectPriorities = [], occurrenceHistory = [] }, sunday) {
  const subjects = new Map(subjectPriorities);
  const completed = new Set(occurrenceHistory.map(row => row?.key));
  const rows = new Map();
  const seen = new Set();
  tasks.forEach((source, index) => {
    if (!Number.isSafeInteger(source?.id) || seen.has(source.id)) return;
    const repeat = source.recurrence != null;
    if (repeat && !occurrenceKey(source)) return;
    seen.add(source.id);
    let task = repeat ? rollover(source, today) : source;
    const key = repeat ? 'occ:' + occurrenceKey(task) : 'task:' + task.id;
    if (task.done) {
      // Keep a dormant slot for undo. Only a confirmed successor can use capacity.
      rows.set(key, null);
      if (!repeat || task.completedOn !== today || !task.nextScheduledFor ||
          task.nextScheduledFor !== nextOccurrence(task.recurrence, task.scheduledFor, today)) return;
      task = { ...task, scheduledFor: task.nextScheduledFor, deadline: null, done: false };
    }
    const occurrence = repeat ? occurrenceKey(task) : null;
    if (repeat && (task.scheduledFor > sunday || completed.has(occurrence))) return;
    const identity = repeat ? 'occ:' + occurrence : key;
    const minutes = Number.isSafeInteger(task.m) && task.m > 0 ? task.m : 25;
    rows.set(identity, {
      key: identity, index, minutes, start: repeat ? task.scheduledFor : today,
      ...deadlineInfo(task, today),
      priority: priorities.indexOf(taskPriority(task)),
      subject: priorities.indexOf(taskPriority({ priority: subjects.get(task.s) })),
      preferred: minutes <= 10 ? 'low' : minutes <= 25 ? 'okay' : 'great',
    });
  });
  return rows;
}

function compare(a, b) {
  return urgency.indexOf(a.urgency) - urgency.indexOf(b.urgency) ||
    a.priority - b.priority || a.subject - b.subject ||
    (a.days === b.days ? 0 : a.days - b.days) ||
    b.minutes - a.minutes || a.index - b.index ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

function violation(item, day, today) {
  if (!day) return 'outside-week';
  if (day.date < today) return 'elapsed';
  if (day.date < item.start) return 'before-occurrence';
  if (!day.capacity) return 'unavailable';
  if (item.deadline && item.days >= 0 && day.date > item.deadline) return 'deadline';
  if (day.minutes + item.minutes > day.capacity) return 'capacity';
  return null;
}

function chooseDay(item, days, today) {
  let best = null;
  let bestCost = 0;
  let reason = 'no-eligible-day';
  for (const day of days) {
    const problem = violation(item, day, today);
    if (problem === 'deadline') {
      if (day.minutes + item.minutes <= day.capacity) reason = 'deadline';
    } else if (problem === 'capacity') {
      if (item.minutes <= day.capacity) reason = 'capacity';
      else if (reason === 'no-eligible-day') reason = 'too-large';
    } else if (!problem) {
      if (item.days < 0) return { day };
      // Scale (projected utilization + 0.25 for mismatch) by four.
      // Compare fractions exactly so the first date wins ties.
      const penalty = day.energy && day.energy !== item.preferred ? day.capacity : 0;
      const cost = 4 * (day.minutes + item.minutes) + penalty;
      if (!best || cost * best.capacity < bestCost * day.capacity) {
        best = day;
        bestCost = cost;
      }
    }
  }
  return best ? { day: best } : { reason };
}

export function planWeek(input) {
  const days = weekDays(input);
  const pending = candidates(input, days[6].date);
  const excluded = [...new Set(input.excluded)].filter(key => pending.delete(key));
  const pins = [], assignments = [], conflicts = [], unscheduled = [];
  function place(item, day) {
    day.minutes += item.minutes;
    assignments.push({ key: item.key, date: day.date });
  }

  for (const pin of input.pins ?? []) {
    const item = pending.get(pin?.key);
    if (!pending.delete(pin?.key)) continue;
    const { key, date } = pin;
    pins.push({ key, date });
    if (!item) continue;
    const day = days.find(d => d.date === date);
    const reason = violation(item, day, input.today);
    if (reason) conflicts.push({ key, date, reason });
    else place(item, day);
  }

  for (const item of [...pending.values()].filter(Boolean).sort(compare)) {
    const { day, reason } = chooseDay(item, days, input.today);
    if (day) place(item, day);
    else unscheduled.push({ key: item.key, reason });
  }
  // Stable date ordering preserves the user's within-day pin order.
  assignments.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  return { days, assignments, unscheduled, conflicts, pins, excluded };
}
