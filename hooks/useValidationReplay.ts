import { useQuery } from '@tanstack/react-query';
import type { BacktestReplayResponse } from '@/types/validation-replay';
import { generateMockReplay } from '@/lib/validation-mock-data';

/**
 * Fetches validation-replay payload for a given backtest job_id.
 *
 * M1 mode: returns deterministic mock data generated client-side from jobId.
 * M2 will swap this implementation to call `GET /backtest/{jobId}/replay`
 * via apiFetch, with no consumer-side changes.
 */
export function useValidationReplay(jobId: string | null) {
  return useQuery<BacktestReplayResponse>({
    queryKey: ['backtest', jobId, 'replay'],
    queryFn: async () => {
      // M1 stub — replaced in M2 with real apiFetch call
      await new Promise((r) => setTimeout(r, 150)); // simulate latency
      return generateMockReplay(jobId ?? 'fallback');
    },
    enabled: jobId !== null,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
  });
}
