'use client';

import { formatCurrencyCompact } from '@/utils/formatters';
import type { FleetWeatherReport } from '@/types/api';

interface CapitalSummaryProps {
  weather: FleetWeatherReport;
  /** Aggregated unrealized P&L across all live bots (summed in page.tsx). */
  totalUnrealizedPL: number;
}

/**
 * Four key capital figures in a 2×2 grid.
 *
 * Designed to fit within the HeroZone height budget (~90px content).
 * Values use compact currency (e.g. $1.23M) to avoid overflow.
 * P&L colored green/red; all others neutral.
 */
export default function CapitalSummary({
  weather,
  totalUnrealizedPL,
}: CapitalSummaryProps) {
  const deployed = weather.fleet_capital * (1 - weather.cash_pct);
  const cashHeld = weather.fleet_capital * weather.cash_pct;
  const plPositive = totalUnrealizedPL >= 0;

  const items = [
    {
      label: 'Total Capital',
      value: formatCurrencyCompact(weather.fleet_capital),
      tone: '' as 'mint' | 'alert' | '',
    },
    {
      label: 'Deployed',
      value: formatCurrencyCompact(deployed),
      tone: '' as 'mint' | 'alert' | '',
    },
    {
      label: 'Cash Held',
      value: formatCurrencyCompact(cashHeld),
      tone: '' as 'mint' | 'alert' | '',
    },
    {
      label: 'Unrealized P&L',
      value: `${plPositive ? '+' : ''}${formatCurrencyCompact(totalUnrealizedPL)}`,
      tone: (plPositive ? 'mint' : 'alert') as 'mint' | 'alert',
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-x-10 gap-y-5">
      {items.map((item) => (
        <div key={item.label} className="v3-stat">
          <span className="v3-stat-label">{item.label}</span>
          <span className={`v3-value${item.tone ? ` ${item.tone}` : ''}`}>
            {item.value}
          </span>
        </div>
      ))}
    </div>
  );
}
