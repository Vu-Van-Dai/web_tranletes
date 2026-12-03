import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CalendarClock, CalendarX2 } from 'lucide-react';
import { Badge, Button, Field, Input, Modal, Select, useToast } from '@/components/ui';
import { houseApi } from '@/services/api';
import type { HouseChapterDetail, HouseChapterItem } from '@/types/api';
import { chapterLabel, cn, formatDateTime } from '@/utils/format';
import { canSchedule, defaultSeries, defaultStart, fromLocalInput, intervalUnitLabel, planSeries, seriesProblem, toLocalInput, useNow, type IntervalUnit, type Series } from './schedule';

/** "Hẹn đăng 20:00 05/12/2026", or the reason the last scheduled publish was dropped. */
export function ScheduleBadge({ at, error }: { at: string | null; error?: string | null }) {
  if (at) {
    return (
      <Badge tone="accent" data-testid="schedule-badge">
        <CalendarClock className="mr-1 inline h-3 w-3" aria-hidden />Hẹn đăng {formatDateTime(at)}
      </Badge>
    );
  }
  if (error) return <Badge tone="danger" title={error}>Hẹn giờ lỗi</Badge>;
  return null;
}

/** Start / interval / chapters-per-release controls of a release series. */
export function SeriesFields({ value, onChange, disabled }: { value: Series; onChange: (s: Series) => void; disabled?: boolean }) {
  const now = useNow();
  const set = (patch: Partial<Series>) => onChange({ ...value, ...patch });
  return (
    <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr_1fr]">
      <Field label="Đăng chương đầu lúc" required>
        {(id) => <Input id={id} type="datetime-local" value={value.start} min={toLocalInput(now)} disabled={disabled} onChange={(e) => set({ start: e.target.value })} data-testid="series-start" />}
      </Field>
      <Field label="Sau đó, cứ mỗi">
        {(id) => (
          <div className="flex gap-2">
            <Input id={id} type="number" min={1} step={1} value={value.every} disabled={disabled} className="w-20" onChange={(e) => set({ every: Number(e.target.value) })} />
            <Select aria-label="Đơn vị" value={value.unit} disabled={disabled} onChange={(e) => set({ unit: e.target.value as IntervalUnit })}>
              {Object.entries(intervalUnitLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </div>
        )}
      </Field>
      <Field label="Đăng mỗi lần">
        {(id) => (
          <div className="flex items-center gap-2">
            <Input id={id} type="number" min={1} step={1} value={value.perSlot} disabled={disabled} className="w-20" onChange={(e) => set({ perSlot: Number(e.target.value) })} />
            <span className="text-sm text-muted">chương</span>
          </div>
        )}
      </Field>
    </div>
  );
}

/** Sets, changes or cancels the automatic publish time of one chapter. */
export function ScheduleChapterDialog({ chapter, onClose, onSaved }: { chapter: HouseChapterDetail; onClose: () => void; onSaved: (c: HouseChapterDetail) => void }) {
  const toast = useToast();
  const now = useNow();
  const [value, setValue] = useState(() => (chapter.scheduledPublishAt ? toLocalInput(new Date(chapter.scheduledPublishAt)) : defaultStart()));
  const at = fromLocalInput(value);
  const problem = !at ? 'Chọn thời điểm đăng.' : at.getTime() <= now.getTime() ? 'Thời điểm đăng phải ở tương lai.' : null;
  const save = useMutation({
    mutationFn: (publishAt: string | null) => houseApi.schedule(chapter.id, publishAt),
    onSuccess: (c, publishAt) => {
      toast.success(publishAt ? `Chương sẽ tự động đăng lúc ${formatDateTime(publishAt)}.` : 'Đã huỷ hẹn giờ đăng.');
      onSaved(c);
    },
    onError: (e) => toast.error(e),
  });
  const notProcessed = chapter.readyVersion === null;
  return (
    <Modal open onClose={onClose} title="Hẹn giờ đăng chương" size="sm"
      footer={
        <>
          {chapter.scheduledPublishAt && (
            <Button variant="ghost" className="mr-auto text-danger" icon={<CalendarX2 className="h-4 w-4" />} loading={save.isPending && save.variables === null} onClick={() => save.mutate(null)}>
              Huỷ hẹn
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>Đóng</Button>
          <Button icon={<CalendarClock className="h-4 w-4" />} disabled={!!problem} loading={save.isPending && save.variables !== null}
            onClick={() => at && save.mutate(at.toISOString())} data-testid="schedule-save">
            Lưu giờ đăng
          </Button>
        </>
      }>
      <div className="space-y-3">
        <Field label="Tự động đăng lúc" error={value ? problem ?? undefined : undefined} hint="Theo giờ trên máy của bạn.">
          {(id) => <Input id={id} type="datetime-local" value={value} min={toLocalInput(now)} onChange={(e) => setValue(e.target.value)} data-testid="schedule-at" />}
        </Field>
        <p className="text-xs text-muted">
          {notProcessed
            ? 'Chương chưa có bản xử lý xong. Nếu đến giờ mà vẫn chưa xong, chương sẽ được đăng ngay khi xử lý xong.'
            : `Bản v${chapter.readyVersion} sẽ được đăng${chapter.status === 'published' ? ' thay cho bản đang hiển thị' : ''}. Bạn không cần mở trang này lúc đó.`}
        </p>
      </div>
    </Modal>
  );
}

/**
 * Schedules many chapters of a comic as a release series (e.g. one chapter a day from tomorrow 20:00),
 * in chapter-number order, or clears their schedules.
 */
export function BulkScheduleDialog({ comicId, chapters, onClose, onSaved }: { comicId: string; chapters: HouseChapterItem[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const now = useNow();
  const candidates = useMemo(() => chapters.filter(canSchedule).sort((a, b) => a.number - b.number), [chapters]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(candidates.filter((c) => !c.scheduledPublishAt).map((c) => c.id)));
  const [series, setSeries] = useState<Series>(defaultSeries);
  const ordered = candidates.filter((c) => selected.has(c.id));
  const plan = planSeries(ordered.length, series);
  const planned = new Map(ordered.map((c, i) => [c.id, plan?.[i]]));
  const problem = ordered.length === 0 ? 'Chọn ít nhất một chương.' : seriesProblem(series, now);
  const allSelected = candidates.length > 0 && selected.size === candidates.length;

  const save = useMutation({
    mutationFn: (clear: boolean) => houseApi.scheduleMany(comicId, ordered.map((c) => ({ chapterId: c.id, publishAt: clear ? null : planned.get(c.id)!.toISOString() }))),
    onSuccess: (_, clear) => {
      toast.success(clear ? `Đã huỷ hẹn giờ ${ordered.length} chương.` : `Đã hẹn giờ đăng ${ordered.length} chương.`);
      onSaved();
    },
    onError: (e) => toast.error(e),
  });
  const toggle = (id: string) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  return (
    <Modal open size="lg" onClose={() => !save.isPending && onClose()} title="Hẹn giờ đăng nhiều chương"
      footer={
        <>
          <Button variant="ghost" className="mr-auto text-danger" icon={<CalendarX2 className="h-4 w-4" />} disabled={ordered.length === 0 || save.isPending}
            loading={save.isPending && save.variables === true} onClick={() => save.mutate(true)}>
            Huỷ hẹn {ordered.length || ''} chương
          </Button>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>Đóng</Button>
          <Button icon={<CalendarClock className="h-4 w-4" />} disabled={!!problem || save.isPending} loading={save.isPending && save.variables === false}
            onClick={() => save.mutate(false)} data-testid="bulk-schedule-save">
            Hẹn giờ {ordered.length} chương
          </Button>
        </>
      }>
      <div className="space-y-4" data-testid="bulk-schedule">
        <SeriesFields value={series} onChange={setSeries} disabled={save.isPending} />
        <p className={cn('text-xs', problem && ordered.length > 0 ? 'text-danger' : 'text-muted')}>
          {problem && ordered.length > 0 ? problem : 'Chương được đăng theo thứ tự số chương. Chương chưa xử lý xong khi đến giờ sẽ được đăng ngay khi xử lý xong. Không cần mở trang này lúc đăng.'}
        </p>
        {candidates.length === 0 ? (
          <p className="text-sm text-muted">Không có chương nào để hẹn giờ: mọi chương đều đã được đăng.</p>
        ) : (
          <>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted">Đã chọn {ordered.length}/{candidates.length} chương</span>
              <button type="button" className="link" onClick={() => setSelected(allSelected ? new Set() : new Set(candidates.map((c) => c.id)))}>
                {allSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
              </button>
            </div>
            <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-2xl border border-line">
              {candidates.map((c) => {
                const at = planned.get(c.id);
                return (
                  <li key={c.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-surface-2" data-testid="bulk-schedule-row">
                      <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={selected.has(c.id)} disabled={save.isPending} onChange={() => toggle(c.id)} />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{chapterLabel(c.number, c.title)}</span>
                      <span className="shrink-0 text-xs text-muted">
                        {selected.has(c.id)
                          ? at ? <span className="text-ink">→ {formatDateTime(at.toISOString())}</span> : '—'
                          : c.scheduledPublishAt ? `Đang hẹn ${formatDateTime(c.scheduledPublishAt)}` : 'Không hẹn giờ'}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}
