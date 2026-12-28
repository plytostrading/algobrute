/**
 * Slice C.2 v2 Task 5.3 — OriginateChat extension: BChecklist + DReasoning
 * rendered inline per agent message.
 *
 * Verifies that the existing transcript renderer (which already surfaces
 * text bubbles, structured-payload cards, agentId labels, attachment
 * badges, and PhaseAdvanceCard) now ALSO renders:
 *   - <BChecklist progress={session.agentProgress[message.agentId] ?? null} />
 *     adjacent to each agent message (only when role === 'agent' AND
 *     agentId is set AND a matching agentProgress entry exists)
 *   - <DReasoning reasoning={message.reasoning ?? null} /> below each
 *     agent message (self-hides when reasoning is null)
 *
 * Both new affordances must self-hide cleanly when their backing data
 * is null so the change is invisible whenever the engine doesn't emit
 * pipeline progress or extended-thinking output.  Existing Wave Q.2.B
 * behaviour (PhaseAdvanceCard, AttachmentButton, structured-payload
 * routing) is NOT exercised here — those have their own test suites.
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import OriginateChat from '@/components/originate/OriginateChat';
import type {
  DialogueMessage,
  UseDialogueSessionReturn,
} from '@/hooks/useDialogueSession';
import type { AgentProgress } from '@/types/originate';

function makeAgentMessage(
  overrides: Partial<DialogueMessage> = {},
): DialogueMessage {
  return {
    id: 'm1',
    role: 'agent',
    text: 'agent response text',
    agentId: 'detective',
    createdAt: 0,
    ...overrides,
  };
}

function makeProgress(
  overrides: Partial<AgentProgress> = {},
): AgentProgress {
  return {
    turnId: 't1',
    steps: {
      pre_process: 'done',
      render_prompt: 'done',
      guard: 'active',
      llm_call: 'pending',
      commit_turn: 'pending',
    },
    duration_ms: null,
    ...overrides,
  };
}

/** Build a minimal UseDialogueSessionReturn shape sufficient for
 *  OriginateChat rendering.  Cast through ``unknown`` so the test stays
 *  decoupled from the (large) full return shape — OriginateChat only
 *  reads a handful of fields, and we exercise only the new ones here. */
function makeSession(
  overrides: Partial<UseDialogueSessionReturn> & {
    messages: DialogueMessage[];
    agentProgress: Record<string, AgentProgress>;
  },
): UseDialogueSessionReturn {
  const base = {
    sessionId: null,
    phase: null,
    lightBacktest: { status: 'NOT_STARTED' },
    connectionState: 'idle',
    errorDetail: null,
    sendUserInput: () => {},
    phaseAdvanceOffer: null,
    confirmAdvance: () => {},
    dismissAdvanceOffer: () => {},
    investorTypeOverride: null,
    setInvestorTypeOverride: () => {},
    tickers: [],
    activeTicker: null,
    addTicker: () => {},
    removeTicker: () => {},
    setActiveTicker: () => {},
    preConditioning: null,
    setPreConditioning: () => {},
    _handleWsEvent: () => {},
    ...overrides,
  };
  return base as unknown as UseDialogueSessionReturn;
}

describe('OriginateChat — Slice C.2 v2 Task 5.3 (BChecklist + DReasoning inline)', () => {
  it('renders BChecklist for agent messages when agentProgress is set', () => {
    const session = makeSession({
      messages: [makeAgentMessage()],
      agentProgress: { detective: makeProgress() },
    });
    render(<OriginateChat session={session} />);
    expect(screen.getByTestId('b-checklist')).toBeInTheDocument();
  });

  it('does NOT render BChecklist when no agentProgress entry exists for the agent', () => {
    const session = makeSession({
      messages: [makeAgentMessage()],
      agentProgress: {},
    });
    render(<OriginateChat session={session} />);
    expect(screen.queryByTestId('b-checklist')).not.toBeInTheDocument();
  });

  it('does NOT render BChecklist for user messages', () => {
    const session = makeSession({
      messages: [
        {
          id: 'u1',
          role: 'user',
          text: 'hello',
          createdAt: 0,
        },
      ],
      // agentProgress carries an unrelated entry — user rows must
      // never surface the checklist regardless of progress state.
      agentProgress: { detective: makeProgress() },
    });
    render(<OriginateChat session={session} />);
    expect(screen.queryByTestId('b-checklist')).not.toBeInTheDocument();
  });

  it('renders DReasoning trigger when an agent message has reasoning', () => {
    const session = makeSession({
      messages: [
        makeAgentMessage({ reasoning: 'I considered the alternatives.' }),
      ],
      agentProgress: {},
    });
    render(<OriginateChat session={session} />);
    expect(screen.getByText('Show reasoning')).toBeInTheDocument();
  });

  it('does NOT render DReasoning trigger when reasoning is null', () => {
    const session = makeSession({
      messages: [makeAgentMessage({ reasoning: null })],
      agentProgress: {},
    });
    render(<OriginateChat session={session} />);
    expect(screen.queryByText('Show reasoning')).not.toBeInTheDocument();
  });

  it('does NOT render DReasoning trigger when reasoning is absent', () => {
    const session = makeSession({
      messages: [makeAgentMessage()],
      agentProgress: {},
    });
    render(<OriginateChat session={session} />);
    expect(screen.queryByText('Show reasoning')).not.toBeInTheDocument();
  });

  it('still renders the existing agent text bubble alongside the new affordances', () => {
    const session = makeSession({
      messages: [
        makeAgentMessage({
          text: 'response body',
          reasoning: 'why',
        }),
      ],
      agentProgress: { detective: makeProgress() },
    });
    render(<OriginateChat session={session} />);
    // Existing text bubble unchanged.
    expect(screen.getByText('response body')).toBeInTheDocument();
    // BChecklist + DReasoning both layered in.
    expect(screen.getByTestId('b-checklist')).toBeInTheDocument();
    expect(screen.getByText('Show reasoning')).toBeInTheDocument();
  });
});
