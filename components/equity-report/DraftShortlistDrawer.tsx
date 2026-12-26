'use client';

import { useEffect, useMemo, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { buildResubmitRequest } from '@/lib/equityReportApi';
import { EditorialNote } from '@/components/equity-report/EditorialPrimitives';
import type {
  DraftShortlistItem,
  EquityReportBundle,
  KnobRegistryEntry,
} from '@/types/equityReport';

const SHORTLIST_STORAGE_KEY = 'algobrute.equityReport.shortlist.v1';

interface DraftShortlistDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bundle: EquityReportBundle;
  knobs: KnobRegistryEntry[];
  onResubmit: (
    payload: NonNullable<ReturnType<typeof buildResubmitRequest>['request']>,
  ) => Promise<string | void>;
  onAbandon: (lesson: string) => Promise<void>;
  paperTheme?: 'paper' | 'charcoal';
}

function loadShortlist(): DraftShortlistItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SHORTLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DraftShortlistItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function DraftShortlistDrawer({
  open,
  onOpenChange,
  bundle,
  knobs,
  onResubmit,
  onAbandon,
  paperTheme = 'paper',
}: DraftShortlistDrawerProps) {
  const defaultValues = useMemo(() => {
    const out: Record<string, string | number | boolean> = {};
    for (const k of knobs) {
      out[k.knob_id] = k.default_value;
    }
    return out;
  }, [knobs]);

  const [values, setValues] = useState<Record<string, string | number | boolean>>(defaultValues);
  const [label, setLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [blindHunt, setBlindHunt] = useState(false);
  const [shortlist, setShortlist] = useState<DraftShortlistItem[]>(() => loadShortlist());
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [abandonOpen, setAbandonOpen] = useState(false);
  const [abandonLesson, setAbandonLesson] = useState('');
  const [abandonSubmitting, setAbandonSubmitting] = useState(false);

  useEffect(() => {
    setValues(defaultValues);
    setStatusMessage(null);
    setErrorMessage(null);
  }, [defaultValues, bundle.summary.job_id]);

  const persistShortlist = (next: DraftShortlistItem[]) => {
    setShortlist(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(SHORTLIST_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota errors in private browsing.
      }
    }
  };

  const handleSaveToShortlist = () => {
    const validation = buildResubmitRequest({
      baseSummary: bundle.summary,
      basePassportId: bundle.passport?.passport_id ?? bundle.summary.passport_id,
      knobValues: values,
      blindHunt,
    });
    if (validation.errors.length > 0) {
      setErrorMessage(validation.errors.join(' '));
      return;
    }
    setErrorMessage(null);
    const entry: DraftShortlistItem = {
      id: `${bundle.summary.strategy_id}-${Date.now()}`,
      createdAt: new Date().toISOString(),
      label: label.trim() || `${bundle.summary.strategy_id} tweak`,
      baseStrategyId: bundle.summary.strategy_id,
      baseJobId: bundle.summary.job_id,
      basePassportId: bundle.passport?.passport_id ?? bundle.summary.passport_id,
      ticker: bundle.summary.ticker,
      knobValues: { ...values },
      blindHunt,
      notes: notes.trim(),
    };
    persistShortlist([entry, ...shortlist].slice(0, 20));
    setLabel('');
    setNotes('');
    setStatusMessage(`Saved "${entry.label}" to local Draft Shortlist.`);
  };

  const handleRemoveShortlist = (id: string) => {
    persistShortlist(shortlist.filter((item) => item.id !== id));
  };

  const handleResubmit = async () => {
    const validation = buildResubmitRequest({
      baseSummary: bundle.summary,
      basePassportId: bundle.passport?.passport_id ?? bundle.summary.passport_id,
      knobValues: values,
      blindHunt,
    });
    if (validation.errors.length > 0 || !validation.request) {
      setErrorMessage(validation.errors.join(' '));
      return;
    }
    if (bundle.dataSource === 'fixture') {
      setErrorMessage(null);
      setStatusMessage(
        `Fixture Preview: validated resubmit payload (parent_run_id=${validation.request.parent_run_id}, blind_hunt=${String(validation.request.blind_hunt)}). Switch to live backend to enqueue.`,
      );
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const newJobId = await onResubmit(validation.request);
      setStatusMessage(
        newJobId
          ? `Submitted linked backtest job ${newJobId}.`
          : 'Submitted linked backtest job.',
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Resubmit failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAbandonSubmit = async () => {
    const trimmed = abandonLesson.trim();
    if (trimmed.length < 5) {
      setErrorMessage('Abandon lesson must be at least 5 characters.');
      return;
    }
    if (bundle.dataSource === 'fixture') {
      setErrorMessage(null);
      setAbandonOpen(false);
      setAbandonLesson('');
      setStatusMessage(
        `Fixture Preview: validated abandon lesson ("${trimmed}"). Trial count would remain retained in DSR.`,
      );
      return;
    }
    setAbandonSubmitting(true);
    setErrorMessage(null);
    try {
      await onAbandon(trimmed);
      setAbandonOpen(false);
      setAbandonLesson('');
      setStatusMessage('Trial marked abandoned; lesson logged and trial count retained.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Abandon request failed.');
    } finally {
      setAbandonSubmitting(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        data-er-theme={paperTheme}
        className="er-paper w-full sm:max-w-lg overflow-y-auto border-hairline-strong bg-surface text-text px-6"
      >
        <SheetHeader className="border-b border-hairline pb-4 px-0">
          <div className="flex items-center justify-between gap-2">
            <SheetTitle className="font-display text-2xl font-normal tracking-tight text-text">
              Draft Shortlist & Resubmit
            </SheetTitle>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-text-2 hover:text-text"
              onClick={() => onOpenChange(false)}
              aria-label="Close Draft Shortlist drawer"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <SheetDescription className="text-xs text-text-2">
            Iterate parameters against{' '}
            <span className="font-mono text-text">{bundle.summary.strategy_id}</span>.
            Every resubmission retains parent lineage and counts toward the cumulative DSR trial budget.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 py-5">
          {/* Plain lineage metadata */}
          <div className="border-b border-hairline pb-4 text-[11px] font-mono space-y-1 text-text-2">
            <div className="flex items-center justify-between gap-2">
              <span className="uppercase tracking-[0.05em]">Parent Lineage</span>
              <span>{bundle.dataSource === 'fixture' ? 'Fixture Preview' : 'Live API'}</span>
            </div>
            <div className="break-all">parent_run_id: {bundle.summary.job_id}</div>
            <div className="break-all">
              parent_passport_id:{' '}
              {bundle.passport?.passport_id ?? bundle.summary.passport_id ?? 'none'}
            </div>
          </div>

          {statusMessage && (
            <div role="status" className="border-y border-hairline py-2.5 text-xs text-text">
              <span className="font-mono text-[11px] uppercase tracking-[0.05em] text-mint mr-2">
                Status
              </span>
              {statusMessage}
            </div>
          )}

          {errorMessage && (
            <div role="alert" className="border-y border-hairline py-2.5 text-xs text-alert">
              <span className="font-mono text-[11px] uppercase tracking-[0.05em] mr-2">
                Error
              </span>
              {errorMessage}
            </div>
          )}

          {/* Server-hydrated knobs */}
          <section className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
                Backtest Knobs ({knobs.length})
              </h3>
              <span className="font-mono text-[11px] text-text-2">
                /api/backtest/knobs
              </span>
            </div>

            <div className="divide-y divide-hairline border-t border-hairline">
              {knobs.map((knob) => {
                const rawVal = values[knob.knob_id] ?? knob.default_value;
                return (
                  <div key={knob.knob_id} className="py-3.5 space-y-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <Label
                        htmlFor={`knob-${knob.knob_id}`}
                        className="text-xs font-medium text-text"
                      >
                        {knob.label}
                      </Label>
                      <span className="font-mono text-[11px] text-text-2">
                        {knob.category} · {knob.value_type}
                      </span>
                    </div>
                    <p className="text-[11px] text-text-2 leading-relaxed">{knob.description}</p>

                    {knob.value_type === 'enum' ? (
                      <Select
                        value={String(rawVal)}
                        onValueChange={(v) =>
                          setValues((prev) => ({ ...prev, [knob.knob_id]: v }))
                        }
                      >
                        <SelectTrigger id={`knob-${knob.knob_id}`} className="h-8 text-xs font-mono">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {knob.allowed_values.map((opt) => (
                            <SelectItem key={opt} value={opt} className="text-xs font-mono">
                              {opt}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : knob.value_type === 'bool' ? (
                      <div className="flex items-center justify-between pt-0.5">
                        <span className="font-mono text-[11px] text-text-2">
                          {Boolean(knob.knob_id === 'blind_hunt' ? blindHunt : rawVal)
                            ? 'Enabled'
                            : 'Disabled'}
                        </span>
                        <Switch
                          id={`knob-${knob.knob_id}`}
                          checked={
                            knob.knob_id === 'blind_hunt'
                              ? blindHunt
                              : Boolean(rawVal)
                          }
                          onCheckedChange={(checked) => {
                            if (knob.knob_id === 'blind_hunt') {
                              setBlindHunt(checked);
                            }
                            setValues((prev) => ({
                              ...prev,
                              [knob.knob_id]: checked,
                            }));
                          }}
                        />
                      </div>
                    ) : (
                      <Input
                        id={`knob-${knob.knob_id}`}
                        type="number"
                        className="h-8 text-xs font-mono"
                        value={String(rawVal)}
                        min={knob.min_value ?? undefined}
                        max={knob.max_value ?? undefined}
                        step={knob.value_type === 'int' ? 1 : 100}
                        onChange={(e) => {
                          const parsed =
                            knob.value_type === 'int'
                              ? parseInt(e.target.value, 10)
                              : parseFloat(e.target.value);
                          setValues((prev) => ({
                            ...prev,
                            [knob.knob_id]: Number.isFinite(parsed) ? parsed : 0,
                          }));
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Save-to-shortlist metadata */}
          <section className="space-y-2.5 border-t border-hairline pt-5">
            <Label htmlFor="shortlist-label" className="text-xs font-medium text-text">
              Shortlist Label & Hypothesis Note
            </Label>
            <Input
              id="shortlist-label"
              placeholder="e.g. Shorter wait horizon + blind hunt check"
              className="h-8 text-xs"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <Input
              id="shortlist-notes"
              placeholder="Optional rationale for next version"
              className="h-8 text-xs"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <div className="flex flex-wrap gap-2 pt-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSaveToShortlist}
                className="text-xs"
              >
                Save to Shortlist
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void handleResubmit()}
                disabled={submitting}
                className="text-xs bg-text text-bg hover:opacity-90"
              >
                {submitting ? 'Submitting…' : 'Resubmit Linked Backtest'}
              </Button>
            </div>
          </section>

          {/* Abandon with Lesson */}
          <section className="border-t border-hairline pt-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-alert">
                Abandon Trial with Lesson
              </span>
              <button
                type="button"
                className="font-mono text-[11px] text-alert underline underline-offset-4 hover:opacity-80"
                onClick={() => setAbandonOpen((v) => !v)}
              >
                {abandonOpen ? 'Cancel' : 'Abandon…'}
              </button>
            </div>
            {abandonOpen && (
              <div className="space-y-2.5 pt-1">
                <EditorialNote>
                  Logs a mandatory 1-line lesson and keeps this run in the DSR trial denominator so failed hunts stay visible.
                </EditorialNote>
                <Input
                  aria-label="Abandon lesson"
                  placeholder="Lesson learned (min 5 chars)..."
                  value={abandonLesson}
                  onChange={(e) => setAbandonLesson(e.target.value)}
                  className="h-8 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={abandonSubmitting}
                  onClick={() => void handleAbandonSubmit()}
                  className="text-xs"
                >
                  {abandonSubmitting ? 'Logging…' : 'Confirm Abandon & Retain Trial'}
                </Button>
              </div>
            )}
          </section>

          {/* Saved shortlist */}
          {shortlist.length > 0 && (
            <section className="border-t border-hairline pt-5 space-y-2">
              <h3 className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
                Saved Shortlist ({shortlist.length})
              </h3>
              <div className="divide-y divide-hairline border-t border-hairline">
                {shortlist.map((item) => (
                  <div
                    key={item.id}
                    className="py-2.5 flex items-start justify-between gap-2"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-medium text-text truncate">
                        {item.label}
                      </div>
                      <div className="font-mono text-[11px] text-text-2">
                        {item.baseStrategyId} · {item.ticker}
                        {item.blindHunt ? ' · Blind Hunt' : ''}
                      </div>
                      {item.notes && (
                        <div className="text-[11px] text-text-2">{item.notes}</div>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-text-2 hover:text-alert shrink-0"
                      onClick={() => handleRemoveShortlist(item.id)}
                      aria-label={`Remove ${item.label}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
