import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import html from '../index.html?raw';

let listeners = [];
function cleanup() {
  for (const [target, spy] of listeners) {
    for (const args of spy.mock.calls) target.removeEventListener(...args);
    spy.mockRestore();
  }
  listeners = [];
  vi.clearAllTimers();
  document.body.replaceChildren();
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({ matches: true, addListener() {}, removeListener() {} }));
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('generates an editable energy-aware fallback plan, saves it to My tasks, and keeps manual planning working', async () => {
  vi.resetModules();
  localStorage.setItem('sprout.v1', JSON.stringify({ energy: 'okay', subs: ['Maths'] }));
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  window.location.hash = '#/plan';
  listeners = [window, document].map(target => [target, vi.spyOn(target, 'addEventListener')]);
  await import('../src/main.js');
  vi.advanceTimersByTime(50);

  // Existing manual add-task form remains available
  expect(document.querySelector('form[data-a="single"]')).toBeTruthy();

  // Open AI planner and verify inline validation on empty goals
  const details = document.querySelector('#ai-planner');
  details.open = true;
  document.querySelector('form[data-a="ai-generate"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  expect(document.querySelector('#ai-error').textContent).toContain('study goal');

  // Fill requirements and generate fallback plan
  const goals = document.querySelector('#ai-goals');
  goals.value = 'Revise integration and practice exam questions';
  goals.dispatchEvent(new Event('input', { bubbles: true }));

  const hours = document.querySelector('#ai-hours');
  hours.value = '1.5';
  hours.dispatchEvent(new Event('input', { bubbles: true }));

  document.querySelector('form[data-a="ai-generate"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(100);

  const draft = document.querySelector('#ai-draft');
  expect(draft).toBeTruthy();
  expect(draft.textContent).toContain('Local smart fallback');

  // Edit first generated item title before saving
  const firstTitle = draft.querySelector('input[data-ai-edit="t"][data-i="0"]');
  firstTitle.value = 'Solve 3 integration problems';
  firstTitle.dispatchEvent(new Event('change', { bubbles: true }));

  // Uncheck any remaining items beyond the first so we save 1 known task
  const checkboxes = draft.querySelectorAll('input[data-ai-edit="included"]');
  for (let i = 1; i < checkboxes.length; i += 1) {
    checkboxes[i].checked = false;
    checkboxes[i].dispatchEvent(new Event('change', { bubbles: true }));
  }

  document.querySelector('#ai-save-btn').click();
  const saved = JSON.parse(localStorage.getItem('sprout.v1'));
  expect(saved.tasks).toHaveLength(1);
  expect(saved.tasks[0]).toMatchObject({ t: 'Solve 3 integration problems', s: 'Maths', done: false });
});
