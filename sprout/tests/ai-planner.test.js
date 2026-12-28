import { describe, expect, it, vi } from 'vitest';
import {
  generateFallbackPlan,
  generateStudyPlan,
  normalizePlanItems,
  planItemsToTasks,
  sortSubjectsByUrgency,
  validatePlanEndpoint,
  validateRequirements,
} from '../src/ai-planner.js';

const today = '2026-12-28';

describe('AI-assisted study planner logic', () => {
  it('validates endpoint URLs and rejects unsafe or credential-bearing URLs', () => {
    expect(validatePlanEndpoint('')).toBeNull();
    expect(validatePlanEndpoint('/api/study-plan')).toBe('/api/study-plan');
    expect(validatePlanEndpoint('https://api.example.com/plan')).toBe('https://api.example.com/plan');
    expect(validatePlanEndpoint('http://localhost:8787/plan')).toBe('http://localhost:8787/plan');
    expect(validatePlanEndpoint('http://insecure.example.com/plan')).toBeNull();
    expect(validatePlanEndpoint('https://user:secret@api.example.com/plan')).toBeNull();
    expect(validatePlanEndpoint('javascript:alert(1)')).toBeNull();
    expect(validatePlanEndpoint('//evil.example.com/plan')).toBeNull();
  });

  it('validates study requirements with field-specific errors', () => {
    expect(validateRequirements({ goals: '', availableHours: 2, subjects: [{ name: 'Maths' }] }, today))
      .toMatchObject({ field: 'goals', value: null });
    expect(validateRequirements({ goals: 'Exam prep', availableHours: 0, subjects: [{ name: 'Maths' }] }, today))
      .toMatchObject({ field: 'availableHours', value: null });
    expect(validateRequirements({ goals: 'Exam prep', availableHours: 13, subjects: [{ name: 'Maths' }] }, today))
      .toMatchObject({ field: 'availableHours', value: null });
    expect(validateRequirements({ goals: 'Exam prep', availableHours: 2, subjects: [] }, today))
      .toMatchObject({ field: 'subject', value: null });
    expect(validateRequirements({
      goals: 'Exam prep',
      availableHours: 2,
      subjects: [{ name: 'Maths', priority: 'high', deadline: '2027-02-29' }],
    }, today)).toMatchObject({ field: 'deadline', value: null });

    const ok = validateRequirements({
      goals: 'Finish chapter 4',
      availableHours: 2,
      energy: 'low',
      subjects: [{ name: 'Biology', priority: 'high', deadline: '2026-12-29' }],
    }, today);
    expect(ok.error).toBeNull();
    expect(ok.value).toMatchObject({
      goals: 'Finish chapter 4',
      availableHours: 2,
      energy: 'low',
      today,
    });
  });

  it('sorts subjects by deadline urgency then priority', () => {
    const sorted = sortSubjectsByUrgency([
      { name: 'Art', priority: 'low', deadline: null },
      { name: 'Maths', priority: 'high', deadline: '2026-12-30' },
      { name: 'History', priority: 'low', deadline: '2026-12-27' },
      { name: 'Physics', priority: 'medium', deadline: '2026-12-28' },
    ], today);
    expect(sorted.map(s => s.name)).toEqual(['History', 'Physics', 'Maths', 'Art']);
  });

  it('adapts fallback plans to energy preferences and never exceeds available minutes', () => {
    const base = {
      goals: 'Prepare for midterms',
      availableHours: 2,
      today,
      subjects: [
        { name: 'Maths', priority: 'high', deadline: '2026-12-29' },
        { name: 'Biology', priority: 'medium', deadline: null },
      ],
    };
    const lowPlan = generateFallbackPlan({ ...base, energy: 'low' });
    const greatPlan = generateFallbackPlan({ ...base, energy: 'great' });

    expect(lowPlan.source).toBe('fallback');
    expect(lowPlan.totalMinutes).toBeLessThanOrEqual(120);
    expect(greatPlan.totalMinutes).toBeLessThanOrEqual(120);
    expect(lowPlan.totalMinutes).toBeLessThan(greatPlan.totalMinutes);
    expect(lowPlan.items.length).toBeLessThanOrEqual(3);
    expect(lowPlan.items[0].s).toBe('Maths');
  });

  it('enforces time budget constraints when normalizing AI responses', () => {
    const normalized = normalizePlanItems([
      { title: 'Review calculus', subject: 'Maths', minutes: 45, priority: 'high' },
      { title: 'Write outline', subject: 'History', minutes: 40, priority: 'medium' },
      { title: 'Extra drill', subject: 'Physics', minutes: 30, priority: 'low' },
    ], 60);
    expect(normalized).toHaveLength(2);
    expect(normalized[0].m).toBe(45);
    expect(normalized[1].m).toBe(15);
  });

  it('uses configured AI proxy without client credentials and respects constraints', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        summary: 'Targeted 1-hour plan',
        items: [
          { title: 'Solve 5 integrals', subject: 'Maths', minutes: 40, priority: 'high', deadline: '2026-12-29' },
          { title: 'Skim biology summary', subject: 'Biology', minutes: 35, priority: 'low' },
        ],
      }),
    }));

    const plan = await generateStudyPlan({
      goals: 'Prepare for quizzes',
      availableHours: 1,
      energy: 'okay',
      today,
      subjects: [
        { name: 'Maths', priority: 'high', deadline: '2026-12-29' },
        { name: 'Biology', priority: 'low', deadline: null },
      ],
    }, { endpoint: '/api/study-plan', fetchImpl: fetchMock });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(init.headers.Authorization).toBeUndefined();
    expect(plan.source).toBe('ai');
    expect(plan.totalMinutes).toBe(60);
    expect(plan.items[1].m).toBe(20);
  });

  it('falls back gracefully on network failure, HTTP error, timeout, or invalid JSON', async () => {
    const req = {
      goals: 'Review notes',
      availableHours: 1,
      energy: 'okay',
      today,
      subjects: [{ name: 'CS', priority: 'high', deadline: null }],
    };

    const httpErr = await generateStudyPlan(req, {
      endpoint: '/api/study-plan',
      fetchImpl: vi.fn(async () => ({ ok: false, status: 503 })),
    });
    expect(httpErr).toMatchObject({ source: 'fallback', reason: 'unavailable' });

    const abortErr = new Error('aborted');
    abortErr.name = 'AbortError';
    const timedOut = await generateStudyPlan(req, {
      endpoint: '/api/study-plan',
      fetchImpl: vi.fn(async () => { throw abortErr; }),
    });
    expect(timedOut).toMatchObject({ source: 'fallback', reason: 'timeout' });

    const badJson = await generateStudyPlan(req, {
      endpoint: '/api/study-plan',
      fetchImpl: vi.fn(async () => ({ ok: true, json: async () => ({ nope: true }) })),
    });
    expect(badJson).toMatchObject({ source: 'fallback', reason: 'invalid-response' });

    const noEndpoint = await generateStudyPlan(req, { endpoint: '' });
    expect(noEndpoint).toMatchObject({ source: 'fallback', reason: 'unconfigured' });
  });

  it('converts only included edited draft items into standard Sprout tasks', () => {
    const tasks = planItemsToTasks([
      { t: 'Practice proofs', s: 'Maths', m: 30, tiny: 'Try #1', priority: 'high', deadline: '2026-12-29', included: true },
      { t: 'Skipped item', s: 'Art', m: 15, tiny: 'Skip', priority: 'low', deadline: null, included: false },
    ], () => 100);
    expect(tasks).toEqual([
      { id: 100, t: 'Practice proofs', s: 'Maths', m: 30, tiny: 'Try #1', done: false, priority: 'high', deadline: '2026-12-29' },
    ]);
  });
});
