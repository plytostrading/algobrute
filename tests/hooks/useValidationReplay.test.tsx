import { describe, it, expect } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useValidationReplay } from '@/hooks/useValidationReplay';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useValidationReplay (mock mode)', () => {
  it('returns mock data for a given passport id', async () => {
    const { result } = renderHook(
      () => useValidationReplay('00000000-0000-0000-0000-000000000020'),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.days).toHaveLength(150);
  });

  it('is disabled when jobId is null', () => {
    const { result } = renderHook(() => useValidationReplay(null), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
  });
});
