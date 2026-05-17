'use client';

import Link from 'next/link';
import { Rocket, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface EmptyFleetStateProps {
  /** Short title — defaults to a generic message. */
  title?: string;
  /** Body copy explaining why the page is empty. */
  body?: string;
}

/**
 * Empty-state UI shown when the user's fleet has no deployed bots yet.
 *
 * The backend correctly returns 404 from per-fleet aggregate endpoints
 * (weather, narrative, benchmark) when there's nothing to aggregate.
 * Without this component, those 404s render as "Unable to load — is the
 * backend running?" — a confusing message for first-time users.
 *
 * The trigger to show this is `useFleetState().data?.n_bots === 0` — that
 * endpoint always returns 200 with a valid empty payload, so it's the
 * authoritative "is the fleet empty" signal.
 */
export default function EmptyFleetState({
  title = 'Your fleet is empty',
  body = 'Deploy your first bot to start generating fleet weather, risk attribution, and portfolio analytics.',
}: EmptyFleetStateProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 rounded-xl border border-dashed py-16 text-center">
      <Rocket className="h-10 w-10 text-muted-foreground/40" />
      <div className="max-w-md">
        <p className="text-base font-medium">{title}</p>
        <p className="mt-2 text-sm text-muted-foreground">{body}</p>
      </div>
      <div className="flex flex-col items-center gap-2">
        <Button asChild>
          <Link href="/workbench">
            Open Workbench
            <ArrowRight className="ml-2 h-4 w-4" />
          </Link>
        </Button>
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
          Build &amp; Test → Generate Passport → Deploy
        </p>
      </div>
    </div>
  );
}
