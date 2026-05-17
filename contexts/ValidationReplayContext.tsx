'use client';

import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  BacktestReplayResponse,
  DayReplayRow,
  DecisionState,
} from '@/types/validation-replay';

interface ValidationReplayContextValue {
  replay: BacktestReplayResponse;
  scrubberPos: number;
  setScrubberPos: (pos: number) => void;
  currentDay: DayReplayRow;
  currentDecisionState: DecisionState;
}

const ValidationReplayContext = createContext<ValidationReplayContextValue | null>(null);

export function ValidationReplayProvider({
  replay,
  children,
}: {
  replay: BacktestReplayResponse;
  children: ReactNode;
}) {
  const [scrubberPos, setScrubberPos] = useState(0);

  const value = useMemo<ValidationReplayContextValue>(() => {
    const currentDay = replay.days[scrubberPos];
    return {
      replay,
      scrubberPos,
      setScrubberPos,
      currentDay,
      currentDecisionState: currentDay.decision_state,
    };
  }, [replay, scrubberPos]);

  return (
    <ValidationReplayContext.Provider value={value}>
      {children}
    </ValidationReplayContext.Provider>
  );
}

export function useValidationReplayCtx(): ValidationReplayContextValue {
  const ctx = useContext(ValidationReplayContext);
  if (!ctx) {
    throw new Error('useValidationReplayCtx must be used within ValidationReplayProvider');
  }
  return ctx;
}
