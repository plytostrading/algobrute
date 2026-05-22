'use client';

/**
 * ConstraintPill — Slice C.2 v2 Task 4.2.
 *
 * Radix Popover-wrapped pill that displays one constraint value and
 * opens inline edit content (caller-supplied via the ``children`` prop)
 * on click.  When ``value`` is null the pill renders a "Set <label> →"
 * affordance using the unset visual treatment; when a value is set the
 * pill switches to the mint accent treatment and optionally surfaces a
 * small X clear button (when ``onClear`` is provided).
 *
 * Caller owns the open/close state via ``isEditing``/``onEditStart``/
 * ``onEditEnd`` so a parent (e.g. ConstraintStrip — Task 4.3) can
 * coordinate at most one pill open at a time.
 *
 * Token classes used (verified against ``app/globals.css``):
 *   - bg-surface, bg-surface-2, bg-surface-3 (surface scale)
 *   - border-hairline (1px subtle border)
 *   - text-text, text-text-2 (foreground scale)
 *   - bg-mint, text-mint (set-state accent)
 *   - text-alert (clear-button hover)
 */

import * as Popover from '@radix-ui/react-popover';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';

interface Props {
  /** Human-readable label used in the "Set <label> →" unset affordance and aria labels. */
  label: string;
  /** Displayed text, or null for the unset state. */
  value: string | null;
  /** Caller-owned open state for the Radix popover. */
  isEditing: boolean;
  /** Fired when the popover opens (user clicked the pill). */
  onEditStart: () => void;
  /** Fired when the popover closes (Escape / outside click / explicit close). */
  onEditEnd: () => void;
  /** Edit form rendered inside the Popover.Content. */
  children: ReactNode;
  /** When present and ``value`` is set, renders a small X clear button. */
  onClear?: () => void;
}

export function ConstraintPill({
  label,
  value,
  isEditing,
  onEditStart,
  onEditEnd,
  children,
  onClear,
}: Props) {
  const triggerClassName = value
    ? 'inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs border bg-mint/10 border-mint/30 text-mint'
    : 'inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs border bg-surface-2 border-hairline text-text-2 hover:bg-surface-3';

  return (
    <Popover.Root
      open={isEditing}
      onOpenChange={(open) => {
        if (open) {
          onEditStart();
        } else {
          onEditEnd();
        }
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          className={triggerClassName}
          aria-label={
            value ? `${label}: ${value}, click to edit` : `Set ${label}`
          }
        >
          <span>{value ?? `Set ${label} →`}</span>
          {value && onClear && (
            <X
              size={12}
              className="cursor-pointer hover:text-alert"
              onClick={(e) => {
                e.stopPropagation();
                onClear();
              }}
              aria-label={`Clear ${label}`}
            />
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="z-50 w-[220px] rounded-lg border border-hairline bg-surface p-2 text-text shadow-lg"
          sideOffset={4}
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
