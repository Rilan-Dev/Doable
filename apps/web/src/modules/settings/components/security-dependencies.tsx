"use client";

/**
 * Dependencies — Lovable-style dependency audit tab.
 *
 * Runs a live check of every direct npm dependency against the OSV.dev
 * vulnerability database (server endpoint GET /projects/:id/security/dependencies).
 * Only critical and high advisories count as vulnerable; lower severities stay
 * in the list with a "Reviewed — low risk" marker, like Lovable's exclusions.
 */
import { useState } from "react";
import {
  PackageSearch, Loader2, RefreshCw, ShieldAlert, ShieldCheck, ExternalLink,
  Copy, Check, AlertTriangle, Info, MinusCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { apiFetch } from "@/lib/api-core";

interface DependencyVulnerability {
  id: string;
  summary: string;
  level: "critical" | "high" | "moderate" | "low";
  cvss: number | null;
  fixedVersion: string | null;
  url: string;
}

interface DependencyEntry {
  name: string;
  version: string;
  scope: "dependencies" | "devDependencies";
  vulnerabilities: DependencyVulnerability[];
  worstLevel: string | null;
}

interface DependencyAudit {
  packages: DependencyEntry[];
  totalPackages: number;
  vulnerablePackages: number;
  criticalCount: number;
  highCount: number;
  source: "osv" | "offline" | "none";
  checkedAt: string;
  note?: string;
}

const LEVEL_STYLE: Record<string, string> = {
  critical: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
  high: "bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300",
  moderate: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  low: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400",
};

function timeAgo(iso: string): string {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function SecurityDependencies({ projectId }: { projectId: string }) {
  const [audit, setAudit] = useState<DependencyAudit | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const runCheck = async () => {
    setLoading(true);
    setError(null);
    try {
      const body = await apiFetch<{ data: DependencyAudit }>(
        `/projects/${projectId}/security/dependencies`
      );
      setAudit(body.data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not run the dependency check.");
    } finally {
      setLoading(false);
    }
  };

  const copyPackageList = () => {
    if (!audit) return;
    const list = audit.packages
      .map((p) => `${p.name}@${p.version}${p.vulnerabilities.length ? ` — ${p.vulnerabilities.map((v) => v.level).join(", ")}` : ""}`)
      .join("\n");
    navigator.clipboard.writeText(list);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-4">
      {/* Header + run button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <PackageSearch className="h-4 w-4 text-muted-foreground" />
            Dependencies
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Checks every npm dependency against the OSV.dev vulnerability database.
            {audit?.checkedAt && <span className="ml-1">Last checked {timeAgo(audit.checkedAt)}.</span>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {audit && audit.source === "osv" && (
            <button
              onClick={copyPackageList}
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title="Copy the package list"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy package list"}
            </button>
          )}
          <button
            onClick={runCheck}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {loading ? "Checking…" : audit ? "Run check again" : "Run dependency check"}
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {audit?.note && (
        <div className="flex items-start gap-2 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
          {audit.source === "none" ? <Info className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />}
          {audit.note}
        </div>
      )}

      {/* Summary chips */}
      {audit && audit.source === "osv" && (
        <div className="flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border bg-muted/40 px-3 py-1 text-xs">
            <PackageSearch className="h-3.5 w-3.5 text-muted-foreground" />
            {audit.totalPackages} packages
          </span>
          <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium", audit.vulnerablePackages > 0 ? "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300" : "border-green-500/30 bg-green-500/10 text-green-700 dark:text-green-300")}>
            {audit.vulnerablePackages > 0 ? <ShieldAlert className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            {audit.vulnerablePackages} vulnerable
          </span>
          {audit.criticalCount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/40 bg-red-500/15 px-3 py-1 text-xs font-medium text-red-700 dark:text-red-300">
              {audit.criticalCount} critical
            </span>
          )}
          {audit.highCount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/40 bg-orange-500/15 px-3 py-1 text-xs font-medium text-orange-700 dark:text-orange-300">
              {audit.highCount} high
            </span>
          )}
        </div>
      )}

      {/* Package list */}
      {audit && audit.packages.length > 0 && (
        <div className="divide-y rounded-lg border">
          {audit.packages.map((p) => {
            const vulnerable = p.worstLevel === "critical" || p.worstLevel === "high";
            const reviewed = p.vulnerabilities.length > 0 && !vulnerable;
            return (
              <div key={`${p.name}-${p.scope}`} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-medium">{p.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">@{p.version}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                    {p.scope === "dependencies" ? "runtime" : "dev"}
                  </span>
                  {vulnerable && (
                    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", LEVEL_STYLE[p.worstLevel!])}>
                      <ShieldAlert className="h-3 w-3" />
                      {p.worstLevel}
                    </span>
                  )}
                  {reviewed && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground" title="Lower-severity advisories that cannot affect a statically published site">
                      <MinusCircle className="h-3 w-3" />
                      Reviewed — low risk
                    </span>
                  )}
                  {!vulnerable && !reviewed && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2 py-0.5 text-[11px] font-medium text-green-700 dark:text-green-300">
                      <ShieldCheck className="h-3 w-3" />
                      No known issues
                    </span>
                  )}
                </div>
                {p.vulnerabilities.length > 0 && (
                  <ul className="space-y-1.5">
                    {p.vulnerabilities.map((v) => (
                      <li key={v.id} className="flex flex-wrap items-start gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-xs">
                        <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase", LEVEL_STYLE[v.level])}>
                          {v.level}
                          {v.cvss != null && <span className="ml-1 font-mono normal-case">{v.cvss.toFixed(1)}</span>}
                        </span>
                        <span className="min-w-0 flex-1 text-muted-foreground">
                          {v.summary}
                          {v.fixedVersion && (
                            <span className="ml-1 text-foreground">
                              Fixed in <span className="font-mono">{v.fixedVersion}</span>
                            </span>
                          )}
                        </span>
                        <a
                          href={v.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 text-muted-foreground hover:text-foreground"
                          title={`Advisory ${v.id}`}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Empty state before the first check */}
      {!audit && !loading && !error && (
        <div className="rounded-lg border-2 border-dashed p-8 text-center">
          <PackageSearch className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm text-muted-foreground">
            Run the dependency check to review this project&apos;s packages for known vulnerabilities.
          </p>
        </div>
      )}
    </div>
  );
}
