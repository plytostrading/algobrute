import { TooltipProvider } from '@/components/ui/tooltip';
import AppSidebar from '@/components/layout/AppSidebar';
import AppHeader from '@/components/layout/AppHeader';
import AuthExpiryWatcher from '@/components/auth/AuthExpiryWatcher';
import AskPortfolioFloat from '@/components/portfolio/AskPortfolioFloat';
import BacktestJobNotifier from '@/components/layout/BacktestJobNotifier';

/**
 * AppLayout — v3 shell.
 *
 * Drops shadcn's SidebarProvider/SidebarInset stack in favor of the
 * `.v3-app` two-column grid (sidebar 240px, content 1fr). The sidebar
 * is always-visible at a fixed width — no collapse machinery.
 *
 * The right column scrolls independently. AppHeader is a thin top strip;
 * the content surface uses `.v3-main` for v3 padding + max-width.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider>
      <AuthExpiryWatcher />
      <BacktestJobNotifier />
      <div className="v3-app">
        <AppSidebar />
        <div className="flex h-svh flex-col overflow-hidden">
          <AppHeader />
          <div className="flex-1 overflow-y-auto">
            <main className="v3-main">{children}</main>
          </div>
        </div>
      </div>
      <AskPortfolioFloat />
    </TooltipProvider>
  );
}
