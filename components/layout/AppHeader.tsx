'use client';

/**
 * AppHeader — v3 thin top strip.
 *
 * Renders inside the right column of `.v3-app` grid (sidebar owns the left).
 * No more SidebarTrigger (no collapse machinery in v3 shell) and no more user
 * avatar dropdown (AppSidebar footer owns that). What remains: page title,
 * search affordance, notifications bell, theme toggle.
 */

import { usePathname } from 'next/navigation';
import { Moon, Sun, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import NotificationsBell from '@/components/layout/NotificationsBell';
import { useColorMode } from '@/hooks/useColorMode';

const pageTitles: Record<string, string> = {
  '/': 'Command Center',
  '/originate': 'Originate',
  '/workbench': 'Workbench',
  '/operations': 'Operations',
  '/insights': 'Insights',
  '/settings': 'Settings',
  '/portfolio': 'Portfolio',
  '/fleet-journey': 'Fleet Journey',
  '/fleet-control': 'Fleet Control',
};

export default function AppHeader() {
  const pathname = usePathname();
  const [colorMode, setColorMode] = useColorMode();

  const pageTitle =
    pageTitles[pathname] ??
    pageTitles[`/${pathname.split('/')[1] ?? ''}`] ??
    'AlgoBrute';

  return (
    <header
      className="flex h-12 shrink-0 items-center gap-3 border-b border-hairline bg-bg px-6"
    >
      <h1 className="font-mono text-[11px] uppercase tracking-[0.12em] text-text-2">
        {pageTitle}
      </h1>

      <div className="hidden h-3 w-px bg-hairline md:block" />

      <div className="hidden items-center gap-2 md:flex">
        <span className="relative inline-flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-mint opacity-60" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-mint" />
        </span>
        <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-text-3">
          Paper · Sandbox
        </span>
      </div>

      <div className="ml-auto flex items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          className="hidden h-8 w-60 justify-start gap-2 border-hairline bg-transparent text-text-3 md:flex"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="font-mono text-[11px]">search</span>
          <kbd className="ml-auto pointer-events-none inline-flex h-5 select-none items-center gap-1 rounded-[2px] border border-hairline bg-surface px-1.5 font-mono text-[10px] text-text-2">
            ⌘K
          </kbd>
        </Button>

        <NotificationsBell />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => setColorMode(colorMode === 'light' ? 'dark' : 'light')}
              aria-label="Toggle theme"
            >
              {colorMode === 'light' ? (
                <Moon className="h-4 w-4" />
              ) : (
                <Sun className="h-4 w-4" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>Toggle theme</TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}
