'use client';

import { useParams } from 'next/navigation';
import { useStrategyLifecycle } from '@/hooks/useStrategyLifecycle';
import { useValidationReplay } from '@/hooks/useValidationReplay';
import { ValidationReplayProvider } from '@/contexts/ValidationReplayContext';
import {
  LoadingFrame,
  ErrorFrame,
  NotYetValidatedFrame,
} from '@/components/v3/validation/PageFrames';
import { Scrubber } from '@/components/v3/validation/Scrubber';
import { EquityChart } from '@/components/v3/validation/EquityChart';
import { DecisionInspector } from '@/components/v3/validation/DecisionInspector';
import { DaySummariesTable } from '@/components/v3/validation/DaySummariesTable';
import { EventLog } from '@/components/v3/validation/EventLog';
import { PairedMetricsStrip } from '@/components/v3/validation/PairedMetricsStrip';
import { ReliabilityScaleBar } from '@/components/v3/validation/ReliabilityScaleBar';

export default function ValidationReplayPage() {
  const params = useParams<{ passportId: string }>();
  const passportId = params?.passportId ?? '';

  const lifecycle = useStrategyLifecycle(passportId);
  // M1: use passportId directly as the mock jobId. M2 will swap to
  // lifecycle.data.validating_backtest_job_id when that field is wired.
  const jobId = lifecycle.data ? passportId : null;
  const replay = useValidationReplay(jobId);

  if (lifecycle.isLoading || replay.isLoading) return <LoadingFrame />;
  if (lifecycle.isError) {
    return <ErrorFrame error={(lifecycle.error as Error) ?? new Error('Lifecycle fetch failed')} />;
  }
  if (replay.isError) {
    return <ErrorFrame error={(replay.error as Error) ?? new Error('Replay fetch failed')} />;
  }
  if (!lifecycle.data) return <NotYetValidatedFrame passportId={passportId} />;
  if (!replay.data) return <LoadingFrame />;

  return (
    <div className="v3-root v3-page" style={{ padding: 24 }}>
      <header style={{ marginBottom: 24 }}>
        <h1 style={{ fontFamily: 'var(--f-display)', fontStyle: 'italic', fontWeight: 400 }}>
          Validation Replay
        </h1>
        <p style={{ opacity: 0.65 }}>Forward simulation on data the model never saw.</p>
      </header>

      <ValidationReplayProvider replay={replay.data}>
        <PairedMetricsStrip />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 16, marginTop: 16 }}>
          <div>
            <EquityChart />
            <Scrubber />
          </div>
          <DecisionInspector />
        </div>

        <div style={{ marginTop: 24 }}>
          <ReliabilityScaleBar />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 16, marginTop: 24 }}>
          <DaySummariesTable />
          <EventLog />
        </div>
      </ValidationReplayProvider>
    </div>
  );
}
