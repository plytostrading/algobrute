'use client';

import { useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, GitBranch, Trash2, Send, AlertTriangle, X } from 'lucide-react';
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
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { buildResubmitRequest } from '@/lib/equityReportApi';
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
  onResubmit: (payload: NonNullable<ReturnType<typeof buildResubmitRequest>['request']>) => Promise<string | void>;
  onAbandon: (lesson: string) => Promise<void>;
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
        className="w-full sm:max-w-lg overflow-y-auto border-hairline-strong bg-surface text-text"
      >
        <SheetHeader className="border-b border-hairline pb-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-mint" />
              <SheetTitle className="font-display text-2xl font-normal tracking-tight">
                Draft Shortlist & Resubmit
              </SheetTitle>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-text-2"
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

        <div className="space-y-5 py-4">
          {/* Lineage ribbon */}
          <div className="rounded-md border border-hairline bg-surface-2/60 p-3 text-[11px] space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono uppercase text-[9px] tracking-wider text-text-3">
                Parent Lineage
              </span>
              <Badge variant="outline" className="font-mono text-[9px]">
                {bundle.dataSource === 'fixture' ? 'Fixture Preview' : 'Live API'}
              </Badge>
            </div>
            <div className="font-mono text-[10px] text-text-2 break-all">
              parent_run_id: {bundle.summary.job_id}
            </div>
            <div className="font-mono text-[10px] text-text-2 break-all">
              parent_passport_id:{' '}
              {bundle.passport?.passport_id ?? bundle.summary.passport_id ?? 'none'}
            </div>
          </div>

          {statusMessage && (
            <div
              role="status"
              className="rounded-md border border-mint/40 bg-mint/10 px-3 py-2 text-xs text-text"
            >
              {statusMessage}
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="rounded-md border border-alert/40 bg-alert/10 px-3 py-2 text-xs text-alert"
            >
              {errorMessage}
            </div>
          )}

          {/* Server-hydrated knobs */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-text-2">
                Backtest Knobs ({knobs.length})
              </h3>
              <span className="font-mono text-[10px] text-text-3">
                Source: /api/backtest/knobs
              </span>
            </div>

            <div className="space-y-3">
              {knobs.map((knob) => {
                const rawVal = values[knob.knob_id] ?? knob.default_value;
                return (
                  <div
                    key={knob.knob_id}
                    className="rounded-md border border-hairline bg-bg/40 p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Label
                        htmlFor={`knob-${knob.knob_id}`}
                        className="text-xs font-medium text-text"
                      >
                        {knob.label}
                      </Label>
                      <span className="font-mono text-[9px] uppercase text-text-3">
                        {knob.category} · {knob.value_type}
                      </span>
                    </div>
                    <p className="text-[11px] text-text-2">{knob.description}</p>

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
                      <div className="flex items-center justify-between pt-1">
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
          <section className="space-y-2 border-t border-hairline pt-4">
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
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSaveToShortlist}
                className="text-xs"
              >
                <BookmarkPlus className="mr-1.5 h-3.5 w-3.5" />
                Save to Shortlist
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void handleResubmit()}
                disabled={submitting}
                className="text-xs"
              >
                <Send className="mr-1.5 h-3.5 w-3.5" />
                {submitting ? 'Submitting…' : 'Resubmit Linked Backtest'}
              </Button>
            </div>
          </section>

          {/* Abandon with Lesson */}
          <section className="border-t border-hairline pt-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-alert">
                <AlertTriangle className="h-3.5 w-3.5" />
                Abandon Trial with Lesson
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-[11px] border-alert/40 text-alert hover:bg-alert/10"
                onClick={() => setAbandonOpen((v) => !v)}
              >
                {abandonOpen ? 'Cancel' : 'Abandon…'}
              </Button>
            </div>
            {abandonOpen && (
              <div className="rounded-md border border-alert/30 bg-alert/5 p-3 space-y-2">
                <p className="text-[11px] text-text-2">
                  Logs a mandatory 1-line lesson and keeps this run in the DSR trial denominator so failed hunts stay visible.
                </p>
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
            <section className="border-t border-hairline pt-4 space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-text-2">
                Saved Shortlist ({shortlist.length})
              </h3>
              <div className="space-y-2">
                {shortlist.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-md border border-hairline bg-surface-2/40 p-2.5 flex items-start justify-between gap-2"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-medium text-text truncate">
                        {item.label}
                      </div>
                      <div className="font-mono text-[10px] text-text-3">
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
                      className="h-6 w-6 text-text-3 hover:text-alert shrink-0"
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
