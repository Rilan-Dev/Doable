/**
 * Dependency audit — Lovable-style Dependencies tab data.
 *
 * Reads the project's package.json (no node_modules needed) and checks every
 * direct dependency against the OSV.dev vulnerability database (the public
 * Google/OpenSSF database behind npm audit). Each vulnerable package is
 * classified critical / high / moderate / low; only critical & high count as
 * "vulnerable", lower-severity advisories stay in the list with a
 * "Reviewed — low risk" marker (mirrors Lovable's EPSS-style exclusions).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

export interface DependencyVulnerability {
  id: string;
  summary: string;
  /** "critical" | "high" | "moderate" | "low" */
  level: string;
  cvss: number | null;
  fixedVersion: string | null;
  url: string;
}

export interface DependencyEntry {
  name: string;
  version: string;
  scope: "dependencies" | "devDependencies";
  vulnerabilities: DependencyVulnerability[];
  /** Highest severity level across advisories, or null when clean. */
  worstLevel: string | null;
}

export interface DependencyAudit {
  packages: DependencyEntry[];
  totalPackages: number;
  vulnerablePackages: number;
  criticalCount: number;
  highCount: number;
  /** "osv" — live results; "offline" — DB unreachable, list without vulns; "none" — no package.json. */
  source: "osv" | "offline" | "none";
  checkedAt: string;
  note?: string;
}

interface OsvBatchResponse {
  results?: Array<{ vulns?: Array<{ id?: string }> } | null>;
}

interface OsvVuln {
  id?: string;
  summary?: string;
  details?: string;
  severity?: Array<{ type?: string; score?: string }>;
  /** GHSA-sourced advisories carry CRITICAL/HIGH/MODERATE/LOW here. */
  database_specific?: { severity?: string };
  affected?: Array<{
    database_specific?: { severity?: string };
    ranges?: Array<{ type?: string; events?: Array<{ fixed?: string }> }>;
  }>;
}

function levelRank(level: string): number {
  return { critical: 4, high: 3, moderate: 2, low: 1 }[level] ?? 0;
}

/** Compute the CVSS 3.1 base score from a vector like
 *  "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L". Returns null when the
 *  vector is missing or unparseable. */
function cvss31BaseScore(vector: string | undefined): number | null {
  if (!vector) return null;
  const metrics: Record<string, string> = {};
  for (const part of vector.split("/")) {
    const idx = part.indexOf(":");
    if (idx <= 0) continue;
    metrics[part.slice(0, idx)] = part.slice(idx + 1);
  }
  const AV = { N: 0.85, A: 0.62, L: 0.55, X: 0.85 }[metrics.AV ?? "X"];
  const AC = { L: 0.77, M: 0.44, H: 0.34, X: 0.77 }[metrics.AC ?? "X"];
  const scopeChanged = (metrics.S ?? "U") === "C";
  const PR = { N: 0.85, L: scopeChanged ? 0.68 : 0.62, H: scopeChanged ? 0.5 : 0.27, X: 0.85 }[metrics.PR ?? "X"];
  const UI = { N: 0.85, R: 0.62, X: 0.85 }[metrics.UI ?? "X"];
  const C = { H: 0.56, L: 0.22, N: 0, X: 0 }[metrics.C ?? "X"];
  const I = { H: 0.56, L: 0.22, N: 0, X: 0 }[metrics.I ?? "X"];
  const A = { H: 0.56, L: 0.22, N: 0, X: 0 }[metrics.A ?? "X"];
  if (AV === undefined || AC === undefined || PR === undefined || UI === undefined ||
      C === undefined || I === undefined || A === undefined) return null;

  const iss = 1 - (1 - C) * (1 - I) * (1 - A);
  const impact = scopeChanged
    ? 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15)
    : 6.42 * iss;
  if (impact <= 0) return 0;
  const exploitability = 8.22 * AV * AC * PR * UI;
  return Math.min(10, Math.ceil((impact + exploitability) * 10) / 10);
}

/** Classify an advisory: GHSA severity word first, otherwise the CVSS 3.1
 *  vector score, otherwise "moderate" (stays in the list with a low-risk
 *  marker — only critical/high count as vulnerable). */
function classify(vuln: OsvVuln): { level: string; cvss: number | null } {
  const word = vuln.database_specific?.severity?.toUpperCase();
  if (word === "CRITICAL") return { level: "critical", cvss: null };
  if (word === "HIGH") return { level: "high", cvss: null };
  if (word === "MODERATE" || word === "MEDIUM") return { level: "moderate", cvss: null };
  if (word === "LOW") return { level: "low", cvss: null };

  const vector = vuln.severity?.find((s) => s.type === "CVSS_V3")?.score
    ?? vuln.severity?.find((s) => s.type === "CVSS_V4")?.score;
  const cvss = cvss31BaseScore(vector);
  if (cvss != null) {
    if (cvss >= 9) return { level: "critical", cvss };
    if (cvss >= 7) return { level: "high", cvss };
    if (cvss >= 4) return { level: "moderate", cvss };
    return { level: "low", cvss };
  }
  return { level: "moderate", cvss: null };
}

function fixedVersionOf(vuln: OsvVuln): string | null {
  const versions: string[] = [];
  for (const affected of vuln.affected ?? []) {
    for (const range of affected.ranges ?? []) {
      for (const event of range.events ?? []) {
        if (event.fixed) versions.push(event.fixed);
      }
    }
  }
  return versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1) ?? null;
}

/** Read package.json direct dependencies for a project directory. */
export async function readDependencies(projectDir: string): Promise<DependencyEntry[]> {
  let pkg: {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  try {
    pkg = JSON.parse(await readFile(path.join(projectDir, "package.json"), "utf-8"));
  } catch {
    return [];
  }
  const entries: DependencyEntry[] = [];
  for (const [name, version] of Object.entries(pkg.dependencies ?? {})) {
    entries.push({ name, version, scope: "dependencies", vulnerabilities: [], worstLevel: null });
  }
  for (const [name, version] of Object.entries(pkg.devDependencies ?? {})) {
    entries.push({ name, version, scope: "devDependencies", vulnerabilities: [], worstLevel: null });
  }
  return entries;
}

/** Audit dependencies against OSV. Never throws — degrades to offline/none. */
export async function auditDependencies(projectDir: string): Promise<DependencyAudit> {
  const checkedAt = new Date().toISOString();
  const entries = await readDependencies(projectDir);

  if (entries.length === 0) {
    return {
      packages: [],
      totalPackages: 0,
      vulnerablePackages: 0,
      criticalCount: 0,
      highCount: 0,
      source: "none",
      checkedAt,
      note: "No package.json found — this project has no npm dependencies to audit.",
    };
  }

  // Keep the query bounded: direct deps capped at 80.
  const toCheck = entries.slice(0, 80);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const batchRes = await fetch("https://api.osv.dev/v1/querybatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          queries: toCheck.map((p) => ({
            package: { name: p.name, ecosystem: "npm" },
            version: p.version.replace(/^[^\d]*/, ""),
          })),
        }),
        signal: controller.signal,
      });
      if (!batchRes.ok) throw new Error(`OSV batch returned ${batchRes.status}`);
      const batch = (await batchRes.json()) as OsvBatchResponse;

      // Fetch details for the first advisory of each hit (bounded).
      const detailFetches: Promise<void>[] = [];
      let fetched = 0;
      batch.results?.forEach((result, i) => {
        const ids = (result?.vulns ?? []).map((v) => v.id).filter((id): id is string => !!id);
        if (ids.length === 0) return;
        const pkg = toCheck[i]!;
        for (const id of ids.slice(0, 3)) {
          if (fetched >= 25) break;
          fetched++;
          detailFetches.push(
            (async () => {
              try {
                const res = await fetch(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`, {
                  signal: controller.signal,
                });
                if (!res.ok) return;
                const vuln = (await res.json()) as OsvVuln;
                const { level, cvss } = classify(vuln);
                pkg.vulnerabilities.push({
                  id: vuln.id ?? id,
                  summary: vuln.summary ?? "Known vulnerability",
                  level,
                  cvss,
                  fixedVersion: fixedVersionOf(vuln),
                  url: `https://osv.dev/vulnerability/${vuln.id ?? id}`,
                });
              } catch {
                // Advisory detail unavailable — keep the id only.
                pkg.vulnerabilities.push({
                  id, summary: "Known vulnerability", level: "moderate", cvss: null,
                  fixedVersion: null, url: `https://osv.dev/vulnerability/${id}`,
                });
              }
            })(),
          );
        }
      });
      await Promise.allSettled(detailFetches);

      for (const pkg of toCheck) {
        pkg.vulnerabilities.sort((a, b) => levelRank(b.level) - levelRank(a.level));
        pkg.worstLevel = pkg.vulnerabilities[0]?.level ?? null;
      }

      const criticalCount = toCheck.filter((p) => p.worstLevel === "critical").length;
      const highCount = toCheck.filter((p) => p.worstLevel === "high").length;
      const vulnerablePackages = toCheck.filter((p) =>
        p.worstLevel === "critical" || p.worstLevel === "high",
      ).length;

      return {
        packages: toCheck,
        totalPackages: entries.length,
        vulnerablePackages,
        criticalCount,
        highCount,
        source: "osv",
        checkedAt,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // OSV unreachable — return the package list without vulnerability data.
    return {
      packages: toCheck,
      totalPackages: entries.length,
      vulnerablePackages: 0,
      criticalCount: 0,
      highCount: 0,
      source: "offline",
      checkedAt,
      note: "Could not reach the OSV vulnerability database from this server — the package list is shown without live checks.",
    };
  }
}
