import { describe, expect, it } from 'vitest';
import { canSchedule, defaultStart, fromLocalInput, planSeries, seriesProblem, toLocalInput, type Series } from '../../src/features/house/schedule';

const series = (patch: Partial<Series> = {}): Series => ({ start: '2026-12-05T20:00', every: 1, unit: 'day', perSlot: 1, ...patch });

describe('release series', () => {
  it('round-trips datetime-local values in the browser time zone', () => {
    const d = new Date(2026, 11, 5, 20, 30);
    expect(toLocalInput(d)).toBe('2026-12-05T20:30');
    expect(fromLocalInput('2026-12-05T20:30')?.getTime()).toBe(d.getTime());
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('nonsense')).toBeNull();
  });

  it('spaces chapters by the interval, in order', () => {
    const times = planSeries(3, series())!.map(toLocalInput);
    expect(times).toEqual(['2026-12-05T20:00', '2026-12-06T20:00', '2026-12-07T20:00']);
    expect(planSeries(3, series({ every: 90, unit: 'minute' }))!.map(toLocalInput)).toEqual(['2026-12-05T20:00', '2026-12-05T21:30', '2026-12-05T23:00']);
    expect(planSeries(2, series({ every: 2, unit: 'week' }))!.map(toLocalInput)).toEqual(['2026-12-05T20:00', '2026-12-19T20:00']);
  });

  it('releases several chapters per slot', () => {
    const times = planSeries(5, series({ every: 12, unit: 'hour', perSlot: 2 }))!.map(toLocalInput);
    expect(times).toEqual(['2026-12-05T20:00', '2026-12-05T20:00', '2026-12-06T08:00', '2026-12-06T08:00', '2026-12-06T20:00']);
  });

  it('rejects incomplete or past series', () => {
    const now = new Date(2026, 11, 3, 12, 0);
    expect(planSeries(2, series({ start: '' }))).toBeNull();
    expect(planSeries(2, series({ every: 0 }))).toBeNull();
    expect(seriesProblem(series(), now)).toBeNull();
    expect(seriesProblem(series({ start: '2026-12-01T08:00' }), now)).toMatch(/tương lai/);
    expect(seriesProblem(series({ perSlot: 0 }), now)).not.toBeNull();
  });

  it('suggests the next whole hour at least 30 minutes away', () => {
    expect(defaultStart(new Date(2026, 11, 3, 12, 10))).toBe('2026-12-03T13:00');
    expect(defaultStart(new Date(2026, 11, 3, 12, 45))).toBe('2026-12-03T14:00');
    expect(defaultStart(new Date(2026, 11, 3, 12, 30))).toBe('2026-12-03T13:00');
  });

  it('only offers chapters that still have something to publish', () => {
    expect(canSchedule({ status: 'draft', readyVersion: null, latestJob: null })).toBe(true);
    expect(canSchedule({ status: 'published', readyVersion: null, latestJob: null })).toBe(false);
    expect(canSchedule({ status: 'published', readyVersion: 2, latestJob: null })).toBe(true);
    expect(canSchedule({ status: 'published', readyVersion: null, latestJob: { status: 'running' } })).toBe(true);
  });
});
