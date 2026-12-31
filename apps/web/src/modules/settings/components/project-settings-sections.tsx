"use client";

import { useEffect, useState } from "react";
import { BarChart3, Code2, CreditCard, ExternalLink, Gauge, HardDrive, KeyRound, Loader2, Mail, Users as UsersIcon, Workflow } from "lucide-react";
import { SectionCard } from "./project-settings-shared";
import { apiListWorkspaceMembers, type ApiWorkspaceMember } from "@/lib/api-workspaces";
import { API_URL } from "@/lib/api-core";
import { useCredits, useCreditUsage } from "@/modules/billing/hooks/use-billing";

/** Shared "not available yet" state so every section is honest about what exists. */
export function ComingSoon({ icon: Icon, title, description, children }: {
  icon: React.ElementType; title: string; description: string; children?: React.ReactNode;
}) {
  return (
    <SectionCard title={title} description={description}>
      <div className="flex flex-col items-center rounded-lg border-2 border-dashed p-8 text-center">
        <Icon className="h-8 w-8 text-muted-foreground/50" />
        <p className="mt-3 text-sm font-medium">Not available yet on this installation</p>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">{children}</p>
      </div>
    </SectionCard>
  );
}

// ─── Users ────────────────────────────────────────────────────

export function UsersTab({ workspaceId }: { workspaceId: string }) {
  const [members, setMembers] = useState<ApiWorkspaceMember[] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    apiListWorkspaceMembers(workspaceId)
      .then(({ data }) => { if (!cancelled) setMembers(data); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [workspaceId]);

  return (
    <SectionCard title="Users" description="Everyone who can access this workspace and this project.">
      {loading ? (
        <div className="flex items-center justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : !members?.length ? (
        <p className="py-2 text-sm text-muted-foreground">No members found.</p>
      ) : (
        <div className="space-y-2">
          {members.map((m) => (
            <div key={m.id} className="flex items-center gap-3 rounded-lg border p-3">
              {m.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.avatar_url} alt="" className="h-8 w-8 rounded-full" />
              ) : (
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-medium">
                  {(m.display_name ?? m.email).slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{m.display_name ?? m.email}</p>
                <p className="truncate text-xs text-muted-foreground">{m.email}</p>
              </div>
              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium capitalize text-muted-foreground">{m.role}</span>
            </div>
          ))}
          <p className="pt-1 text-xs text-muted-foreground">
            Inviting and removing members is managed from the workspace members page.
          </p>
        </div>
      )}
    </SectionCard>
  );
}

// ─── Usage ────────────────────────────────────────────────────

export function UsageTab({ workspaceId }: { workspaceId: string }) {
  const { credits, loading: creditsLoading } = useCredits(workspaceId);
  const { data: usage, loading: usageLoading } = useCreditUsage(workspaceId, 30);

  const fmt = (n: number | null | undefined) =>
    n === undefined || n === null ? "—" : Math.round(n).toLocaleString();

  return (
    <div className="space-y-6">
      <SectionCard title="Usage" description="Credits this workspace used over the last 30 days.">
        {creditsLoading || usageLoading ? (
          <div className="flex items-center justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              {[
                { label: "Available", value: fmt(credits?.total_available) },
                { label: "Daily left", value: fmt(credits?.daily_remaining) },
                { label: "Monthly left", value: fmt(credits?.monthly_remaining) },
                { label: "Rollover", value: fmt(credits?.rollover_credits) },
              ].map((s) => (
                <div key={s.label} className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{s.value}</p>
                </div>
              ))}
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
                <span>Credits per day</span>
                <span>{usage?.total ?? 0} events</span>
              </div>
              <UsageBars data={usage?.dailyBreakdown ?? []} />
            </div>
            <a href="/billing" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-500 hover:underline">
              Manage billing <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}
      </SectionCard>
    </div>
  );
}

function UsageBars({ data }: { data: Array<{ date: string; total: number }> }) {
  const max = Math.max(1, ...data.map((d) => d.total));
  if (!data.length) return <p className="py-2 text-sm text-muted-foreground">No usage recorded yet.</p>;
  return (
    <div className="flex h-24 items-end gap-1" role="img" aria-label="Credits used per day">
      {data.map((d) => (
        <div key={d.date} title={`${new Date(d.date).toLocaleDateString()}: ${Math.round(d.total)} credits`} className="flex-1 rounded-t bg-brand-500/70" style={{ height: `${Math.max(4, (d.total / max) * 96)}px` }} />
      ))}
    </div>
  );
}

// ─── Payments ─────────────────────────────────────────────────

export function PaymentsTab({ workspaceId }: { workspaceId: string }) {
  const { credits, loading } = useCredits(workspaceId);
  return (
    <SectionCard title="Payments" description="This project runs on your workspace plan. There is no per-project billing yet.">
      {loading ? (
        <div className="flex items-center justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-3 rounded-lg border p-3">
            <CreditCard className="h-5 w-5 text-muted-foreground" />
            <div className="flex-1">
              <p className="text-sm font-medium capitalize">{credits?.plan_type ?? "Free"} plan</p>
              <p className="text-xs text-muted-foreground">{Math.round(credits?.total_available ?? 0).toLocaleString()} credits available</p>
            </div>
            <a href="/billing" className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-accent">Manage <ExternalLink className="h-3.5 w-3.5" /></a>
          </div>
          <p className="text-xs text-muted-foreground">
            Per-project checkout, subscriptions and payment links are not available yet. Connected payment providers (Stripe) are managed under Connectors.
          </p>
        </div>
      )}
    </SectionCard>
  );
}

// ─── Developer ─────────────────────────────────────────────────

export function DeveloperTab({ onOpenSecurity }: { onOpenSecurity: () => void }) {
  return (
    <div className="space-y-6">
      <SectionCard title="Developer" description="API keys and integration endpoints for this project.">
        <div className="space-y-3">
          <div className="rounded-lg border p-3">
            <p className="text-sm font-medium">API keys</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Keys are auto-provisioned on first publish and managed together with the security scan.
            </p>
            <button onClick={onOpenSecurity} className="mt-2 inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-accent">
              <KeyRound className="h-3.5 w-3.5" /> Manage API keys
            </button>
          </div>
          <div className="rounded-lg border p-3">
            <p className="text-sm font-medium">API base URL</p>
            <code className="mt-1 block break-all rounded bg-muted px-2 py-1 font-mono text-xs">{API_URL}</code>
          </div>
          <div className="rounded-lg border p-3">
            <p className="text-sm font-medium">Webhooks</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Webhook endpoints for this project are not available yet.</p>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

// ─── Placeholders ──────────────────────────────────────────────

export function StorageTab() {
  return (
    <ComingSoon icon={HardDrive} title="Storage" description="File and asset storage for this project.">
      Project files and published builds live on the Orbin server. Per-project storage quotas and
      file browsing will appear here once available.
    </ComingSoon>
  );
}

export function SecretsTab() {
  return (
    <ComingSoon icon={KeyRound} title="Secrets" description="Environment secrets for this project.">
      Secrets from connected integrations are stored encrypted in the workspace credential vault and
      are never exposed to the chat. Per-project environment secrets are not available yet.
    </ComingSoon>
  );
}

export function WorkflowsTab() {
  return <ComingSoon icon={Workflow} title="Workflows" description="Automations triggered by project events.">Not available yet.</ComingSoon>;
}

export function EmailsTab() {
  return <ComingSoon icon={Mail} title="Emails" description="Transactional email for this project.">Not available yet.</ComingSoon>;
}
