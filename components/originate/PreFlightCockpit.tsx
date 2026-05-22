'use client';

/**
 * PreFlightCockpit — Slice C.2 v2 Task 4.1.
 *
 * Radix Dialog modal that captures the five pre-flight constraints
 * surfaced ahead of the originate dialogue and emits a
 * ``PreConditioningBundle`` to the parent on confirm.  All fields are
 * optional — empty / unset fields are emitted as ``null`` (single
 * fields) or ``[]`` (tickers).
 *
 * Captured fields:
 *   - Tickers (comma-separated uppercase 2-5 char symbols)
 *   - Holding period (HoldingPeriod enum)
 *   - Strategy class hint (free-form string)
 *   - Position sizing (PositionSizingPolicy enum)
 *   - Position size % (numeric, validated in [0, 100], normalised to [0, 1])
 *   - Risk tolerance (RiskTolerance enum)
 *
 * Enum literals MUST match the engine-side StrEnum values (commit
 * be59851 — ``'positional'`` not ``'position'``; ``'vol_targeted'``
 * not ``'volatility_target'``).  See
 * ``src/algobrute/origination/dialogue/pre_conditioning.py``.
 *
 * Inline validation via zod surfaces ticker-format and percentage-range
 * errors below their respective inputs.  The Start button is disabled
 * while validation errors are active.
 *
 * The Radix dialog ``onOpenChange(false)`` (Escape / overlay click) is
 * routed through ``onSkip`` so the parent owns the close semantics.
 */

import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import { z } from 'zod';
import type {
  PreConditioningBundle,
  HoldingPeriod,
  PositionSizingPolicy,
  RiskTolerance,
} from '@/types/originate';

interface Props {
  isOpen: boolean;
  onSubmit: (bundle: PreConditioningBundle) => void;
  onSkip: () => void;
}

const tickerSchema = z
  .string()
  .regex(/^[A-Z]{2,5}$/, 'Tickers must be uppercase, 2-5 chars');
const pctSchema = z
  .number()
  .min(0, 'Must be between 0% and 100%')
  .max(1, 'Must be between 0% and 100%');

const HOLDING_PERIODS: { value: HoldingPeriod; label: string }[] = [
  { value: 'intraday', label: 'Intraday' },
  { value: 'swing', label: 'Swing' },
  { value: 'positional', label: 'Positional' },
  { value: 'long_term', label: 'Long Term' },
];

const POSITION_SIZINGS: { value: PositionSizingPolicy; label: string }[] = [
  { value: 'fixed_pct', label: 'Fixed %' },
  { value: 'kelly', label: 'Kelly' },
  { value: 'vol_targeted', label: 'Vol Targeted' },
];

const RISK_TOLERANCES: { value: RiskTolerance; label: string }[] = [
  { value: 'conservative', label: 'Conservative' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'aggressive', label: 'Aggressive' },
];

export function PreFlightCockpit({ isOpen, onSubmit, onSkip }: Props) {
  const [tickersInput, setTickersInput] = useState('');
  const [holdingPeriod, setHoldingPeriod] = useState<HoldingPeriod | null>(
    null,
  );
  const [strategyClassHint, setStrategyClassHint] = useState('');
  const [positionSizing, setPositionSizing] =
    useState<PositionSizingPolicy | null>(null);
  const [positionSizePctInput, setPositionSizePctInput] = useState('');
  const [riskTolerance, setRiskTolerance] = useState<RiskTolerance | null>(
    null,
  );
  const [tickerError, setTickerError] = useState<string | null>(null);
  const [pctError, setPctError] = useState<string | null>(null);

  function validateTickers(input: string): string[] | null {
    if (!input.trim()) {
      setTickerError(null);
      return [];
    }
    const parts = input
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    for (const p of parts) {
      const r = tickerSchema.safeParse(p);
      if (!r.success) {
        setTickerError(r.error.issues[0]?.message ?? 'Invalid ticker');
        return null;
      }
    }
    setTickerError(null);
    return parts;
  }

  function validatePct(input: string): number | null {
    if (!input.trim()) {
      setPctError(null);
      return null;
    }
    const num = parseFloat(input) / 100;
    if (Number.isNaN(num)) {
      setPctError('Must be a number');
      return null;
    }
    const r = pctSchema.safeParse(num);
    if (!r.success) {
      setPctError(r.error.issues[0]?.message ?? 'Invalid percentage');
      return null;
    }
    setPctError(null);
    return num;
  }

  function handleSubmit() {
    const tickers = validateTickers(tickersInput);
    const pct = validatePct(positionSizePctInput);
    if (tickers === null) return;
    if (positionSizePctInput && pct === null) return;
    onSubmit({
      tickers: tickers ?? [],
      holding_period: holdingPeriod,
      strategy_class_hint: strategyClassHint || null,
      position_sizing: positionSizing,
      position_size_pct: pct,
      risk_tolerance: riskTolerance,
    });
  }

  return (
    <Dialog.Root
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onSkip();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[480px] max-w-[90vw] -translate-x-1/2 -translate-y-1/2 rounded-lg bg-surface p-6 text-text shadow-xl">
          <Dialog.Title className="mb-1 text-lg font-semibold">
            Pre-flight constraints
          </Dialog.Title>
          <Dialog.Description className="mb-4 text-sm text-text-2">
            Set constraints to pre-condition the agent ensemble. All fields
            optional.
          </Dialog.Description>
          <div className="space-y-3">
            <label className="block">
              <span className="text-sm font-medium">Tickers</span>
              <input
                aria-label="Tickers"
                className="w-full rounded border border-hairline bg-surface-2 px-2 py-1"
                placeholder="PLTR,NVDA"
                value={tickersInput}
                onChange={(e) => {
                  setTickersInput(e.target.value);
                  validateTickers(e.target.value);
                }}
              />
              {tickerError && (
                <p className="mt-1 text-xs text-alert">{tickerError}</p>
              )}
            </label>
            <label className="block">
              <span className="text-sm font-medium">Holding period</span>
              <select
                aria-label="Holding period"
                className="w-full rounded border border-hairline bg-surface-2 px-2 py-1"
                value={holdingPeriod ?? ''}
                onChange={(e) =>
                  setHoldingPeriod((e.target.value as HoldingPeriod) || null)
                }
              >
                <option value="">Select…</option>
                {HOLDING_PERIODS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium">Strategy class</span>
              <input
                aria-label="Strategy class"
                className="w-full rounded border border-hairline bg-surface-2 px-2 py-1"
                placeholder="e.g. momentum, mean-reversion"
                value={strategyClassHint}
                onChange={(e) => setStrategyClassHint(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium">Position sizing</span>
              <select
                aria-label="Position sizing"
                className="w-full rounded border border-hairline bg-surface-2 px-2 py-1"
                value={positionSizing ?? ''}
                onChange={(e) =>
                  setPositionSizing(
                    (e.target.value as PositionSizingPolicy) || null,
                  )
                }
              >
                <option value="">Select…</option>
                {POSITION_SIZINGS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium">Position size %</span>
              <input
                aria-label="Position size %"
                type="number"
                step="1"
                min="0"
                max="100"
                className="w-full rounded border border-hairline bg-surface-2 px-2 py-1"
                placeholder="e.g. 5"
                value={positionSizePctInput}
                onChange={(e) => {
                  setPositionSizePctInput(e.target.value);
                  validatePct(e.target.value);
                }}
              />
              {pctError && (
                <p className="mt-1 text-xs text-alert">{pctError}</p>
              )}
            </label>
            <label className="block">
              <span className="text-sm font-medium">Risk tolerance</span>
              <select
                aria-label="Risk tolerance"
                className="w-full rounded border border-hairline bg-surface-2 px-2 py-1"
                value={riskTolerance ?? ''}
                onChange={(e) =>
                  setRiskTolerance((e.target.value as RiskTolerance) || null)
                }
              >
                <option value="">Select…</option>
                {RISK_TOLERANCES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="mt-6 flex justify-end gap-2">
            <button
              type="button"
              onClick={onSkip}
              className="rounded border border-hairline px-4 py-2 hover:bg-surface-2"
            >
              Skip
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!!tickerError || !!pctError}
              className="rounded bg-mint px-4 py-2 text-bg hover:bg-mint-2 disabled:opacity-50"
            >
              Start
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
