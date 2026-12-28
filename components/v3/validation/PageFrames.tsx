'use client';

export function LoadingFrame() {
  return (
    <div className="v3-page" style={{ padding: 32 }}>
      <div style={{ opacity: 0.6 }}>Loading validation replay…</div>
    </div>
  );
}

export function ErrorFrame({ error }: { error: Error }) {
  return (
    <div className="v3-page" style={{ padding: 32 }}>
      <h2 style={{ color: 'var(--alert, #ff8a80)' }}>Validation replay failed to load</h2>
      <p style={{ opacity: 0.75, marginTop: 8 }}>{error.message}</p>
    </div>
  );
}

export function NotYetValidatedFrame({ passportId }: { passportId: string }) {
  return (
    <div className="v3-page" style={{ padding: 32 }}>
      <h2>This strategy has not yet been validated</h2>
      <p style={{ opacity: 0.75, marginTop: 8 }}>
        Passport {passportId.slice(0, 8)}… is in pre-validation state. Validation replay becomes
        available after the holdout backtest completes.
      </p>
    </div>
  );
}
