'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Lock, FlaskConical } from 'lucide-react';
import { apiFetch, parseApiError, parseApiJson } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { formatCurrency } from '@/utils/formatters';
import AutonomySettingsCard from '@/components/settings/AutonomySettingsCard';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { toast } from 'sonner';
import type { UserProfile, AlpacaConnectionStatus, AlpacaMode } from '@/types/api';
import { V3SectionHeader } from '@/components/v3/primitives/SectionHeader';
import { V3FaultPanel } from '@/components/v3/primitives/FaultPanel';

// ---------------------------------------------------------------------------
// Fetchers
// ---------------------------------------------------------------------------

async function fetchProfile(): Promise<UserProfile> {
  const res = await apiFetch('/api/user/profile');
  if (!res.ok) throw new Error('Failed to load profile');
  return parseApiJson<UserProfile>(res);
}

async function patchProfile(updates: Partial<UserProfile>): Promise<UserProfile> {
  const res = await apiFetch('/api/user/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  if (!res.ok) {
    const detail = await parseApiError(res, 'Failed to update profile');
    throw new Error(detail);
  }
  return parseApiJson<UserProfile>(res);
}

async function fetchAlpacaStatus(): Promise<AlpacaConnectionStatus> {
  const res = await apiFetch('/api/user/alpaca/status');
  if (!res.ok) throw new Error('Failed to load Alpaca status');
  return parseApiJson<AlpacaConnectionStatus>(res);
}

/**
 * POST /api/user/alpaca/connect with mode-aware body.
 *
 * Phase Q Wave 1 E.4.B — paper and live credentials are stored
 * independently.  Submitting paper credentials does not touch the live row,
 * and vice versa.
 */
async function connectAlpaca(
  apiKey: string,
  secretKey: string,
  mode: AlpacaMode,
): Promise<AlpacaConnectionStatus> {
  const res = await apiFetch('/api/user/alpaca/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey, secret_key: secretKey, mode }),
  });
  if (!res.ok) {
    const detail = await parseApiError(res, 'Failed to connect Alpaca account');
    throw new Error(detail);
  }
  return parseApiJson<AlpacaConnectionStatus>(res);
}

/**
 * DELETE /api/user/alpaca/disconnect with mode-aware body.
 *
 * Phase Q Wave 1 E.4.B — disconnecting one mode preserves the other.
 */
async function disconnectAlpaca(mode: AlpacaMode): Promise<void> {
  const res = await apiFetch('/api/user/alpaca/disconnect', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  if (!res.ok) {
    const detail = await parseApiError(res, 'Failed to disconnect Alpaca account');
    throw new Error(detail);
  }
}

// ---------------------------------------------------------------------------
// Small v3 atoms (local, page-private — keep this file self-contained)
// ---------------------------------------------------------------------------

function V3Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between py-2 border-b border-hairline last:border-b-0">
      <span className="font-mono text-[10px] uppercase tracking-wider text-text-3">
        {label}
      </span>
      <span className="text-sm text-text">{value}</span>
    </div>
  );
}

function V3CardShell({
  eyebrow,
  title,
  sub,
  action,
  children,
  className,
}: {
  eyebrow: string;
  title: string;
  sub?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`v3-card${className ? ` ${className}` : ''}`}>
      <div className="v3-card-head">
        <div>
          <div className="eyebrow">{eyebrow}</div>
          <div className="card-title" style={{ fontSize: 20 }}>
            {title}
          </div>
          {sub && <div className="card-sub">{sub}</div>}
        </div>
        {action}
      </div>
      <div className="v3-card-body">{children}</div>
    </div>
  );
}

function CardSkeleton({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <V3CardShell eyebrow={eyebrow} title={title}>
      <div className="space-y-3">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-9 w-32 mt-2" />
      </div>
    </V3CardShell>
  );
}

// ---------------------------------------------------------------------------
// Risk Profile card
// ---------------------------------------------------------------------------

function RiskProfileCard({ profile }: { profile: UserProfile }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    capital_base: profile.capital_base?.toString() ?? '',
    max_drawdown_tolerance_pct: profile.max_drawdown_tolerance_pct?.toString() ?? '',
    daily_loss_limit: profile.daily_loss_limit?.toString() ?? '',
    risk_comfort_level: profile.risk_comfort_level ?? '',
    target_annual_return_pct: profile.target_annual_return_pct?.toString() ?? '',
    expertise_level: profile.expertise_level,
  });

  const mutation = useMutation({
    mutationFn: () =>
      patchProfile({
        expertise_level: form.expertise_level as UserProfile['expertise_level'],
        capital_base: form.capital_base ? parseFloat(form.capital_base) : null,
        max_drawdown_tolerance_pct: form.max_drawdown_tolerance_pct
          ? parseFloat(form.max_drawdown_tolerance_pct)
          : null,
        daily_loss_limit: form.daily_loss_limit
          ? parseFloat(form.daily_loss_limit)
          : null,
        risk_comfort_level: form.risk_comfort_level || null,
        target_annual_return_pct: form.target_annual_return_pct
          ? parseFloat(form.target_annual_return_pct)
          : null,
      }),
    onSuccess: () => {
      toast.success('Profile saved');
      void queryClient.invalidateQueries({ queryKey: queryKeys.user.profile });
      setEditing(false);
    },
    // Inline error panel below the form already surfaces this; no toast needed.
  });

  const editAction =
    !editing && (
      <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
        Edit
      </Button>
    );

  return (
    <V3CardShell
      eyebrow="01 — Risk Profile"
      title="Capital & drawdown limits"
      sub="Your account-level trading risk parameters"
      action={editAction}
    >
      {editing ? (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label>Expertise Level</Label>
              <Select
                value={form.expertise_level}
                onValueChange={(v) =>
                  setForm((f) => ({
                    ...f,
                    expertise_level: v as UserProfile['expertise_level'],
                  }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="beginner">Beginner</SelectItem>
                  <SelectItem value="intermediate">Intermediate</SelectItem>
                  <SelectItem value="advanced">Advanced</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Risk Comfort Level</Label>
              <Select
                value={form.risk_comfort_level}
                onValueChange={(v) =>
                  setForm((f) => ({ ...f, risk_comfort_level: v }))
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="conservative">Conservative</SelectItem>
                  <SelectItem value="moderate">Moderate</SelectItem>
                  <SelectItem value="aggressive">Aggressive</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Capital Base ($)</Label>
              <Input
                type="number"
                value={form.capital_base}
                onChange={(e) =>
                  setForm((f) => ({ ...f, capital_base: e.target.value }))
                }
                placeholder="e.g. 50000"
              />
            </div>
            <div className="grid gap-2">
              <Label>Max Drawdown Tolerance (%)</Label>
              <Input
                type="number"
                value={form.max_drawdown_tolerance_pct}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    max_drawdown_tolerance_pct: e.target.value,
                  }))
                }
                placeholder="e.g. 15"
              />
            </div>
            <div className="grid gap-2">
              <Label>Daily Loss Limit ($)</Label>
              <Input
                type="number"
                value={form.daily_loss_limit}
                onChange={(e) =>
                  setForm((f) => ({ ...f, daily_loss_limit: e.target.value }))
                }
                placeholder="e.g. 500"
              />
            </div>
            <div className="grid gap-2">
              <Label>Target Annual Return (%)</Label>
              <Input
                type="number"
                value={form.target_annual_return_pct}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    target_annual_return_pct: e.target.value,
                  }))
                }
                placeholder="e.g. 20"
              />
            </div>
          </div>
          <div className="flex gap-2 pt-1">
            <Button
              size="sm"
              onClick={() => mutation.mutate()}
              disabled={mutation.isPending}
            >
              {mutation.isPending ? 'Saving…' : 'Save'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
          {mutation.isError && (
            <p className="text-sm text-alert">
              {(mutation.error as Error).message}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col">
          <V3Row
            label="Expertise"
            value={
              <span className="capitalize">{profile.expertise_level}</span>
            }
          />
          <V3Row
            label="Risk Comfort"
            value={
              profile.risk_comfort_level ? (
                <span className="capitalize">{profile.risk_comfort_level}</span>
              ) : (
                <span className="text-text-3">—</span>
              )
            }
          />
          <V3Row
            label="Capital Base"
            value={
              profile.capital_base != null
                ? formatCurrency(profile.capital_base)
                : '—'
            }
          />
          <V3Row
            label="Max Drawdown"
            value={
              profile.max_drawdown_tolerance_pct != null
                ? `${profile.max_drawdown_tolerance_pct}%`
                : '—'
            }
          />
          <V3Row
            label="Daily Loss Limit"
            value={
              profile.daily_loss_limit != null
                ? formatCurrency(profile.daily_loss_limit)
                : '—'
            }
          />
          <V3Row
            label="Target Annual Return"
            value={
              profile.target_annual_return_pct != null
                ? `${profile.target_annual_return_pct}%`
                : '—'
            }
          />
          {profile.capital_base == null && profile.risk_comfort_level == null && (
            <p className="text-xs text-text-3 italic mt-3">
              Risk parameters not yet configured. Click{' '}
              <span className="font-mono uppercase tracking-wider">Edit</span> to
              set your capital base, drawdown tolerance, and loss limits.
            </p>
          )}
        </div>
      )}
    </V3CardShell>
  );
}

// ---------------------------------------------------------------------------
// AlpacaModePanel — one panel per mode (paper / live), used inside Tabs
// ---------------------------------------------------------------------------

interface AlpacaModePanelProps {
  /** Which credential row this panel manages. */
  mode: AlpacaMode;
  /** True when this mode currently has credentials stored. */
  connected: boolean;
  /** Alpaca-side account ID for this mode, or null when not connected. */
  accountId: string | null;
  /**
   * Hard-coded informational copy rendered above the form.  Trust-building
   * moment — customers should understand exactly what they're storing for
   * each mode before submitting credentials.
   */
  description: string;
  /**
   * Optional accent classes applied to the description banner.  Used to
   * visually distinguish the deferred-live tab from the active paper tab.
   */
  descriptionClassName?: string;
  /** Optional icon rendered alongside the description banner. */
  icon?: React.ReactNode;
}

function AlpacaModePanel({
  mode,
  connected,
  accountId,
  description,
  descriptionClassName,
  icon,
}: AlpacaModePanelProps) {
  const queryClient = useQueryClient();
  const [apiKey, setApiKey] = useState('');
  const [secretKey, setSecretKey] = useState('');

  const modeLabel = mode === 'paper' ? 'Paper' : 'Live';

  const connectMutation = useMutation({
    mutationFn: () => connectAlpaca(apiKey, secretKey, mode),
    onSuccess: () => {
      toast.success(`Alpaca ${modeLabel.toLowerCase()} credentials saved`);
      setApiKey('');
      setSecretKey('');
      void queryClient.invalidateQueries({
        queryKey: queryKeys.user.alpacaStatus,
      });
    },
    // Inline error panel below the connect form already surfaces this; no toast needed.
  });

  const disconnectMutation = useMutation({
    mutationFn: () => disconnectAlpaca(mode),
    onSuccess: () => {
      toast.success(`Alpaca ${modeLabel.toLowerCase()} credentials removed`);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.user.alpacaStatus,
      });
    },
    onError: (err: Error) => toast.error(`Disconnect failed: ${err.message}`),
  });

  return (
    <div className="flex flex-col gap-4" data-testid={`alpaca-panel-${mode}`}>
      <div
        className={`flex items-start gap-2 rounded-md border border-hairline bg-surface-2/40 px-3 py-2 text-xs text-text-2 ${descriptionClassName ?? ''}`}
      >
        {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
        <p className="leading-relaxed">{description}</p>
      </div>

      {connected ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className="v3-pill mint mono"
              data-testid={`alpaca-status-${mode}`}
            >
              ● Connected · {modeLabel.toLowerCase()}
            </span>
            {accountId && (
              <span className="text-xs font-mono text-text-3">
                Account: {accountId}
              </span>
            )}
          </div>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                size="sm"
                variant="destructive"
                disabled={disconnectMutation.isPending}
                data-testid={`alpaca-disconnect-${mode}`}
                className="self-start"
              >
                {disconnectMutation.isPending ? 'Disconnecting…' : 'Disconnect'}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Disconnect Alpaca {modeLabel.toLowerCase()} credentials?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  This will remove your {modeLabel.toLowerCase()}-mode Alpaca API
                  credentials. Your {mode === 'paper' ? 'live' : 'paper'}-mode
                  credentials will be left intact. Any running{' '}
                  {modeLabel.toLowerCase()} bots may lose their brokerage
                  connection. You can reconnect at any time.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-alert text-white hover:bg-alert/90"
                  onClick={() => disconnectMutation.mutate()}
                >
                  Disconnect
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <span
            className="v3-pill neutral mono self-start"
            data-testid={`alpaca-status-${mode}`}
          >
            ○ Not connected
          </span>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor={`alpaca-api-key-${mode}`}>API Key</Label>
              <Input
                id={`alpaca-api-key-${mode}`}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={mode === 'paper' ? 'PKTEST…' : 'AK…'}
                data-testid={`alpaca-api-key-${mode}`}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`alpaca-secret-key-${mode}`}>Secret Key</Label>
              <Input
                id={`alpaca-secret-key-${mode}`}
                type="password"
                value={secretKey}
                onChange={(e) => setSecretKey(e.target.value)}
                placeholder="••••••••"
                data-testid={`alpaca-secret-key-${mode}`}
              />
            </div>
          </div>
          <Button
            size="sm"
            onClick={() => connectMutation.mutate()}
            disabled={connectMutation.isPending || !apiKey || !secretKey}
            data-testid={`alpaca-connect-${mode}`}
            className="self-start"
          >
            {connectMutation.isPending
              ? 'Connecting…'
              : mode === 'paper'
                ? 'Connect Paper Account'
                : 'Save Live Credentials'}
          </Button>
          {connectMutation.isError && (
            <p
              className="text-sm text-alert"
              data-testid={`alpaca-error-${mode}`}
            >
              {(connectMutation.error as Error).message}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function AlpacaCard() {
  const { data: status, isLoading } = useQuery({
    queryKey: queryKeys.user.alpacaStatus,
    queryFn: fetchAlpacaStatus,
  });

  const headerPill = status ? (
    status.paper_connected || status.live_connected ? (
      <span className="v3-pill mint mono">
        ● Connected
      </span>
    ) : (
      <span className="v3-pill warn mono">○ Not connected</span>
    )
  ) : null;

  return (
    <V3CardShell
      eyebrow="02 — Brokerage"
      title="Alpaca Connection"
      sub="Paper and live credentials are stored independently."
      action={headerPill}
    >
      {isLoading || !status ? (
        <div className="space-y-3">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-9 w-1/2" />
        </div>
      ) : (
        <Tabs defaultValue="paper" className="w-full">
          <TabsList className="w-full">
            <TabsTrigger
              value="paper"
              className="flex-1 gap-2"
              data-testid="alpaca-tab-paper"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Paper
              {status.paper_connected && (
                <span
                  className="ml-1 h-2 w-2 rounded-full bg-mint"
                  aria-label="Paper connected"
                />
              )}
            </TabsTrigger>
            <TabsTrigger
              value="live"
              className="flex-1 gap-2"
              data-testid="alpaca-tab-live"
            >
              <Lock className="h-3.5 w-3.5 text-warn" />
              Live
              {status.live_connected && (
                <span
                  className="ml-1 h-2 w-2 rounded-full bg-mint"
                  aria-label="Live credentials stored"
                />
              )}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="paper" className="mt-4">
            <AlpacaModePanel
              mode="paper"
              connected={status.paper_connected}
              accountId={status.paper_account_id}
              description="Paper trading credentials connect to Alpaca's paper sandbox. Trades are simulated; no real capital is at risk."
              icon={<FlaskConical className="h-4 w-4 text-text-3" />}
            />
          </TabsContent>

          <TabsContent value="live" className="mt-4">
            <AlpacaModePanel
              mode="live"
              connected={status.live_connected}
              accountId={status.live_account_id}
              description="Live trading is currently disabled during closed beta. You can connect your live keys here for future activation, but no live orders will be placed until the platform enables live trading."
              descriptionClassName="border-warn/30 bg-warn/5 text-warn"
              icon={<Lock className="h-4 w-4 text-warn" />}
            />
          </TabsContent>
        </Tabs>
      )}
    </V3CardShell>
  );
}

// ---------------------------------------------------------------------------
// Account card — read-only identity surface
// ---------------------------------------------------------------------------

function AccountCard({ profile }: { profile: UserProfile }) {
  const memberSince = (() => {
    try {
      return new Date(profile.created_at).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return profile.created_at;
    }
  })();

  return (
    <V3CardShell
      eyebrow="03 — Identity"
      title="Account"
      sub="Read-only identity surface"
    >
      <div className="flex flex-col">
        <V3Row label="Email" value={profile.email} />
        <V3Row
          label="Subscription"
          value={
            <span className="v3-pill neutral mono">
              {profile.subscription_tier}
            </span>
          }
        />
        <V3Row
          label="Status"
          value={
            profile.is_active ? (
              <span className="v3-pill mint mono">Active</span>
            ) : (
              <span className="v3-pill alert mono">Inactive</span>
            )
          }
        />
        <V3Row label="Member Since" value={memberSince} />
      </div>
    </V3CardShell>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function SettingsPage() {
  const { data: profile, isLoading, isError } = useQuery({
    queryKey: queryKeys.user.profile,
    queryFn: fetchProfile,
  });

  const subCopy = (() => {
    if (!profile) {
      return 'Risk profile, brokerage, and autonomy preferences';
    }
    const dd = profile.max_drawdown_tolerance_pct;
    const ddPart =
      dd != null ? `drawdown tolerance ${dd}%` : 'drawdown tolerance not set';
    const comfort = profile.risk_comfort_level
      ? ` · ${profile.risk_comfort_level} risk`
      : '';
    return `${ddPart}${comfort} · paper trading via Alpaca`;
  })();

  return (
    <div className="flex flex-col gap-6">
      <V3SectionHeader
        eyebrow="08 — Settings"
        title="Configure your trading account"
        sub={subCopy}
      />

      {isError ? (
        <V3FaultPanel
          eyebrow="Profile Unavailable"
          title="We couldn't load your settings"
          sub="The backend didn't respond. Refresh the page to retry."
          tone="alert"
        />
      ) : isLoading || !profile ? (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <CardSkeleton eyebrow="01 — Risk Profile" title="Capital & drawdown limits" />
            <CardSkeleton eyebrow="02 — Brokerage" title="Alpaca Connection" />
            <CardSkeleton eyebrow="03 — Identity" title="Account" />
            <CardSkeleton eyebrow="04 — Autonomy" title="Bot behaviour" />
          </div>
        </>
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <RiskProfileCard profile={profile} />
            <AlpacaCard />
            <AccountCard profile={profile} />
            <AutonomySettingsCard />
          </div>
        </>
      )}
    </div>
  );
}
