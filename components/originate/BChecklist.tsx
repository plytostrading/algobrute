'use client';

/**
 * BChecklist — Slice C.2 v2 Task 5.1.
 *
 * "Backstage" pipeline-step list rendered next to each agent turn in the
 * originate dialogue surface.  Surfaces per-agent progress through the
 * five engine pipeline stages so operators can see WHERE in the
 * pipeline an in-flight turn is parked:
 *
 *   pre_process → render_prompt → guard → llm_call → commit_turn
 *
 * Status icons (lucide-react):
 *   - ``Circle``   — pending  (muted text-text-3)
 *   - ``Loader2``  — active   (text-text spinning)
 *   - ``Check``    — done     (text-mint)
 *
 * Reads ``AgentProgress`` populated by ``useDialogueSession``'s
 * ``agent_progress`` event handlers (Task 2.2).  Renders ``null`` when
 * no progress record exists yet for the turn.
 *
 * Token classes used (verified against ``app/globals.css``):
 *   - text-text, text-text-2, text-text-3 (foreground scale)
 *   - text-mint (success accent for completed steps)
 */

import { Check, Circle, Loader2 } from 'lucide-react';
import type {
  AgentProgress,
  PipelineStepName,
  PipelineStepStatus,
} from '@/types/originate';

interface Props {
  progress: AgentProgress | null;
}

const STEP_LABELS: Record<PipelineStepName, string> = {
  pre_process: 'Pre-process',
  render_prompt: 'Render prompt',
  guard: 'Guard',
  llm_call: 'LLM call',
  commit_turn: 'Commit turn',
};

export function BChecklist({ progress }: Props) {
  if (!progress) return null;

  return (
    <ul className="space-y-1 text-xs" data-testid="b-checklist">
      {(Object.keys(STEP_LABELS) as PipelineStepName[]).map((name) => {
        const status: PipelineStepStatus = progress.steps[name];
        const Icon =
          status === 'done' ? Check : status === 'active' ? Loader2 : Circle;
        const iconClassName =
          status === 'done'
            ? 'text-mint'
            : status === 'active'
              ? 'text-text animate-spin'
              : 'text-text-3';
        const labelClassName =
          status === 'pending' ? 'text-text-3' : 'text-text-2';
        return (
          <li
            key={name}
            className="flex items-center gap-2"
            data-testid={`b-checklist-step-${name}`}
          >
            <Icon
              size={12}
              className={iconClassName}
              aria-label={`${STEP_LABELS[name]} status: ${status}`}
            />
            <span className={labelClassName}>{STEP_LABELS[name]}</span>
          </li>
        );
      })}
    </ul>
  );
}
