export const pollingIntervals = {
  live: 30_000,
  nearLive: 60_000,
  recommendation: 2 * 60_000,
  slow: 5 * 60_000,
  backtestProgress: 3_000,
  backtestList: 30_000,
} as const;

export const queryKeys = {
  user: {
    all: ['user'] as const,
    profile: ['user', 'profile'] as const,
    alpacaStatus: ['user', 'alpaca', 'status'] as const,
    autonomyPolicy: ['user', 'autonomy', 'policy'] as const,
  },
  dashboard: {
    all: ['dashboard'] as const,
    shadowSizerSummary: (windowDays: number) =>
      ['dashboard', 'shadow-sizer-summary', windowDays] as const,
  },
  bots: {
    all: ['bots'] as const,
    skill: (botId: string | null | undefined) =>
      ['bots', botId, 'skill'] as const,
    lifecycle: (botId: string | null | undefined, asof?: string | null) =>
      ['bots', botId, 'lifecycle', asof ?? null] as const,
  },
  users: {
    all: ['users'] as const,
    lifecycle: (userId: string | null | undefined, asof?: string | null) =>
      ['users', userId, 'lifecycle', asof ?? null] as const,
  },
  fleet: {
    all: ['fleet'] as const,
    weather: ['fleet', 'weather'] as const,
    weatherHistory: ['fleet', 'weather', 'history'] as const,
    narrative: ['fleet', 'narrative'] as const,
    recommendations: ['fleet', 'recommendations'] as const,
    analytics: ['fleet', 'analytics'] as const,
    state: ['fleet', 'state'] as const,
    var: ['fleet', 'var'] as const,
    correlation: (regime: number) => ['fleet', 'correlation', regime] as const,
    correlationInsight: (regime: number) => ['fleet', 'correlation', regime, 'insight'] as const,
    benchmark: (ticker: string) => ['fleet', 'benchmark', ticker] as const,
    portfolioContribution: ['fleet', 'portfolio-contribution'] as const,
    riskSnapshot: ['fleet', 'risk-snapshot'] as const,
    circuitBreakers: ['fleet', 'circuit-breakers'] as const,
    fearGreed: ['fleet', 'fear-greed'] as const,
    sensitivity: ['fleet', 'sensitivity'] as const,
    panelInsight: (panelKey: string) => ['fleet', 'insight', panelKey] as const,
  },
  monitoring: {
    all: ['monitoring'] as const,
    regime: ['monitoring', 'regime'] as const,
    harness: (botId: string | null | undefined) =>
      ['monitoring', 'harness', botId] as const,
    report: (botId: string | null | undefined) =>
      ['monitoring', 'report', botId] as const,
  },
  notifications: {
    all: ['notifications'] as const,
    list: (unreadOnly: boolean = false) =>
      ['notifications', 'list', { unreadOnly }] as const,
    unreadCount: ['notifications', 'unread-count'] as const,
  },
  strategies: {
    all: ['strategies'] as const,
    detail: (strategyId: string | null | undefined) =>
      ['strategies', strategyId] as const,
  },
  origination: {
    all: ['origination'] as const,
    /**
     * "My originated strategies" listing — backed by
     * GET /api/origination/strategies/me.  Invalidated by
     * usePromoteToDeep on a successful 202 so any list view picks up
     * the new deep_job_id.
     */
    strategiesList: ['origination', 'strategies', 'me'] as const,
    /**
     * Per-strategy lifecycle envelope — backed by
     * GET /api/origination/strategies/{passport_id}/lifecycle.
     * Invalidated by usePromoteToDeep and useDeployBot so the
     * per-strategy timeline re-fetches after either mutation lands.
     */
    lifecycle: (passportId: string | null | undefined) =>
      ['origination', 'strategies', passportId, 'lifecycle'] as const,
  },
  backtest: {
    all: ['backtest'] as const,
    list: ['backtest', 'list'] as const,
    job: (jobId: string | null | undefined) => ['backtest', jobId] as const,
    export: (jobId: string | null | undefined) =>
      ['backtest', jobId, 'export'] as const,
    trades: (jobId: string | null | undefined) =>
      ['backtest', jobId, 'trades'] as const,
    passport: (jobId: string | null | undefined) =>
      ['backtest', jobId, 'passport'] as const,
    chartData: (jobId: string | null | undefined) =>
      ['backtest', jobId, 'chart-data'] as const,
    mcFan: (jobId: string | null | undefined) =>
      ['backtest', jobId, 'mc-fan'] as const,
    regimeLabels: (jobId: string | null | undefined) =>
      ['backtest', jobId, 'regime-labels'] as const,
    insight: (jobId: string | null | undefined, sectionKey: string) =>
      ['backtest', jobId, 'insight', sectionKey] as const,
    equityReport: {
      knobs: ['backtest', 'knobs'] as const,
      ab413Receipt: ['backtest', 'ab413', 'receipt'] as const,
      ab413Bundle: (strategyId: string) =>
        ['backtest', 'ab413', 'bundle', strategyId] as const,
      holdoutStatus: (jobId: string | null | undefined) =>
        ['backtest', jobId, 'holdout-status'] as const,
      diffParent: (jobId: string | null | undefined) =>
        ['backtest', jobId, 'diff-parent'] as const,
      setupAttribution: (jobId: string | null | undefined, limit = 500) =>
        ['backtest', jobId, 'setup-attribution', limit] as const,
      sensitivityGrid: (jobId: string | null | undefined) =>
        ['backtest', jobId, 'sensitivity-grid'] as const,
      deltaPacket: (
        baselineJobId: string | null | undefined,
        candidateJobId: string | null | undefined,
      ) => ['backtest', 'delta-packet', baselineJobId, candidateJobId] as const,
      byPassport: (passportId: string | null | undefined) =>
        ['backtest', 'by-passport', passportId] as const,
      diagnostics: (jobId: string | null | undefined) =>
        ['backtest', jobId, 'diagnostics'] as const,
    },
    validation: {
      overview: (jobId: string | null | undefined) =>
        ['backtest', jobId, 'validation-simulation'] as const,
      runs: (jobId: string | null | undefined) =>
        ['backtest', jobId, 'validation-simulation', 'runs'] as const,
      run: (jobId: string | null | undefined, runId: string | null | undefined) =>
        ['backtest', jobId, 'validation-simulation', 'runs', runId] as const,
      events: (jobId: string | null | undefined, runId: string | null | undefined) =>
        ['backtest', jobId, 'validation-simulation', 'events', runId] as const,
      trades: (jobId: string | null | undefined, runId: string | null | undefined) =>
        ['backtest', jobId, 'validation-simulation', 'trades', runId] as const,
      timeline: (jobId: string | null | undefined, runId: string | null | undefined) =>
        ['backtest', jobId, 'validation-simulation', 'timeline', runId] as const,
      comparison: (jobId: string | null | undefined, runId: string | null | undefined) =>
        ['backtest', jobId, 'validation-simulation', 'compare', runId] as const,
      insight: (
        jobId: string | null | undefined,
        runId: string | null | undefined,
        sectionKey: string,
      ) => ['backtest', jobId, 'validation-simulation', 'insight', runId, sectionKey] as const,
      question: (
        jobId: string | null | undefined,
        runId: string | null | undefined,
        question?: string | null,
      ) => ['backtest', jobId, 'validation-simulation', 'question', runId, question ?? null] as const,
    },
  },
} as const;
