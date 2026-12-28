import { describe, it, expect } from 'vitest';
import { generateMockReplay } from '@/lib/validation-mock-data';

describe('generateMockReplay', () => {
  it('returns 150 days (90 discovery + 60 holdout)', () => {
    const replay = generateMockReplay('00000000-0000-0000-0000-000000000001');
    expect(replay.days).toHaveLength(150);
    expect(replay.days.filter((d) => !d.is_oos)).toHaveLength(90);
    expect(replay.days.filter((d) => d.is_oos)).toHaveLength(60);
  });

  it('is deterministic for the same passport id', () => {
    const a = generateMockReplay('00000000-0000-0000-0000-000000000002');
    const b = generateMockReplay('00000000-0000-0000-0000-000000000002');
    expect(a).toEqual(b);
  });

  it('produces different output for different passport ids', () => {
    const a = generateMockReplay('00000000-0000-0000-0000-000000000003');
    const b = generateMockReplay('00000000-0000-0000-0000-000000000004');
    expect(a.days[50].ohlcv).not.toEqual(b.days[50].ohlcv);
  });

  it('has at least 1 regime transition and 4+ entry/exit events', () => {
    const replay = generateMockReplay('00000000-0000-0000-0000-000000000005');
    expect(replay.regime_transitions.length).toBeGreaterThanOrEqual(1);
    expect(replay.entries_exits.length).toBeGreaterThanOrEqual(4);
  });
});
