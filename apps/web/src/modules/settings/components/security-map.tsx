"use client";

/**
 * Security Map — Lovable-style: "the connections linked to the project and
 * who can open its published app."
 *
 * Left: every external connection the project uses (GitHub, Supabase,
 * API keys, custom domains). Right: who can reach the published app
 * (link visibility, share password, collaborators, custom-domain visitors).
 */
import { useState, useEffect } from "react";
import {
  Github, Database, KeyRound, Globe, Link2, Lock, LockOpen, Users, Loader2,
  ShieldCheck, AlertTriangle, ExternalLink,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { apiFetch } from "@/lib/api-core";
import {
  apiGetProject, apiListCustomDomains, apiListCollaborators, apiGetShareInfo,
  type ApiProject, type ApiCustomDomain, type ApiCollaborator,
} from "@/lib/api";

interface ApiKeyEntry {
  id: string;
  name: string;
  created_at: string;
}

interface MapData {
  project: ApiProject | null;
  domains: ApiCustomDomain[];
  collaborators: ApiCollaborator[];
  passwordRequired: boolean;
  apiKeyCount: number;
  supabaseConnected: boolean;
}

function ConnectionCard({
  icon: Icon, title, status, statusTone, detail, href,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  status: string;
  statusTone: "ok" | "warn" | "off";
  detail: string;
  href?: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-muted/30 p-3">
      <div className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-md",
        statusTone === "ok" ? "bg-green-500/10 text-green-600 dark:text-green-400"
          : statusTone === "warn" ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
          : "bg-muted text-muted-foreground",
      )}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="truncate text-xs text-muted-foreground" title={detail}>{detail}</p>
      </div>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" title="Open">
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      ) : (
        <span className={cn(
          "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
          statusTone === "ok" ? "bg-green-500/10 text-green-700 dark:text-green-300"
            : statusTone === "warn" ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
            : "bg-muted text-muted-foreground",
        )}>
          {status}
        </span>
      )}
    </div>
  );
}

export function SecurityMap({ projectId }: { projectId: string }) {
  const [data, setData] = useState<MapData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result: MapData = {
        project: null, domains: [], collaborators: [], passwordRequired: false,
        apiKeyCount: 0, supabaseConnected: false,
      };
      const jobs: Promise<void>[] = [
        apiGetProject(projectId).then((res) => { result.project = res.data; }).catch(() => {}),
        apiListCustomDomains(projectId).then((res) => { result.domains = res.data; }).catch(() => {}),
        apiListCollaborators(projectId).then((res) => { result.collaborators = res.data; }).catch(() => {}),
        apiGetShareInfo(projectId).then((res) => { result.passwordRequired = res.data.passwordRequired; }).catch(() => {}),
        apiFetch<{ keys: ApiKeyEntry[] }>(`/projects/${projectId}/api-keys`)
          .then((body) => { result.apiKeyCount = body.keys.length; }).catch(() => {}),
        // Same source the Cloud panel reads — the project context file.
        apiFetch<{ data: { content: string } }>(`/projects/${projectId}/context/knowledge.md`)
          .then((body) => {
            result.supabaseConnected = /## Supabase Connection\n- URL: .+\n- Anon Key: .+/.test(body.data.content);
          }).catch(() => {}),
      ];
      await Promise.allSettled(jobs);
      if (!cancelled) { setData(result); setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [projectId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const project = data?.project;
  const visibility = project?.visibility === "public" ? "public" : "private";
  const activeDomains = (data?.domains ?? []).filter((d) => d.status === "active");
  const pendingDomains = (data?.domains ?? []).filter((d) => d.status !== "active");
  const collaborators = data?.collaborators ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Users className="h-4 w-4 text-muted-foreground" />
          Security map
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          The connections linked to this project and who can open its published app.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {/* ── Connections ── */}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Connections</p>
          <ConnectionCard
            icon={Github}
            title="GitHub"
            status={project?.github_repo_url ? "Connected" : "Not connected"}
            statusTone={project?.github_repo_url ? "ok" : "off"}
            detail={project?.github_repo_url ?? "No repository linked to this project"}
            href={project?.github_repo_url ?? undefined}
          />
          <ConnectionCard
            icon={Database}
            title="Supabase"
            status={data?.supabaseConnected ? "Connected" : "Not connected"}
            statusTone={data?.supabaseConnected ? "ok" : "off"}
            detail={data?.supabaseConnected ? "Database linked to this project" : "No Supabase project linked"}
          />
          <ConnectionCard
            icon={KeyRound}
            title="Project API keys"
            status={data?.apiKeyCount ? `${data.apiKeyCount} active` : "None"}
            statusTone={data?.apiKeyCount ? "ok" : "off"}
            detail={data?.apiKeyCount ? `${data.apiKeyCount} key${data.apiKeyCount === 1 ? "" : "s"} can call this project's API` : "No project API keys created"}
          />
          {(data?.domains ?? []).length === 0 ? (
            <ConnectionCard
              icon={Globe}
              title="Custom domains"
              status="None"
              statusTone="off"
              detail="The app is only reachable on its default domain"
            />
          ) : (
            <ConnectionCard
              icon={Globe}
              title="Custom domains"
              status={activeDomains.length ? `${activeDomains.length} active` : "Verifying"}
              statusTone={activeDomains.length ? "ok" : "warn"}
              detail={
                (data!.domains).map((d) => `${d.domain} (${d.status})`).join(", ")
              }
            />
          )}
        </div>

        {/* ── Who can open the app ── */}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Who can open the app</p>

          {/* Default link */}
          <div className="rounded-lg border bg-muted/30 p-3">
            <div className="flex items-center gap-3">
              <div className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-md",
                visibility === "public" ? "bg-amber-500/10 text-amber-600 dark:text-amber-400" : "bg-green-500/10 text-green-600 dark:text-green-400",
              )}>
                {visibility === "public" ? <LockOpen className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <Link2 className="h-3.5 w-3.5 text-muted-foreground" />
                  Share link
                </p>
                <p className="text-xs text-muted-foreground">
                  {visibility === "public"
                    ? "Anyone with the link can open the project"
                    : "Only workspace members and invited collaborators"}
                  {data?.passwordRequired ? " · password protected" : ""}
                </p>
              </div>
              <span className={cn(
                "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                visibility === "public" ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : "bg-green-500/10 text-green-700 dark:text-green-300",
              )}>
                {visibility === "public" ? "Public" : "Private"}
              </span>
            </div>
          </div>

          {/* Published app */}
          <div className="rounded-lg border bg-muted/30 p-3">
            <div className="flex items-center gap-3">
              <div className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-md",
                project?.published_url ? "bg-green-500/10 text-green-600 dark:text-green-400" : "bg-muted text-muted-foreground",
              )}>
                {project?.published_url ? <ShieldCheck className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">Published app</p>
                <p className="truncate text-xs text-muted-foreground" title={project?.published_url ?? ""}>
                  {project?.published_url
                    ? "Live on the public internet — anyone with the URL"
                    : "Not published — the app is only reachable in the editor"}
                </p>
              </div>
              {project?.published_url && (
                <a
                  href={project.published_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  title="Open the published app"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
            {pendingDomains.length > 0 && (
              <p className="mt-2 rounded-md bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                {pendingDomains.length} custom domain{pendingDomains.length === 1 ? "" : "s"} still verifying — not reachable yet.
              </p>
            )}
          </div>

          {/* Collaborators */}
          <div className="rounded-lg border bg-muted/30 p-3">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                <Users className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">Invited collaborators</p>
                <p className="text-xs text-muted-foreground">
                  {collaborators.length === 0
                    ? "No outside collaborators — workspace members only"
                    : collaborators.map((c) => `${c.display_name || c.email} (${c.role})`).join(", ")}
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {collaborators.length}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
