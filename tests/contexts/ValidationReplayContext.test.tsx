import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  ValidationReplayProvider,
  useValidationReplayCtx,
} from '@/contexts/ValidationReplayContext';
import { generateMockReplay } from '@/lib/validation-mock-data';

const REPLAY = generateMockReplay('00000000-0000-0000-0000-000000000010');

function wrapper({ children }: { children: ReactNode }) {
  return <ValidationReplayProvider replay={REPLAY}>{children}</ValidationReplayProvider>;
}

describe('ValidationReplayContext', () => {
  it('exposes replay + scrubber state at day 0 initially', () => {
    const { result } = renderHook(() => useValidationReplayCtx(), { wrapper });
    expect(result.current.scrubberPos).toBe(0);
    expect(result.current.currentDay.day_index).toBe(0);
    expect(result.current.currentDecisionState).toEqual(REPLAY.days[0].decision_state);
  });

  it('setScrubberPos updates currentDay + currentDecisionState', () => {
    const { result } = renderHook(() => useValidationReplayCtx(), { wrapper });
    act(() => result.current.setScrubberPos(42));
    expect(result.current.scrubberPos).toBe(42);
    expect(result.current.currentDay.day_index).toBe(42);
    expect(result.current.currentDecisionState).toEqual(REPLAY.days[42].decision_state);
  });

  it('throws when used outside a Provider', () => {
    expect(() => renderHook(() => useValidationReplayCtx())).toThrow(
      /must be used within ValidationReplayProvider/,
    );
  });
});
