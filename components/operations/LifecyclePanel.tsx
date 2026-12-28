'use client';

import { AlertCircle, AlertTriangle, Clock, Sparkles } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { HttpError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useLifecycleSummary } from '@/hooks/useLifecycleSummary';
import type {
  BotLifecycleSummary,
  HarnessMode,
  PassportQualificationLevel,
} from '@/types/api';

// ---------------------------------------------------------------------------
// LifecyclePanel
//
// Renders the qualification lifecycle (overall level, harness mode,
// per-regime breakdown, decay/expiry callouts, action CTA) for a single
// bot.  Backed by ``useLifecycleSummary`` against the Lane 3A endpoint
// ``GET /api/v1/bots/{bot_id}/lifecycle``.
//
// Contract: docs/devplan/qualification-lifecycle/FRONTEND_CONTRACT.md
//
// Display copy (short_label, caption, suggested_action, capability_phrase)
// is owned by the backend; the component only chooses tone (colour, icon,
// callout severity).  This keeps copy iteration a backend-only deploy.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Level & mode visual maps — static so Tailwind JIT can pick them up.
// ---------------------------------------------------------------------------

interface LevelStyle {
  badgeClassName: string;
  dotClassName: string;
  cellTextClassName: string;
}

const LEVEL_STYLES: Record<PassportQualificationLevel, LevelStyle> = {
  qualified: {
    badgeClassName:
      'bg-green-500/15 text-green-700 border-green-500/30 dark:text-green-400',
    dotClassName: 'bg-green-500',
    cellTextClassName: 'text-green-700 dark:text-green-400',
  },
  provisional: {
    badgeClassName:
      'bg-amber-500/15 text-amber-700 border-amber-500/30 dark:text-amber-400',
    dotClassName: 'bg-amber-500',
    cellTextClassName: 'text-amber-700 dark:text-amber-400',
  },
  backfill_diffuse: {
    badgeClassName:
      'bg-muted text-muted-foreground border-border',
    dotClassName: 'bg-muted-foreground/60',
    cellTextClassName: 'text-muted-foreground',
  },
  unqualified: {
    badgeClassName:
      'bg-muted text-muted-foreground border-border',
    dotClassName: 'bg-muted-foreground/60',
    cellTextClassName: 'text-muted-foreground',
  },
};

const MODE_STYLES: Record<HarnessMode, string> = {
  active: 'bg-blue-500/15 text-blue-700 border-blue-500/30 dark:text-blue-400',
  observing:
    'bg-indigo-500/15 text-indigo-700 border-indigo-500/30 dark:text-indigo-400',
  dormant: 'bg-muted text-muted-foreground border-border',
};

function getLevelStyle(level: PassportQualificationLevel): LevelStyle {
  return LEVEL_STYLES[level] ?? LEVEL_STYLES.unqualified;
}

// ---------------------------------------------------------------------------
// Subcomponents
// ---------------------------------------------------------------------------

function LevelBadge({
  level,
  shortLabel,
}: {
  level: PassportQualificationLevel;
  shortLabel: string;
}) {
  const style = getLevelStyle(level);
  return (
    <Badge
      data-slot="lifecycle-level-badge"
      data-level={level}
      variant="outline"
      className={cn('gap-1.5 border px-2.5 py-1 text-xs font-semibold', style.badgeClassName)}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', style.dotClassName)} aria-hidden />
      {shortLabel}
    </Badge>
  );
}

function ModeChip({ mode, shortLabel }: { mode: HarnessMode; shortLabel: string }) {
  return (
    <Badge
      data-slot="lifecycle-mode-chip"
      data-mode={mode}
      variant="outline"
      className={cn(
        'border px-2.5 py-1 text-xs font-semibold uppercase tracking-wide',
        MODE_STYLES[mode] ?? MODE_STYLES.dormant,
      )}
    >
      {shortLabel}
    </Badge>
  );
}

function PerRegimeBreakdown({
  perRegimeLevels,
  perRegimeShortLabels,
  expiredRegimes,
  warningRegimes,
}: {
  perRegimeLevels: Record<string, PassportQualificationLevel>;
  perRegimeShortLabels: Record<string, string>;
  expiredRegimes: string[];
  warningRegimes: string[];
}) {
  const regimes = Object.keys(perRegimeLevels).sort();
  if (regimes.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No regime-specific qualifications reported.
      </p>
    );
  }
  const expired = new Set(expiredRegimes);
  const warning = new Set(warningRegimes);

  return (
    <div data-slot="lifecycle-regime-breakdown" className="overflow-hidden rounded-md border">
      <table className="w-full text-xs">
        <thead className="bg-muted/40 text-[10px] uppercase tracking-wider text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-medium">
              Regime
            </th>
            <th scope="col" className="px-3 py-2 text-left font-medium">
              Status
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Notes
            </th>
          </tr>
        </thead>
        <tbody>
          {regimes.map((regime) => {
            const level = perRegimeLevels[regime] ?? 'unqualified';
            const shortLabel = perRegimeShortLabels[regime] ?? regime;
            const style = getLevelStyle(level);
            const isExpired = expired.has(regime);
            const isWarning = warning.has(regime);
            return (
              <tr
                key={regime}
                data-regime={regime}
                data-level={level}
                className="border-t border-border last:border-b-0"
              >
                <td className="px-3 py-2 font-mono text-foreground">{regime}</td>
                <td className="px-3 py-2">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5',
                      style.cellTextClassName,
                    )}
                  >
                    <span
                      className={cn('h-1.5 w-1.5 rounded-full', style.dotClassName)}
                      aria-hidden
                    />
                    {shortLabel}
                  </span>
                </td>
                <td className="px-3 py-2 text-right text-[10px] text-muted-foreground">
                  {isExpired ? (
                    <span className="text-destructive">Expired</span>
                  ) : isWarning ? (
                    <span className="text-amber-600 dark:text-amber-400">
                      Approaching expiry
                    </span>
                  ) : (
                    <span aria-hidden>—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function WarningCallout({ warningRegimes }: { warningRegimes: string[] }) {
  if (warningRegimes.length === 0) return null;
  return (
    <div
      role="status"
      data-slot="lifecycle-warning-callout"
      className="flex gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="leading-relaxed">
        Your bot&apos;s data is approaching expiry — consider running a fresh
        backtest to maintain Active status.
      </p>
    </div>
  );
}

function ExpiredCallout({ expiredRegimes }: { expiredRegimes: string[] }) {
  if (expiredRegimes.length === 0) return null;
  const regimeList = expiredRegimes.join(', ');
  return (
    <div
      role="status"
      data-slot="lifecycle-expired-callout"
      className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="leading-relaxed">
        These regimes have aged out: <span className="font-mono">{regimeList}</span>.
        A fresh backtest will refresh them.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Loading skeleton — same shape as the rendered panel so layout doesn't shift.
// ---------------------------------------------------------------------------

function LifecycleSkeleton() {
  return (
    <div data-slot="lifecycle-skeleton" className="space-y-4">
      <Skeleton className="h-4 w-3/4" />
      <div className="flex gap-2">
        <Skeleton className="h-7 w-24 rounded-full" />
        <Skeleton className="h-7 w-20 rounded-full" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-9 w-full rounded-md" />
        <Skeleton className="h-9 w-full rounded-md" />
        <Skeleton className="h-9 w-full rounded-md" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Body — pure renderer for the loaded summary.  Exported for the test
// scenarios so they can drive the visuals without a network round-trip.
// ---------------------------------------------------------------------------

export interface LifecyclePanelBodyProps {
  summary: BotLifecycleSummary;
  onActionClick?: (cta: string) => void;
}

export function LifecyclePanelBody({
  summary,
  onActionClick,
}: LifecyclePanelBodyProps) {
  const overallStyle = getLevelStyle(summary.overall_level);

  return (
    <div data-slot="lifecycle-body" className="space-y-4">
      <p
        data-slot="lifecycle-capability-phrase"
        className="flex items-start gap-2 text-sm leading-relaxed text-foreground"
      >
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span>{summary.capability_phrase}</span>
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <LevelBadge
          level={summary.overall_level}
          shortLabel={summary.overall_display.short_label}
        />
        <ModeChip
          mode={summary.harness_mode}
          shortLabel={summary.mode_display.short_label}
        />
        {typeof summary.passport_age_days === 'number' && (
          <span
            data-slot="lifecycle-passport-age"
            className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-muted-foreground"
          >
            <Clock className="h-3 w-3" aria-hidden />
            Passport age: {summary.passport_age_days}d
          </span>
        )}
      </div>

      <p
        data-slot="lifecycle-overall-caption"
        className={cn('text-xs leading-relaxed', overallStyle.cellTextClassName)}
      >
        {summary.overall_display.caption}
      </p>

      <PerRegimeBreakdown
        perRegimeLevels={summary.per_regime_levels}
        perRegimeShortLabels={summary.per_regime_short_labels}
        expiredRegimes={summary.expired_regimes}
        warningRegimes={summary.warning_regimes}
      />

      <ExpiredCallout expiredRegimes={summary.expired_regimes} />
      <WarningCallout warningRegimes={summary.warning_regimes} />

      {summary.overall_display.is_actionable && summary.overall_display.suggested_action && (
        <div className="flex justify-start">
          <Button
            data-slot="lifecycle-action-cta"
            size="sm"
            onClick={() => onActionClick?.(summary.overall_display.suggested_action!)}
          >
            {summary.overall_display.suggested_action}
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// LifecyclePanel — top-level component with header, hook wiring, and the
// loading / error / loaded fan-out.
// ---------------------------------------------------------------------------

export interface LifecyclePanelProps {
  /** Bot UUID — passing null suspends the fetch (matches useBotSkill). */
  botId: string | null;
  /** Optional ISO date "YYYY-MM-DD"; server defaults to today when omitted. */
  asof?: string;
  /** Click handler for the suggested-action CTA (e.g. "Run a fresh backtest"). */
  onActionClick?: (cta: string) => void;
  /**
   * Optional header label shown above the lifecycle body — typically
   * ``"<strategy_id> / <ticker>"``.  When omitted the card renders a
   * generic "Bot lifecycle" header so the panel works on screens that
   * already display the bot identifier elsewhere.
   */
  headerLabel?: string;
}

export default function LifecyclePanel({
  botId,
  asof,
  onActionClick,
  headerLabel,
}: LifecyclePanelProps) {
  const query = useLifecycleSummary({ botId, asof: asof ?? null });

  let body: React.ReactNode;
  if (!botId) {
    body = (
      <p className="text-xs text-muted-foreground">
        Select a bot to view its lifecycle.
      </p>
    );
  } else if (query.isLoading) {
    body = <LifecycleSkeleton />;
  } else if (query.isError) {
    const status = query.error instanceof HttpError ? query.error.status : 0;
    if (status === 403 || status === 404) {
      // Per FRONTEND_CONTRACT: do NOT leak the auth/missing distinction
      // to the customer.  Single generic message covers both cases.
      body = (
        <div
          role="alert"
          data-slot="lifecycle-error-permission"
          className="rounded-md border border-dashed border-border bg-muted/20 p-3 text-xs text-muted-foreground"
        >
          This bot&apos;s lifecycle isn&apos;t available right now.
        </div>
      );
    } else {
      body = (
        <div
          role="alert"
          data-slot="lifecycle-error-fallback"
          className="space-y-2 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <p>Something went wrong while loading the lifecycle. Please try again.</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void query.refetch()}
          >
            Retry
          </Button>
        </div>
      );
    }
  } else if (query.data) {
    body = <LifecyclePanelBody summary={query.data} onActionClick={onActionClick} />;
  } else {
    body = null;
  }

  return (
    <Card data-slot="lifecycle-panel">
      <CardHeader>
        <CardTitle className="text-base">{headerLabel ?? 'Bot lifecycle'}</CardTitle>
        <CardDescription>
          Per-regime qualification, harness mode, and decay status.
        </CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
