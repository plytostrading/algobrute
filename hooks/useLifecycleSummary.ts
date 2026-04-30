'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { apiFetch, HttpError, parseApiError, parseApiJson } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import type { BotLifecycleSummary } from '@/types/api';

// ---------------------------------------------------------------------------
// useLifecycleSummary — qualification lifecycle for a single bot.
//
// Backed by ``GET /api/v1/bots/{bot_id}/lifecycle?asof=YYYY-MM-DD``
// (Lane 3A backend, algobrute-engine commit adeecb4).
//
// Pass ``null``/``undefined`` botId to skip the fetch — matches the
// ``useBotSkill`` pattern.  ``asof`` is optional (server defaults to
// today when omitted) and is included in the query key so day-by-day
// timetravel can be wired in upstream UI without cache collision.
//
// Errors:
//   - 403 → user does not own the bot
//   - 404 → bot has no passport_id (or no bot)
// Both are surfaced as ``HttpError`` so the panel can render a single
// generic "lifecycle isn't available right now" fallback per the
// FRONTEND_CONTRACT (do not leak the auth/missing distinction).
// ---------------------------------------------------------------------------

interface UseLifecycleSummaryOptions {
  botId: string | null | undefined;
  /** Optional ISO date "YYYY-MM-DD"; server defaults to today when omitted. */
  asof?: string | null;
}

export function useLifecycleSummary({
  botId,
  asof,
}: UseLifecycleSummaryOptions): UseQueryResult<BotLifecycleSummary, HttpError> {
  return useQuery<BotLifecycleSummary, HttpError>({
    queryKey: queryKeys.bots.lifecycle(botId, asof),
    queryFn: async () => {
      const qs = asof ? `?asof=${encodeURIComponent(asof)}` : '';
      const res = await apiFetch(
        `/api/v1/bots/${encodeURIComponent(botId!)}/lifecycle${qs}`,
      );
      if (!res.ok) {
        const detail = await parseApiError(res, 'Failed to load bot lifecycle');
        throw new HttpError(res.status, detail);
      }
      return parseApiJson<BotLifecycleSummary>(res);
    },
    enabled: !!botId,
    staleTime: 60_000,
    // 403/404 are deterministic per (botId, user) — retrying just hides the
    // real signal and burns API budget.  Other errors retry once via the
    // QueryProvider default (retry: 1) before surfacing.
    retry: (failureCount, error) => {
      if (error instanceof HttpError && (error.status === 403 || error.status === 404)) {
        return false;
      }
      return failureCount < 1;
    },
  });
}

// ---------------------------------------------------------------------------
// useUserLifecycleSummaries — fleet-wide lifecycle, one entry per bot.
//
// Backed by ``GET /api/v1/users/{user_id}/lifecycle?asof=YYYY-MM-DD``.
// Used by future fleet-overview surfaces.  Lane 3B's primary deliverable
// (the bot-detail panel) consumes the singular hook; this paired hook is
// included for symmetry with the contract and to keep the query-key
// surface centralised.
// ---------------------------------------------------------------------------

interface UseUserLifecycleSummariesOptions {
  userId: string | null | undefined;
  asof?: string | null;
}

export function useUserLifecycleSummaries({
  userId,
  asof,
}: UseUserLifecycleSummariesOptions): UseQueryResult<BotLifecycleSummary[], HttpError> {
  return useQuery<BotLifecycleSummary[], HttpError>({
    queryKey: queryKeys.users.lifecycle(userId, asof),
    queryFn: async () => {
      const qs = asof ? `?asof=${encodeURIComponent(asof)}` : '';
      const res = await apiFetch(
        `/api/v1/users/${encodeURIComponent(userId!)}/lifecycle${qs}`,
      );
      if (!res.ok) {
        const detail = await parseApiError(res, 'Failed to load user lifecycle');
        throw new HttpError(res.status, detail);
      }
      return parseApiJson<BotLifecycleSummary[]>(res);
    },
    enabled: !!userId,
    staleTime: 60_000,
    retry: (failureCount, error) => {
      if (error instanceof HttpError && error.status === 403) {
        return false;
      }
      return failureCount < 1;
    },
  });
}
