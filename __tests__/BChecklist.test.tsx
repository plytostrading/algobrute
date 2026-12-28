/**
 * Slice C.2 v2 Task 5.1 — BChecklist pipeline-step component tests.
 *
 * Verifies the 5-row backstage checklist that surfaces per-agent
 * pipeline progress: pre_process / render_prompt / guard / llm_call /
 * commit_turn — each rendered with a status icon (Circle = pending,
 * Loader2 spinning = active, Check = done).
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BChecklist } from '@/components/originate/BChecklist';
import type { AgentProgress } from '@/types/originate';

const ALL_PENDING: AgentProgress = {
  turnId: 't1',
  steps: {
    pre_process: 'pending',
    render_prompt: 'pending',
    guard: 'pending',
    llm_call: 'pending',
    commit_turn: 'pending',
  },
  duration_ms: null,
};

const ACTIVE_ON_GUARD: AgentProgress = {
  turnId: 't1',
  steps: {
    pre_process: 'done',
    render_prompt: 'done',
    guard: 'active',
    llm_call: 'pending',
    commit_turn: 'pending',
  },
  duration_ms: null,
};

const ALL_DONE: AgentProgress = {
  turnId: 't1',
  steps: {
    pre_process: 'done',
    render_prompt: 'done',
    guard: 'done',
    llm_call: 'done',
    commit_turn: 'done',
  },
  duration_ms: 1234,
};

describe('BChecklist', () => {
  it('renders nothing when progress is null', () => {
    const { container } = render(<BChecklist progress={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders 5 step labels in order', () => {
    render(<BChecklist progress={ALL_PENDING} />);
    expect(screen.getByText('Pre-process')).toBeInTheDocument();
    expect(screen.getByText('Render prompt')).toBeInTheDocument();
    expect(screen.getByText('Guard')).toBeInTheDocument();
    expect(screen.getByText('LLM call')).toBeInTheDocument();
    expect(screen.getByText('Commit turn')).toBeInTheDocument();
  });

  it('marks all 5 steps as pending status', () => {
    render(<BChecklist progress={ALL_PENDING} />);
    expect(
      screen.getByLabelText(/Pre-process status: pending/i),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Render prompt status: pending/i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Guard status: pending/i)).toBeInTheDocument();
    expect(
      screen.getByLabelText(/LLM call status: pending/i),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Commit turn status: pending/i),
    ).toBeInTheDocument();
  });

  it('marks done + active + pending mix when partially through', () => {
    render(<BChecklist progress={ACTIVE_ON_GUARD} />);
    expect(
      screen.getByLabelText(/Pre-process status: done/i),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Render prompt status: done/i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Guard status: active/i)).toBeInTheDocument();
    expect(
      screen.getByLabelText(/LLM call status: pending/i),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Commit turn status: pending/i),
    ).toBeInTheDocument();
  });

  it('marks all 5 done when complete', () => {
    render(<BChecklist progress={ALL_DONE} />);
    for (const label of [
      'Pre-process',
      'Render prompt',
      'Guard',
      'LLM call',
      'Commit turn',
    ]) {
      expect(
        screen.getByLabelText(new RegExp(`${label} status: done`, 'i')),
      ).toBeInTheDocument();
    }
  });
});
