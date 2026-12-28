'use client';

/**
 * ConstraintStrip — Slice C.2 v2 Task 4.3.
 *
 * Horizontal pill bar that composes 5 ConstraintPills (one per
 * pre_conditioning field — tickers, holding_period, strategy_class_hint,
 * position_sizing, risk_tolerance) plus an "Edit all" button that
 * reopens the PreFlightCockpit modal.
 *
 * Ticker pills render per-entry with a clear X to remove individual
 * tickers; the remaining four pills open an inline edit popover
 * containing a <select> (enum fields) or a free-text <input>
 * (strategy_class_hint).  Selecting a value commits and closes; the
 * pill is rendered in the set (mint accent) treatment.
 *
 * Component is fully presentational — parent owns the PreConditioningBundle
 * and the setter; ConstraintStrip never talks to Redux or the dialogue hook
 * directly.  This keeps the unit testable without WebSocket/MSW setup.
 *
 * Enum literals ('positional', 'vol_targeted') match the engine-side
 * StrEnum values (see commit be59851).
 *
 * Tokens used (verified against ``app/globals.css``):
 *   - bg-surface, bg-surface-2 (surface scale)
 *   - border-hairline (1px subtle border)
 *   - text-text, text-text-2 (foreground scale)
 */

import { useState } from 'react';
import { ConstraintPill } from './ConstraintPill';
import type {
  PreConditioningBundle,
  HoldingPeriod,
  PositionSizingPolicy,
  RiskTolerance,
} from '@/types/originate';

interface Props {
  preConditioning: PreConditioningBundle | null;
  setPreConditioning: (bundle: PreConditioningBundle) => void;
  /** Re-opens the PreFlightCockpit modal so the user can edit all five fields at once. */
  onEditAll: () => void;
}

const HP_LABEL: Record<HoldingPeriod, string> = {
  intraday: 'Intraday',
  swing: 'Swing',
  positional: 'Positional',
  long_term: 'Long Term',
};

const PS_LABEL: Record<PositionSizingPolicy, string> = {
  fixed_pct: 'Fixed %',
  kelly: 'Kelly',
  vol_targeted: 'Vol Targeted',
};

const RT_LABEL: Record<RiskTolerance, string> = {
  conservative: 'Conservative',
  moderate: 'Moderate',
  aggressive: 'Aggressive',
};

const EMPTY_BUNDLE: PreConditioningBundle = {
  tickers: [],
  holding_period: null,
  strategy_class_hint: null,
  position_sizing: null,
  position_size_pct: null,
  risk_tolerance: null,
};

type EditableField =
  | 'holding_period'
  | 'strategy_class_hint'
  | 'position_sizing'
  | 'risk_tolerance';

export function ConstraintStrip({
  preConditioning,
  setPreConditioning,
  onEditAll,
}: Props) {
  const pc = preConditioning ?? EMPTY_BUNDLE;
  const [editingField, setEditingField] = useState<EditableField | null>(null);

  function updateField<K extends keyof PreConditioningBundle>(
    field: K,
    value: PreConditioningBundle[K],
  ) {
    setPreConditioning({ ...pc, [field]: value });
    setEditingField(null);
  }

  function removeTicker(t: string) {
    setPreConditioning({ ...pc, tickers: pc.tickers.filter((x) => x !== t) });
  }

  return (
    <div
      className="flex flex-wrap items-center gap-2 px-3 py-2 bg-surface border-b border-hairline sticky top-0 z-10"
      data-testid="constraint-strip"
    >
      {pc.tickers.map((t) => (
        <ConstraintPill
          key={t}
          label="ticker"
          value={t}
          isEditing={false}
          onEditStart={() => {}}
          onEditEnd={() => {}}
          onClear={() => removeTicker(t)}
        >
          <span />
        </ConstraintPill>
      ))}

      <ConstraintPill
        label="holding period"
        value={pc.holding_period ? HP_LABEL[pc.holding_period] : null}
        isEditing={editingField === 'holding_period'}
        onEditStart={() => setEditingField('holding_period')}
        onEditEnd={() => setEditingField(null)}
        onClear={
          pc.holding_period
            ? () => updateField('holding_period', null)
            : undefined
        }
      >
        <select
          aria-label="Select holding period"
          className="w-full border border-hairline rounded px-2 py-1 bg-surface-2 text-text"
          value={pc.holding_period ?? ''}
          onChange={(e) =>
            updateField(
              'holding_period',
              (e.target.value as HoldingPeriod) || null,
            )
          }
        >
          <option value="">None</option>
          {(Object.entries(HP_LABEL) as [HoldingPeriod, string][]).map(
            ([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ),
          )}
        </select>
      </ConstraintPill>

      <ConstraintPill
        label="strategy class"
        value={pc.strategy_class_hint}
        isEditing={editingField === 'strategy_class_hint'}
        onEditStart={() => setEditingField('strategy_class_hint')}
        onEditEnd={() => setEditingField(null)}
        onClear={
          pc.strategy_class_hint
            ? () => updateField('strategy_class_hint', null)
            : undefined
        }
      >
        <input
          aria-label="Strategy class hint"
          className="w-full border border-hairline rounded px-2 py-1 bg-surface-2 text-text"
          defaultValue={pc.strategy_class_hint ?? ''}
          onBlur={(e) =>
            updateField('strategy_class_hint', e.target.value || null)
          }
        />
      </ConstraintPill>

      <ConstraintPill
        label="position sizing"
        value={pc.position_sizing ? PS_LABEL[pc.position_sizing] : null}
        isEditing={editingField === 'position_sizing'}
        onEditStart={() => setEditingField('position_sizing')}
        onEditEnd={() => setEditingField(null)}
        onClear={
          pc.position_sizing
            ? () => updateField('position_sizing', null)
            : undefined
        }
      >
        <select
          aria-label="Select position sizing"
          className="w-full border border-hairline rounded px-2 py-1 bg-surface-2 text-text"
          value={pc.position_sizing ?? ''}
          onChange={(e) =>
            updateField(
              'position_sizing',
              (e.target.value as PositionSizingPolicy) || null,
            )
          }
        >
          <option value="">None</option>
          {(Object.entries(PS_LABEL) as [PositionSizingPolicy, string][]).map(
            ([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ),
          )}
        </select>
      </ConstraintPill>

      <ConstraintPill
        label="risk"
        value={pc.risk_tolerance ? RT_LABEL[pc.risk_tolerance] : null}
        isEditing={editingField === 'risk_tolerance'}
        onEditStart={() => setEditingField('risk_tolerance')}
        onEditEnd={() => setEditingField(null)}
        onClear={
          pc.risk_tolerance
            ? () => updateField('risk_tolerance', null)
            : undefined
        }
      >
        <select
          aria-label="Select risk tolerance"
          className="w-full border border-hairline rounded px-2 py-1 bg-surface-2 text-text"
          value={pc.risk_tolerance ?? ''}
          onChange={(e) =>
            updateField(
              'risk_tolerance',
              (e.target.value as RiskTolerance) || null,
            )
          }
        >
          <option value="">None</option>
          {(Object.entries(RT_LABEL) as [RiskTolerance, string][]).map(
            ([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ),
          )}
        </select>
      </ConstraintPill>

      <button
        type="button"
        onClick={onEditAll}
        className="ml-auto text-xs text-text-2 hover:text-text"
      >
        Edit all →
      </button>
    </div>
  );
}
