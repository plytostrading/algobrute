'use client';

/**
 * DReasoning — Slice C.2 v2 Task 5.2.
 *
 * Collapsible disclosure that hides/shows the extended-thinking
 * ``reasoning`` string emitted by ``agent_response`` events.  Renders
 * ``null`` when ``reasoning`` is null so callers can drop the component
 * unconditionally without conditional JSX at each call site.
 *
 * Built on ``@radix-ui/react-collapsible`` for keyboard + a11y
 * primitives (Enter/Space toggle, ``aria-expanded`` on the trigger,
 * ``data-state`` on the content for animation hooks).
 *
 * Token classes used (verified against ``app/globals.css``):
 *   - text-text, text-text-2 (foreground scale; matches BChecklist
 *     Task 5.1 conventions)
 *   - bg-surface-2 (collapsed content panel background)
 *
 * The expanded panel uses ``whitespace-pre-wrap`` so newlines emitted
 * by the model survive rendering — extended-thinking output is often
 * multi-paragraph.
 */

import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

interface Props {
  reasoning: string | null;
}

export function DReasoning({ reasoning }: Props) {
  const [open, setOpen] = useState(false);
  if (reasoning === null) return null;

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className="mt-2"
      data-testid="d-reasoning"
    >
      <Collapsible.Trigger
        className="flex items-center gap-1 text-xs text-text-2 hover:text-text"
        aria-label={open ? 'Hide reasoning' : 'Show reasoning'}
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span>{open ? 'Hide reasoning' : 'Show reasoning'}</span>
      </Collapsible.Trigger>
      <Collapsible.Content
        className="mt-1 p-2 bg-surface-2 rounded text-xs text-text-2 whitespace-pre-wrap"
        data-testid="d-reasoning-content"
      >
        {reasoning}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
