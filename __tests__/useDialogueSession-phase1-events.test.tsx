/**
 * Slice C.2 v2 Task 2.2 — Phase 1 event handler tests for ``useDialogueSession``.
 *
 * Validates the 4 NEW DialogueEvent variants landed in Slice C.2 Task 2.1:
 *   - ``agent_started``  — initialises an AgentProgress record with all
 *     5 pipeline steps marked ``pending``.
 *   - ``agent_progress`` — flips one step's status (``pending`` →
 *     ``active`` → ``done``).
 *   - ``agent_complete`` — populates ``duration_ms`` on the AgentProgress
 *     record so the B-checklist UI can render the per-agent duration
 *     badge.
 *   - ``ticker_extracted`` — auto-adds an extracted ticker to the rail's
 *     state and seeds ``activeTicker`` when no other ticker is selected.
 *
 * Plus the existing ``agent_response`` variant's NEW optional
 * ``reasoning`` field which the renderer surfaces in a Radix Collapsible
 * (``DReasoning`` component, landed in Task 3).
 *
 * Test strategy: Option A escape hatch.  The hook exposes
 * ``_handleWsEvent`` (the in-hook handler) on its return so tests can
 * feed events without spinning up a WebSocket fixture.  The escape
 * hatch is gated behind a leading underscore + a docstring so it is
 * recognisable as a test-only seam; production consumers use the
 * public API (``sendUserInput`` + ``messages`` + ``agentProgress`` +
 * ``tickers`` etc.) and never need to reach for ``_handleWsEvent``.
 */

import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useDialogueSession } from '../hooks/useDialogueSession';
import type { PreConditioningBundle } from '@/types/originate';

describe('useDialogueSession — Phase 1 event handlers (Slice C.2)', () => {
  it('agent_started initialises agentProgress entry with all steps pending', () => {
    const { result } = renderHook(() => useDialogueSession());
    act(() =>
      result.current._handleWsEvent({
        event: 'agent_started',
        agent_id: 'detective',
        expected_steps: 5,
        dispatched_at: 1000,
      }),
    );
    const progress = result.current.agentProgress['detective'];
    expect(progress).toBeDefined();
    expect(progress.steps.pre_process).toBe('pending');
    expect(progress.steps.render_prompt).toBe('pending');
    expect(progress.steps.guard).toBe('pending');
    expect(progress.steps.llm_call).toBe('pending');
    expect(progress.steps.commit_turn).toBe('pending');
    expect(progress.duration_ms).toBeNull();
  });

  it('agent_progress updates one step status', () => {
    const { result } = renderHook(() => useDialogueSession());
    act(() => {
      result.current._handleWsEvent({
        event: 'agent_started',
        agent_id: 'detective',
        expected_steps: 5,
        dispatched_at: 0,
      });
      result.current._handleWsEvent({
        event: 'agent_progress',
        agent_id: 'detective',
        step_index: 0,
        step_name: 'pre_process',
        status: 'active',
      });
    });
    expect(result.current.agentProgress['detective'].steps.pre_process).toBe(
      'active',
    );
    // Other steps remain pending.
    expect(result.current.agentProgress['detective'].steps.render_prompt).toBe(
      'pending',
    );
  });

  it('agent_complete sets duration_ms', () => {
    const { result } = renderHook(() => useDialogueSession());
    act(() => {
      result.current._handleWsEvent({
        event: 'agent_started',
        agent_id: 'detective',
        expected_steps: 5,
        dispatched_at: 0,
      });
      result.current._handleWsEvent({
        event: 'agent_complete',
        agent_id: 'detective',
        duration_ms: 1234,
      });
    });
    expect(result.current.agentProgress['detective'].duration_ms).toBe(1234);
  });

  it('ticker_extracted adds to tickers list and seeds activeTicker', () => {
    const { result } = renderHook(() => useDialogueSession());
    act(() =>
      result.current._handleWsEvent({
        event: 'ticker_extracted',
        ticker: 'PLTR',
        source: 'detective._pre_process',
        timestamp: 0,
      }),
    );
    expect(result.current.tickers).toContain('PLTR');
    expect(result.current.activeTicker).toBe('PLTR');
  });

  it('agent_response with reasoning attaches it to the message', () => {
    const { result } = renderHook(() => useDialogueSession());
    act(() =>
      result.current._handleWsEvent({
        event: 'agent_response',
        agent_id: 'detective',
        text: 'response text',
        reasoning: 'thinking…',
      }),
    );
    const lastMsg = result.current.messages[result.current.messages.length - 1];
    expect(lastMsg).toBeDefined();
    expect(lastMsg.reasoning).toBe('thinking…');
    expect(lastMsg.text).toBe('response text');
    expect(lastMsg.role).toBe('agent');
  });

  // -------------------------------------------------------------------
  // Slice C.2 v2 Task 2.3 — pre_conditioning handshake field
  // -------------------------------------------------------------------
  it('preConditioning state starts as null', () => {
    const { result } = renderHook(() => useDialogueSession());
    expect(result.current.preConditioning).toBeNull();
  });

  it('setPreConditioning updates state with full bundle', () => {
    const { result } = renderHook(() => useDialogueSession());
    const bundle: PreConditioningBundle = {
      tickers: ['PLTR'],
      holding_period: 'swing',
      strategy_class_hint: null,
      position_sizing: 'fixed_pct',
      position_size_pct: 0.05,
      risk_tolerance: 'moderate',
    };
    act(() => result.current.setPreConditioning(bundle));
    expect(result.current.preConditioning).toEqual(bundle);
  });

  it('setPreConditioning(null) clears state', () => {
    const { result } = renderHook(() => useDialogueSession());
    act(() =>
      result.current.setPreConditioning({
        tickers: ['NVDA'],
        holding_period: null,
        strategy_class_hint: null,
        position_sizing: null,
        position_size_pct: null,
        risk_tolerance: null,
      }),
    );
    expect(result.current.preConditioning).not.toBeNull();
    act(() => result.current.setPreConditioning(null));
    expect(result.current.preConditioning).toBeNull();
  });
});
