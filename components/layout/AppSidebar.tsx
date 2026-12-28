'use client';

/**
 * AppSidebar — v3 styled sidebar.
 *
 * Replaces the prior shadcn-Sidebar-primitive-based sidebar with App B's
 * v3 visual pattern: dark `--bg-2` surface, numbered mono prefixes, mint
 * brand mark, compact sticky shell. No collapse/expand behavior — App B
 * keeps the sidebar always-visible.
 *
 * Primary nav follows App B's 01-07 numbered structure. Secondary nav
 * preserves App A's distinct features (Originate, Fleet Journey, Fleet
 * Control) that have backend wiring but no App B prototype counterpart.
 */

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useAlpacaStatus } from '@/hooks/useAlpacaStatus';
import { useAuth } from '@/store/AuthContext';
import { useQueryClient } from '@tanstack/react-query';
import { getInitials, getDisplayName } from '@/lib/user';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { ChevronUp } from 'lucide-react';

interface NavItem {
  label: string;
  path: string;
  num?: string;
}

const PRIMARY_NAV: NavItem[] = [
  { num: '01', label: 'Home', path: '/home' },
  { num: '02', label: 'Command', path: '/' },
  { num: '03', label: 'Operations', path: '/operations' },
  { num: '04', label: 'Workbench', path: '/workbench' },
  { num: '05', label: 'Validation', path: '/validation' },
  { num: '06', label: 'Insights', path: '/insights' },
  { num: '07', label: 'Portfolio', path: '/portfolio' },
  { num: '08', label: 'Settings', path: '/settings' },
];

// App A unique features — preserve in nav, no App B prototype equivalent.
const SECONDARY_NAV: NavItem[] = [
  { label: 'Originate', path: '/originate' },
  { label: 'Fleet Journey', path: '/fleet-journey' },
  { label: 'Fleet Control', path: '/fleet-control' },
];

function isActive(currentPath: string, itemPath: string): boolean {
  if (itemPath === '/') return currentPath === '/';
  return currentPath.startsWith(itemPath);
}

export default function AppSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { data: profile } = useUserProfile();
  const { data: alpacaStatus } = useAlpacaStatus();
  const { logout } = useAuth();
  const queryClient = useQueryClient();
  const initials = profile ? getInitials(profile.email) : '…';
  const displayName = profile ? getDisplayName(profile.email) : 'Loading…';
  const paperConnected =
    alpacaStatus?.paper_connected ?? alpacaStatus?.connected ?? false;

  const handleLogout = async () => {
    await logout();
    queryClient.clear();
    router.replace('/login');
  };

  return (
    <aside className="v3-sidebar">
      <Link href="/" className="v3-brand" style={{ textDecoration: 'none', color: 'inherit' }}>
        <div className="brand-mark">AB</div>
        <div className="brand-text">
          <b>AlgoBrute</b>
          <span>v3 · trading</span>
        </div>
      </Link>

      <nav aria-label="Primary navigation">
        {PRIMARY_NAV.map((item) => (
          <Link
            key={item.path}
            href={item.path}
            className={`side-link${isActive(pathname, item.path) ? ' on' : ''}`}
          >
            {item.num && <span className="num">{item.num}</span>}
            <span>{item.label}</span>
          </Link>
        ))}
      </nav>

      <div>
        <div className="side-section-label">Originate &amp; Manage</div>
        <nav aria-label="Secondary navigation">
          {SECONDARY_NAV.map((item) => (
            <Link
              key={item.path}
              href={item.path}
              className={`side-link${isActive(pathname, item.path) ? ' on' : ''}`}
            >
              <span>{item.label}</span>
            </Link>
          ))}
        </nav>
      </div>

      <div className="v3-side-foot">
        <div className="side-status">
          <span className={`dot${paperConnected ? ' live' : ''}`} />
          <span>{paperConnected ? 'paper · connected' : 'paper · offline'}</span>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className="side-link"
              style={{ width: '100%', cursor: 'pointer' }}
              aria-label="Account menu"
            >
              <Avatar className="h-7 w-7 rounded-md">
                <AvatarFallback className="rounded-md text-xs font-semibold bg-mint text-bg">
                  {initials}
                </AvatarFallback>
              </Avatar>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {displayName}
              </span>
              <ChevronUp className="size-3" style={{ color: 'var(--text-3)' }} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" sideOffset={6}>
            <DropdownMenuItem onClick={() => router.push('/settings')}>
              Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-alert focus:text-alert"
              onClick={() => void handleLogout()}
            >
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  );
}
