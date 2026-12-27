import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { loadState, saveState, STORAGE_KEY } from '../src/storage.js';

const defaults = {
  set: { theme: 'auto', size: 16 },
  energy: null,
  tasks: [],
  subjectColors: {},
};

describe('subject color persistence', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('uses empty defaults when subject colors are missing', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      energy: 'okay',
    }));

    expect(loadState(localStorage, defaults).subjectColors)
      .toEqual({});
  });

  it('persists custom subject colors across reloads', () => {
    const state = {
      ...defaults,
      subjectColors: {
        biology: '#e63946',
        maths: '#2563eb',
      },
    };

    expect(saveState(localStorage, state)).toBe(true);
    expect(loadState(localStorage, defaults).subjectColors)
      .toEqual(state.subjectColors);
  });

  it('rejects invalid color values and empty subject names', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      subjectColors: {
        biology: '#e63946',
        maths: '#zzzzzz',
        physics: 'red',
        history: null,
        english: 123,
        chemistry: '#123',
        '': '#ffffff',
      },
    }));

    expect(loadState(localStorage, defaults).subjectColors)
      .toEqual({ biology: '#e63946' });
  });

  it('normalizes subject names and HEX colors', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      subjectColors: {
        ' Biology ': '#E63946',
        'MATHS': '#2563EB',
      },
    }));

    expect(loadState(localStorage, defaults).subjectColors)
      .toEqual({
        biology: '#e63946',
        maths: '#2563eb',
      });
  });

  it('recovers from malformed subject color storage', () => {
    for (const value of [null, [], 'invalid', 123, true]) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        subjectColors: value,
      }));

      expect(loadState(localStorage, defaults).subjectColors)
        .toEqual({});
    }
  });

  it('preserves existing tasks and settings with custom colors', () => {
    const state = {
      ...defaults,
      energy: 'great',
      set: { theme: 'dark', size: 20 },
      tasks: [{
        id: 1,
        t: 'Read chapter',
        s: 'Biology',
        done: false,
      }],
      subjectColors: {
        biology: '#e63946',
      },
    };

    expect(saveState(localStorage, state)).toBe(true);
    expect(loadState(localStorage, defaults)).toEqual(state);
  });
});