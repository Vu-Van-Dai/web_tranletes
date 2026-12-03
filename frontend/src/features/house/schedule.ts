import { useEffect, useState } from 'react';
import type { ChapterStatus, JobSummary } from '@/types/api';

/** Current time, refreshed every `everyMs` (keeps "must be in the future" checks honest while a dialog is open). */
export function useNow(everyMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export type IntervalUnit = 'minute' | 'hour' | 'day' | 'week';

export const intervalUnitLabel: Record<IntervalUnit, string> = { minute: 'phút', hour: 'giờ', day: 'ngày', week: 'tuần' };

/** A release series: the first chapters go out at `start`, then `perSlot` more every `every` `unit`. */
export interface Series {
  /** `<input type="datetime-local">` value, in the browser's time zone. */
  start: string;
  every: number;
  unit: IntervalUnit;
  perSlot: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Date → `<input type="datetime-local">` value in the browser's time zone. */
export function toLocalInput(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `<input type="datetime-local">` value (browser time zone) → Date, or null when empty/invalid. */
export function fromLocalInput(value: string): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The next whole hour at least 30 minutes away: a sensible first suggestion. */
export function defaultStart(now = new Date()): string {
  const d = new Date(now.getTime() + 30 * 60_000);
  if (d.getMinutes() || d.getSeconds() || d.getMilliseconds()) d.setHours(d.getHours() + 1, 0, 0, 0);
  return toLocalInput(d);
}

export const defaultSeries = (): Series => ({ start: defaultStart(), every: 1, unit: 'day', perSlot: 1 });

/** Adds whole days/weeks on the calendar (keeps the wall-clock time across DST changes). */
function addInterval(start: Date, amount: number, unit: IntervalUnit): Date {
  const d = new Date(start.getTime());
  if (unit === 'minute') d.setMinutes(d.getMinutes() + amount);
  else if (unit === 'hour') d.setHours(d.getHours() + amount);
  else d.setDate(d.getDate() + amount * (unit === 'week' ? 7 : 1));
  return d;
}

/** Publish times for `count` chapters (already in release order), or null if the series is incomplete. */
export function planSeries(count: number, series: Series): Date[] | null {
  const start = fromLocalInput(series.start);
  const every = Math.floor(series.every);
  const perSlot = Math.floor(series.perSlot);
  if (!start || !(every >= 1) || !(perSlot >= 1)) return null;
  return Array.from({ length: count }, (_, i) => addInterval(start, Math.floor(i / perSlot) * every, series.unit));
}

/** Problem with a series, in Vietnamese, or null when it can be used. */
export function seriesProblem(series: Series, now: Date): string | null {
  const start = fromLocalInput(series.start);
  if (!start) return 'Chọn thời điểm đăng chương đầu tiên.';
  if (start.getTime() <= now.getTime()) return 'Thời điểm bắt đầu phải ở tương lai.';
  if (!(Math.floor(series.every) >= 1)) return 'Khoảng cách phải từ 1 trở lên.';
  if (!(Math.floor(series.perSlot) >= 1)) return 'Số chương mỗi lần phải từ 1 trở lên.';
  return null;
}

/** Mirrors the server rule: something is (or will be) left to publish. */
export function canSchedule(ch: { status: ChapterStatus; readyVersion: number | null; latestJob: Pick<JobSummary, 'status'> | null }): boolean {
  return ch.status !== 'published' || ch.readyVersion !== null || ch.latestJob?.status === 'queued' || ch.latestJob?.status === 'running';
}
