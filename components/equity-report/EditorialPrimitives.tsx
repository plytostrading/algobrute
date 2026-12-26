'use client';

import type { ReactNode } from 'react';

export type EditorialTone = 'neutral' | 'warn' | 'alert';
export type StatusTone = 'good' | 'warn' | 'bad' | 'muted';

/**
 * Quiet dotted-underline provenance link. Renders nothing when Reality Lens is OFF.
 * Replaces pill badges and Eye icons throughout the Equity Report.
 */
export function LensLink({
  lensId,
  label,
  lensOn,
  onInspect,
  className = '',
}: {
  lensId: string;
  label: string;
  lensOn: boolean;
  onInspect: (id: string) => void;
  className?: string;
}) {
  if (!lensOn) return null;
  return (
    <button
      type="button"
      onClick={() => onInspect(lensId)}
      className={`font-mono text-[11px] text-text-2 underline decoration-dotted underline-offset-4 hover:text-text transition-colors shrink-0 ${className}`}
    >
      {label}
    </button>
  );
}

/**
 * Plain inline status text using color strictly for semantic meaning.
 * Zero pill, zero border, zero background fill.
 */
export function StatusWord({
  tone = 'muted',
  children,
  className = '',
}: {
  tone?: StatusTone;
  children: ReactNode;
  className?: string;
}) {
  const toneClass =
    tone === 'good'
      ? 'text-mint'
      : tone === 'warn'
        ? 'text-warn'
        : tone === 'bad'
          ? 'text-alert'
          : 'text-text-2';

  return (
    <span className={`font-mono text-[11px] font-medium whitespace-nowrap ${toneClass} ${className}`}>
      {children}
    </span>
  );
}

/**
 * Plain typographic caveat or explanatory note.
 * Zero background box, zero border, zero left-margin bar, zero icon.
 */
export function EditorialNote({
  label,
  tone = 'neutral',
  children,
  className = '',
}: {
  label?: string;
  tone?: EditorialTone;
  children: ReactNode;
  className?: string;
}) {
  const labelColor =
    tone === 'warn'
      ? 'text-warn'
      : tone === 'alert'
        ? 'text-alert'
        : 'text-text';

  return (
    <p className={`text-xs leading-relaxed text-text-2 ${className}`}>
      {label && (
        <>
          <span className={`font-medium ${labelColor}`}>{label}</span>{' '}
        </>
      )}
      {children}
    </p>
  );
}

/**
 * Frameless chapter lead header: eyebrow metadata, serif headline, one calm prose paragraph.
 */
export function ChapterLead({
  eyebrow,
  headline,
  narrative,
  meta,
  lens,
  evidenceStrip,
  children,
  className = '',
}: {
  eyebrow: string;
  headline: string;
  narrative: string;
  meta?: ReactNode;
  lens?: { id: string; label: string; onInspect: (id: string) => void; lensOn: boolean };
  evidenceStrip?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={`pb-7 border-b border-hairline space-y-3 ${className}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
          {eyebrow}
        </span>
        <div className="flex flex-wrap items-center gap-3">
          {meta && (
            <span className="font-mono text-[11px] text-text-2">{meta}</span>
          )}
          {lens && (
            <LensLink
              lensId={lens.id}
              label={lens.label}
              lensOn={lens.lensOn}
              onInspect={lens.onInspect}
            />
          )}
        </div>
      </div>

      <h2 className="font-display text-[32px] leading-[1.16] font-normal tracking-[-0.018em] text-text text-balance max-w-4xl">
        {headline}
      </h2>

      <p className="text-[15px] leading-[1.65] text-text-2 max-w-[74ch]">
        {narrative}
      </p>

      {children}

      {evidenceStrip && (
        <div className="pt-3 border-t border-hairline flex flex-wrap gap-x-5 gap-y-1.5 font-mono text-[11px] text-text-2">
          {evidenceStrip}
        </div>
      )}
    </header>
  );
}

/**
 * Frameless hairline exhibit container: top 1px rule, clean title, quiet actions, footnote.
 */
export function EditorialExhibit({
  title,
  subtitle,
  actions,
  footnote,
  className = '',
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  footnote?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`border-t border-hairline pt-5 space-y-4 min-w-0 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-0.5">
          <h3 className="font-display text-[22px] leading-[1.25] font-normal tracking-[-0.012em] text-text">
            {title}
          </h3>
          {subtitle && (
            <p className="text-xs leading-relaxed text-text-2">{subtitle}</p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-3 shrink-0 pt-0.5">
            {actions}
          </div>
        )}
      </div>

      <div className="min-w-0">{children}</div>

      {footnote && (
        <div className="text-[11px] leading-relaxed text-text-2 pt-1">
          {footnote}
        </div>
      )}
    </section>
  );
}

/**
 * Quiet inline text button for secondary view toggles (e.g. Table / Chart).
 */
export function ToggleTextButton({
  active = false,
  onClick,
  children,
  className = '',
}: {
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`font-mono text-[11px] underline-offset-4 transition-colors ${
        active
          ? 'text-text underline decoration-text'
          : 'text-text-2 hover:text-text hover:underline'
      } ${className}`}
    >
      {children}
    </button>
  );
}
