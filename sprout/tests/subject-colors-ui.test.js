import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import html from '../index.html?raw';
import { STORAGE_KEY } from '../src/storage.js';

const $ = selector => document.querySelector(selector);
const state = () => JSON.parse(localStorage.getItem(STORAGE_KEY));
const picker = subject => $(`[data-subject-color="${subject}"]`);
const hex = subject => $(`[data-subject-hex="${subject}"]`);

const tasks = [
  { id: 1, t: 'Read biology', s: 'Biology',
    tiny: 'Read one page', m: 25, done: false },
  { id: 2, t: 'Practise maths', s: 'Maths',
    tiny: 'Solve one question', m: 25, done: false },
];

const change = (input, value) => {
  input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
};

const go = page => {
  history.replaceState(null, '', '#/' + page);
  window.dispatchEvent(new Event('hashchange'));
};

const colors = () => [...document.querySelectorAll('.subject-dot')]
  .map(dot => dot.style.getPropertyValue('--subject-color').trim());

let listeners = [];

function cleanup() {
  for (const [target, spy] of listeners) {
    for (const args of spy.mock.calls) {
      target.removeEventListener(...args);
    }
    spy.mockRestore();
  }
  listeners = [];
  vi.clearAllTimers();
  document.body.replaceChildren();
}

async function mount(saved) {
  cleanup();
  vi.resetModules();

  if (saved) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  }

  document.body.innerHTML =
    new DOMParser().parseFromString(html, 'text/html').body.innerHTML;

  history.replaceState(null, '', '#/plan');

  listeners = [window, document].map(target => [
    target, vi.spyOn(target, 'addEventListener'),
  ]);

  await import('../src/main.js');
  await vi.advanceTimersByTimeAsync(401);
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('assigns distinct valid default colors to subjects', async () => {
  await mount({ tasks, energy: 'great' });

  expect(picker('biology').value).toMatch(/^#[0-9a-f]{6}$/i);
  expect(picker('maths').value).toMatch(/^#[0-9a-f]{6}$/i);
  expect(picker('biology').value).not.toBe(picker('maths').value);
});

it('preserves default colors across reloads', async () => {
  await mount({ tasks, energy: 'great' });

  const original = picker('biology').value;

  await mount();

  expect(picker('biology').value).toBe(original);
});

it('updates and persists a custom picker color', async () => {
  await mount({ tasks, energy: 'great' });

  change(picker('biology'), '#e63946');

  expect(state().subjectColors.biology).toBe('#e63946');
  expect(hex('biology').value).toBe('#e63946');
  expect(colors()).toContain('#e63946');

  await mount();

  expect(picker('biology').value).toBe('#e63946');
});

it('supports valid HEX input and rejects invalid input', async () => {
  await mount({ tasks, energy: 'great' });

  change(hex('biology'), '#2563eb');

  expect(picker('biology').value).toBe('#2563eb');
  expect(state().subjectColors.biology).toBe('#2563eb');

  change(hex('biology'), '#zzzzzz');

  expect(hex('biology').getAttribute('aria-invalid')).toBe('true');
  expect($('.subject-color-error')).not.toBeNull();
  expect(state().subjectColors.biology).toBe('#2563eb');

  change(hex('biology'), '#38845b');

  expect(hex('biology').hasAttribute('aria-invalid')).toBe(false);
  expect($('.subject-color-error')).toBeNull();
  expect(state().subjectColors.biology).toBe('#38845b');
});

it('restores default colors using the reset button', async () => {
  await mount({ tasks, energy: 'great' });

  const original = picker('biology').value;

  change(picker('biology'), '#123456');
  $('#reset-subject-colors').click();

  expect(picker('biology').value).toBe(original);
  expect(hex('biology').value).toBe(original);
  expect(state().subjectColors.biology).toBe(original);
});

it('preserves custom colors when a new subject is added', async () => {
  await mount({
    tasks,
    energy: 'great',
    subjectColors: { biology: '#e63946' },
  });

  const saved = state();

  saved.tasks.push({
    id: 3, t: 'Read physics', s: 'Physics',
    tiny: 'Read one page', m: 25, done: false,
  });

  await mount(saved);

  expect(picker('biology').value).toBe('#e63946');
  expect(picker('physics').value).toMatch(/^#[0-9a-f]{6}$/i);
  expect(picker('physics').value).not.toBe('#e63946');
});

it('shows the same custom color in My Tasks and Today', async () => {
  await mount({
    tasks,
    energy: 'great',
    subjectColors: { biology: '#e63946' },
  });

  expect(colors()).toContain('#e63946');

  go('today');

  expect(colors()).toContain('#e63946');
});