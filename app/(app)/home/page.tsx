'use client';

/**
 * Home — landing/onboarding page.
 *
 * Hosts the EmptyState onboarding content (originally rendered on /).
 * Always shown when sidebar 01 Home is selected. New users land here;
 * users with active fleets can revisit for the welcome view.
 */

import EmptyState from '@/components/command-center/EmptyState';

export default function HomePage() {
  return <EmptyState />;
}
