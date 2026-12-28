'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';
import {
  FALLBACK_KNOBS,
  fetchAB413Bundle,
  fetchAB413Receipt,
  fetchBacktestKnobs,
  fetchDiffParent,
  fetchHoldoutStatus,
  fetchLiveEquityReportBundle,
  fetchSensitivityGrid,
  fetchSetupAttribution,
  postAbandonJob,
  postRunBacktestWithLineage,
} from '@/lib/equityReportApi';
import type { BacktestJobId, BacktestJobSummary } from '@/types/api';
import type {
  AB413Receipt,
  AbandonJobResponse,
  BacktestRunWithLineageRequest,
  DeltaPacket,
  EquityReportBundle,
  HoldoutStatusResponse,
  KnobRegistryEntry,
  SensitivityGridResponse,
  SetupAttributionResponse,
} from '@/types/equityReport';

export function useBacktestKnobs(preferFixture: boolean) {
  return useQuery<KnobRegistryEntry[]>({
    queryKey: [...queryKeys.backtest.equityReport.knobs, preferFixture],
    queryFn: async () => {
      if (preferFixture) return FALLBACK_KNOBS;
      try {
        const live = await fetchBacktestKnobs();
        return live.length > 0 ? live : FALLBACK_KNOBS;
      } catch {
        return FALLBACK_KNOBS;
      }
    },
    staleTime: Infinity,
  });
}

export function useAB413Receipt(enabled = true) {
  return useQuery<AB413Receipt>({
    queryKey: queryKeys.backtest.equityReport.ab413Receipt,
    queryFn: fetchAB413Receipt,
    enabled,
    staleTime: Infinity,
  });
}

export function useAB413Bundle(strategyId: string | null | undefined, enabled = true) {
  return useQuery<EquityReportBundle>({
    queryKey: queryKeys.backtest.equityReport.ab413Bundle(strategyId ?? ''),
    queryFn: () => fetchAB413Bundle(strategyId!),
    enabled: !!strategyId && enabled,
    staleTime: Infinity,
  });
}

export function useLiveEquityReportBundle(
  summary: BacktestJobSummary | null | undefined,
  enabled = true,
) {
  return useQuery<EquityReportBundle>({
    queryKey: ['backtest', 'live-equity-bundle', summary?.job_id ?? null],
    queryFn: () => fetchLiveEquityReportBundle(summary!),
    enabled: !!summary && enabled,
    staleTime: Infinity,
  });
}

export function useHoldoutStatus(
  jobId: string | null | undefined,
  enabled = true,
) {
  return useQuery<HoldoutStatusResponse>({
    queryKey: queryKeys.backtest.equityReport.holdoutStatus(jobId),
    queryFn: () => fetchHoldoutStatus(jobId!),
    enabled: !!jobId && enabled,
    retry: false,
  });
}

export function useDiffParent(
  jobId: string | null | undefined,
  enabled = true,
) {
  return useQuery<DeltaPacket>({
    queryKey: queryKeys.backtest.equityReport.diffParent(jobId),
    queryFn: () => fetchDiffParent(jobId!),
    enabled: !!jobId && enabled,
    retry: false,
  });
}

export function useSetupAttribution(
  jobId: string | null | undefined,
  limit = 500,
  enabled = true,
) {
  return useQuery<SetupAttributionResponse>({
    queryKey: queryKeys.backtest.equityReport.setupAttribution(jobId, limit),
    queryFn: () => fetchSetupAttribution(jobId!, limit),
    enabled: !!jobId && enabled,
    staleTime: Infinity,
    retry: false,
  });
}

export function useSensitivityGrid(
  jobId: string | null | undefined,
  enabled = true,
) {
  return useQuery<SensitivityGridResponse>({
    queryKey: queryKeys.backtest.equityReport.sensitivityGrid(jobId),
    queryFn: () => fetchSensitivityGrid(jobId!),
    enabled: !!jobId && enabled,
    staleTime: Infinity,
    retry: false,
  });
}

export function useAbandonBacktestJob() {
  const queryClient = useQueryClient();
  return useMutation<AbandonJobResponse, Error, { jobId: string; lesson: string }>({
    mutationFn: ({ jobId, lesson }) => postAbandonJob(jobId, lesson),
    onSuccess: (_data, { jobId }) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.backtest.equityReport.holdoutStatus(jobId),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.backtest.list });
    },
  });
}

export function useResubmitBacktestWithLineage() {
  const queryClient = useQueryClient();
  return useMutation<BacktestJobId, Error, BacktestRunWithLineageRequest>({
    mutationFn: postRunBacktestWithLineage,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.backtest.list });
    },
  });
}
