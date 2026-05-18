'use client';

/**
 * AuthExpiryWatcher — mounts inside the authenticated app shell.
 *
 * Listens for the custom `auth:expired` DOM event that lib/api.ts dispatches
 * when a 401 response survives both a Bearer token attempt and a silent
 * refresh retry. On receipt: logs out, clears the query cache, and redirects
 * to /login.
 *
 * This keeps session expiry handling centralised without coupling lib/api.ts
 * to React hooks or the Next.js router.
 */

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/store/AuthContext';

const AUTH_BYPASS_ACTIVE =
  process.env.NEXT_PUBLIC_AUTH_BYPASS_DEV === 'true' &&
  process.env.NODE_ENV === 'development';

export default function AuthExpiryWatcher() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { logout } = useAuth();

  useEffect(() => {
    if (AUTH_BYPASS_ACTIVE) {
      // Dev bypass — 401s from upstream API calls are expected (no real session).
      // Do not redirect to /login; let the UI render in its no-auth state.
      return;
    }
    const handleExpiry = () => {
      void logout().finally(() => {
        queryClient.clear();
        router.replace('/login');
      });
    };

    window.addEventListener('auth:expired', handleExpiry);
    return () => window.removeEventListener('auth:expired', handleExpiry);
  }, [logout, queryClient, router]);

  return null;
}
