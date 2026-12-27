'use client';

import Link from 'next/link';
import {
  Sparkles,
  FlaskConical,
  ArrowRight,
  ShieldCheck,
  Activity,
  TrendingUp,
  Gauge,
  AlertTriangle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAlpacaStatus } from '@/hooks/useAlpacaStatus';

/**
 * EmptyState — Command Center onboarding for users with zero bots.
 *
 * v3 rebuild: hero block uses eyebrow + italic display title, CTA cards
 * use V3Card pattern with mono uppercase tags, value-prop list flattens
 * shadcn-card-shaped panels into hairline-divided rows.
 */
export default function EmptyState() {
  const { data: alpacaStatus } = useAlpacaStatus();
  const paperConnected =
    alpacaStatus?.paper_connected ?? alpacaStatus?.connected ?? false;

  return (
    <div className="flex flex-col gap-8" data-testid="onboarding-empty-state">
      {/* Hero block — eyebrow + italic display + sub */}
      <section className="border-b border-hairline pb-6">
        <div className="eyebrow">Welcome</div>
        <h1 className="v3-h2" style={{ fontSize: 48 }}>
          Build your first trading bot
        </h1>
        <p className="mt-3 max-w-2xl font-mono text-[13px] leading-relaxed text-text-2">
          AlgoBrute helps you discover, validate, and deploy algorithmic
          trading strategies. Our agents talk through your ideas, run
          quantitative validation, and only let strategies through that
          meet rigorous statistical bars.
        </p>
      </section>

      {/* Two-up CTA grid */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div
          className="v3-card flex flex-col"
          data-testid="onboarding-cta-originate"
        >
          <div className="v3-card-head">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-md bg-mint/10 text-mint">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="flex flex-col gap-1">
                <span className="eyebrow">Originate</span>
                <span
                  className="v3-value"
                  style={{ fontSize: 22, lineHeight: 1 }}
                >
                  Via dialogue
                </span>
              </div>
            </div>
          </div>
          <div className="v3-card-body flex flex-col gap-4">
            <p className="font-mono text-[12px] leading-relaxed text-text-2">
              Chat with our 14 specialized agents to refine your strategy
              idea. Light backtest validation happens automatically.
            </p>
            <div className="flex flex-col gap-1.5 border-l-2 border-l-mint pl-3">
              <span className="font-mono text-[10px] uppercase tracking-wider text-text-3">
                Best for
              </span>
              <span className="text-[13px] text-text">
                I have an idea but want help shaping it.
              </span>
            </div>
            <Button asChild data-testid="onboarding-originate-button">
              <Link href="/originate">
                Start a dialogue
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>

        <div
          className="v3-card flex flex-col"
          data-testid="onboarding-cta-workbench"
        >
          <div className="v3-card-head">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-md bg-surface-2 text-text">
                <FlaskConical className="h-4 w-4" />
              </div>
              <div className="flex flex-col gap-1">
                <span className="eyebrow">Build</span>
                <span
                  className="v3-value"
                  style={{ fontSize: 22, lineHeight: 1 }}
                >
                  From parameters
                </span>
              </div>
            </div>
          </div>
          <div className="v3-card-body flex flex-col gap-4">
            <p className="font-mono text-[12px] leading-relaxed text-text-2">
              Configure a strategy from scratch with the Workbench&apos;s
              parameter-driven builder. Full backtest runs on submission.
            </p>
            <div className="flex flex-col gap-1.5 border-l-2 border-l-hairline pl-3">
              <span className="font-mono text-[10px] uppercase tracking-wider text-text-3">
                Best for
              </span>
              <span className="text-[13px] text-text">
                I know exactly what I want to test.
              </span>
            </div>
            <Button
              asChild
              variant="outline"
              data-testid="onboarding-workbench-button"
            >
              <Link href="/workbench">
                Open the Workbench
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </section>

      {/* Value-prop list — flat hairline-divided rows, not nested cards */}
      <section data-testid="onboarding-value-list">
        <div className="v3-section-head mb-4">
          <div>
            <div className="eyebrow">What you&apos;ll get</div>
            <h2 className="v3-h2" style={{ fontSize: 24 }}>
              Every strategy clears the same bar
            </h2>
          </div>
        </div>
        <ul className="grid grid-cols-1 gap-0 divide-y divide-hairline sm:grid-cols-2 sm:divide-y-0 sm:divide-x">
          {[
            {
              icon: Activity,
              text: 'Regime-aware backtests across CPCV folds + Monte Carlo paths',
            },
            {
              icon: TrendingUp,
              text: 'Class-conditional verdicts that account for strategy-type metric profiles',
            },
            {
              icon: ShieldCheck,
              text: 'Paper-trade deployment with real Alpaca paper sandbox',
            },
            {
              icon: Gauge,
              text: 'Live monitoring with regime weather + circuit breakers',
            },
          ].map(({ icon: Icon, text }, i) => (
            <li
              key={i}
              className="flex items-start gap-3 px-4 py-3 sm:px-5 sm:py-4"
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-mint" />
              <span className="text-[13px] leading-relaxed text-text-2">
                {text}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* Alpaca-not-connected callout */}
      {!paperConnected && (
        <section
          className="v3-card border-l-2 border-l-warn"
          data-testid="onboarding-alpaca-callout"
        >
          <div className="v3-card-body flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warn" />
              <div className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase tracking-wider text-text-3">
                  Action required
                </span>
                <span className="text-[14px] font-medium text-text">
                  Set up Alpaca first
                </span>
                <span className="text-[12px] text-text-2">
                  You&apos;ll need to connect your Alpaca paper account before
                  deploying bots.
                </span>
              </div>
            </div>
            <Button
              asChild
              variant="outline"
              size="sm"
              data-testid="onboarding-alpaca-link"
            >
              <Link href="/settings">
                Open Settings
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
