"use client";

/**
 * DomainManager — add / verify / remove custom domains for a project.
 *
 * One implementation shared by Project Settings (Domains tab) and the editor
 * Publish dialog (Settings tab). Lovable-style Add form: while you type, the
 * domain is validated and checked for availability live (debounced), so you
 * see "✓ available" or "✗ already in use" before submitting.
 */
import { useState, useEffect } from "react";
import {
  Globe,
  ExternalLink,
  Trash2,
  Loader2,
  Check,
  Copy,
  Plus,
  AlertCircle,
  ShieldCheck,
  Clock,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  apiListCustomDomains,
  apiAddCustomDomain,
  apiRemoveCustomDomain,
  apiVerifyCustomDomain,
  apiDomainSetup,
  apiCheckDomain,
  type ApiCustomDomain,
  type ApiDomainSetup,
  type ApiDomainCheck,
} from "@/lib/api";

export function DomainManager({
  projectId,
  addToast,
}: {
  projectId: string;
  /** Optional toast hook (Project Settings); the dialog relies on the inline notices. */
  addToast?: (type: "success" | "error", msg: string) => void;
}) {
  const [customDomains, setCustomDomains] = useState<ApiCustomDomain[]>([]);
  const [loading, setLoading] = useState(true);
  const [newDomain, setNewDomain] = useState("");
  const [adding, setAdding] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [setup, setSetup] = useState<ApiDomainSetup | null>(null);
  const [dnsMethod, setDnsMethod] = useState<"cname" | "a" | "aaaa">("cname");
  const [notice, setNotice] = useState<{ type: "success" | "error"; msg: string } | null>(null);

  // ── Live availability check (debounced while typing) ──────────
  const [domainCheck, setDomainCheck] = useState<ApiDomainCheck | null>(null);
  const [checkingDomain, setCheckingDomain] = useState(false);

  useEffect(() => {
    const candidate = newDomain.trim().toLowerCase();
    if (candidate.length < 4) {
      setDomainCheck(null);
      setCheckingDomain(false);
      return;
    }
    let cancelled = false;
    setCheckingDomain(true);
    const timer = setTimeout(async () => {
      try {
        const res = await apiCheckDomain(candidate);
        if (!cancelled) setDomainCheck(res.data);
      } catch {
        if (!cancelled) setDomainCheck(null);
      } finally {
        if (!cancelled) setCheckingDomain(false);
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [newDomain]);

  useEffect(() => {
    apiDomainSetup().then((res) => setSetup(res.data)).catch(() => setSetup(null));
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await apiListCustomDomains(projectId);
        if (!cancelled) setCustomDomains(res.data);
      } catch {
        // Silently fail
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [projectId]);

  useEffect(() => {
    const hasPending = customDomains.some(
      (d) => d.status === "pending" || d.status === "verifying" || d.status === "ssl_pending"
    );
    if (!hasPending) return;

    const interval = setInterval(async () => {
      try {
        const res = await apiListCustomDomains(projectId);
        setCustomDomains(res.data);
      } catch {
        // ignore
      }
    }, 15_000);

    return () => clearInterval(interval);
  }, [projectId, customDomains]);

  const notify = (type: "success" | "error", msg: string) => {
    setNotice({ type, msg });
    addToast?.(type, msg);
  };

  const handleAddDomain = async () => {
    const domain = newDomain.trim().toLowerCase();
    if (!domain) return;

    setAdding(true);
    setNotice(null);
    try {
      const res = await apiAddCustomDomain(projectId, domain);
      setCustomDomains((prev) => [res.data, ...prev]);
      setNewDomain("");
      setDomainCheck(null);
      notify("success", `Domain ${domain} added. Configure your DNS records below.`);
    } catch (err: any) {
      notify("error", err?.body?.error ?? "Failed to add domain");
    } finally {
      setAdding(false);
    }
  };

  const handleVerify = async (domainId: string) => {
    setVerifyingId(domainId);
    setNotice(null);
    try {
      const res = await apiVerifyCustomDomain(domainId);
      setCustomDomains((prev) =>
        prev.map((d) => (d.id === domainId ? res.data : d))
      );
      if (res.data.status === "active") {
        notify("success", `${res.data.domain} is now active!`);
      } else if (res.data.status === "failed") {
        notify("error", res.data.verification_errors ?? "Verification failed");
      }
    } catch (err: any) {
      notify("error", err?.body?.error ?? "Verification check failed");
    } finally {
      setVerifyingId(null);
    }
  };

  const handleRemove = async (domainId: string) => {
    setRemovingId(domainId);
    setNotice(null);
    try {
      await apiRemoveCustomDomain(domainId);
      setCustomDomains((prev) => prev.filter((d) => d.id !== domainId));
      notify("success", "Domain removed");
    } catch (err: any) {
      notify("error", err?.body?.error ?? "Failed to remove domain");
    } finally {
      setRemovingId(null);
    }
  };

  const copyToClipboard = (text: string, field: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  type StatusInfo = { label: string; color: string; icon: React.ReactNode };
  const defaultStatus: StatusInfo = {
    label: "Waiting for DNS",
    color: "bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300",
    icon: <Clock className="h-3 w-3" />,
  };
  const statusConfig: Record<string, StatusInfo> = {
    pending: defaultStatus,
    verifying: {
      label: "Verifying",
      color: "bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300",
      icon: <Loader2 className="h-3 w-3 animate-spin" />,
    },
    ssl_pending: {
      label: "SSL Provisioning",
      color: "bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300",
      icon: <Loader2 className="h-3 w-3 animate-spin" />,
    },
    active: {
      label: "Active",
      color: "bg-green-100 text-green-700 dark:bg-green-900/50 dark:text-green-300",
      icon: <ShieldCheck className="h-3 w-3" />,
    },
    failed: {
      label: "Needs attention",
      color: "bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300",
      icon: <AlertCircle className="h-3 w-3" />,
    },
    removing: {
      label: "Removing",
      color: "bg-gray-100 text-gray-700 dark:bg-gray-900/50 dark:text-gray-300",
      icon: <Loader2 className="h-3 w-3 animate-spin" />,
    },
  };

  const canAdd =
    !adding && domainCheck != null && domainCheck.valid && domainCheck.available;

  return (
    <div className="space-y-5">
      {/* Inline notice (add/remove/verify results — used by the dialog variant) */}
      {notice && (
        <div
          role="status"
          className={cn(
            "flex items-start gap-2 rounded-md border p-2 text-xs",
            notice.type === "success"
              ? "border-green-500/30 bg-green-500/5 text-green-700 dark:text-green-400"
              : "border-destructive/30 bg-destructive/10 text-destructive"
          )}
        >
          {notice.type === "success" ? (
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span className="min-w-0 break-words">{notice.msg}</span>
        </div>
      )}

      {/* Add domain form with live availability check */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <input
              type="text"
              value={newDomain}
              onChange={(e) => { setNewDomain(e.target.value); setNotice(null); }}
              onKeyDown={(e) => e.key === "Enter" && canAdd && handleAddDomain()}
              placeholder="app.example.com"
              aria-label="Domain name"
              className={cn(
                "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 pr-9 text-sm font-mono placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                domainCheck && !domainCheck.valid && "border-destructive/60",
                domainCheck?.available && "border-green-500/60"
              )}
            />
            {checkingDomain && (
              <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-label="Checking availability" />
            )}
            {!checkingDomain && domainCheck?.available && (
              <Check className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-green-600" aria-label="Domain available" />
            )}
            {!checkingDomain && domainCheck && !domainCheck.available && (
              <XCircle className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-destructive" aria-label="Domain unavailable" />
            )}
          </div>
          <button
            onClick={handleAddDomain}
            disabled={!canAdd}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
          >
            {adding ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            Add Domain
          </button>
        </div>
        {/* Live availability status line */}
        {newDomain.trim().length >= 4 && !checkingDomain && domainCheck && (
          <p
            className={cn(
              "flex items-center gap-1.5 text-xs",
              domainCheck.available ? "text-green-600 dark:text-green-400" : "text-destructive"
            )}
            aria-live="polite"
          >
            {domainCheck.available ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span className="font-mono">{domainCheck.domain}</span> is available
              </>
            ) : domainCheck.reason === "in_use" ? (
              <>
                <XCircle className="h-3.5 w-3.5" />
                <span className="font-mono">{domainCheck.domain}</span> is already in use by another project
              </>
            ) : (
              <>
                <XCircle className="h-3.5 w-3.5" />
                Enter a valid domain like app.example.com
              </>
            )}
          </p>
        )}
        {newDomain.trim().length >= 4 && checkingDomain && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking availability…
          </p>
        )}
      </div>

      {loading && (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      )}

      {!loading && customDomains.length === 0 && (
        <div className="rounded-lg border-2 border-dashed p-6 text-center">
          <Globe className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="mt-2 text-sm text-muted-foreground">
            No custom domains configured. Add one above to get started.
          </p>
        </div>
      )}

      {!loading &&
        customDomains.map((d) => {
          const status = statusConfig[d.status] ?? defaultStatus;
          const isVerifying = verifyingId === d.id;
          const isRemoving = removingId === d.id;

          return (
            <div key={d.id} className="rounded-lg border p-4 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <p className="font-mono text-sm font-medium">{d.domain}</p>
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${status.color}`}>
                    {status.icon}
                    {status.label}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {d.status === "active" && (
                    <a
                      href={`https://${d.domain}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      Visit
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {d.status !== "active" && d.status !== "removing" && (
                    <button
                      onClick={() => handleVerify(d.id)}
                      disabled={isVerifying}
                      className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                    >
                      {isVerifying ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      Verify
                    </button>
                  )}
                  <button
                    onClick={() => handleRemove(d.id)}
                    disabled={isRemoving}
                    aria-label={`Remove ${d.domain}`}
                    className="inline-flex items-center gap-1 rounded-md border border-transparent px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                  >
                    {isRemoving ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3 w-3" />
                    )}
                  </button>
                </div>
              </div>

              {d.status !== "active" && d.status !== "removing" && (
                <div className="rounded-lg bg-muted/30 p-4 space-y-3">
                  <div>
                    <h4 className="text-sm font-medium">Configure DNS</h4>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Add one of these records in your domain&apos;s DNS. The CNAME method is recommended for this installation.
                    </p>
                  </div>
                  <div className="grid grid-cols-3 gap-1 rounded-md bg-muted p-1 text-xs">
                    {([
                      ["cname", "CNAME", setup?.cnameKind === "tunnel" ? "Tunnel" : setup?.cnameTarget ? "Platform" : ""],
                      ["a", "A · IPv4", setup?.directIpv4 ? "Direct" : "Unavailable"],
                      ["aaaa", "AAAA · IPv6", setup?.directIpv6 ? "Direct" : "Unavailable"],
                    ] as const).map(([method, label, hint]) => (
                      <button
                        key={method}
                        onClick={() => setDnsMethod(method)}
                        className={cn("rounded px-2 py-1.5 text-center transition-colors", dnsMethod === method ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
                        title={hint ? `${hint} — ${method === "cname" ? (setup?.cnameKind === "tunnel" ? "points at the Cloudflare Tunnel" : "points at this Orbin installation's hostname") : "points straight at the Orbin server"}` : undefined}
                      >
                        {label}
                        {hint === "Unavailable" && <span className="ml-1 text-[10px] text-muted-foreground/70">(n/a)</span>}
                      </button>
                    ))}
                  </div>
                  {dnsMethod === "cname" ? (
                    <>
                      <div className="overflow-hidden rounded-md border">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b bg-muted/50">
                              <th className="px-3 py-2 text-left font-medium">Type</th>
                              <th className="px-3 py-2 text-left font-medium">Name</th>
                              <th className="px-3 py-2 text-left font-medium">Target</th>
                              <th className="w-10 px-2 py-2" />
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              <td className="px-3 py-2 font-mono">CNAME</td>
                              <td className="px-3 py-2 font-mono">{d.domain}</td>
                              <td className="px-3 py-2 font-mono text-xs break-all">{d.cname_target ?? setup?.cnameTarget}</td>
                              <td className="px-2 py-2">
                                <button
                                  onClick={() => copyToClipboard(d.cname_target ?? setup?.cnameTarget ?? "", `cname-${d.id}`)}
                                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                                  title="Copy target"
                                >
                                  {copiedField === `cname-${d.id}` ? (
                                    <Check className="h-3 w-3 text-green-500" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </button>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        The domain must use Cloudflare DNS and the record must be proxied (orange cloud ON).
                        {setup?.cnameKind === "tunnel" ? (
                          <>
                            {" "}Cloudflare routes a <span className="font-mono">cfargotunnel.com</span> CNAME only when the domain is in the <strong>same Cloudflare account</strong> as Orbin&apos;s tunnel
                            {setup?.platformDomain ? <> (the account hosting <span className="font-mono">{setup.platformDomain}</span>)</> : null}. After adding the record, click Verify.
                          </>
                        ) : (
                          <>
                            {" "}The CNAME points at this Orbin installation&apos;s hostname (<span className="font-mono">{setup?.cnameTarget}</span>); Cloudflare proxies the request to this server. After adding the record, click Verify.
                          </>
                        )}
                      </p>
                    </>
                  ) : (
                    <div className="space-y-2 rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                      <p>
                        <span className="font-mono">{dnsMethod === "a" ? "A" : "AAAA"}</span> record: <span className="font-mono">{d.domain}</span> →{" "}
                        <span className="font-mono">{dnsMethod === "a" ? setup?.directIpv4 ?? "not available" : setup?.directIpv6 ?? "not available"}</span>
                      </p>
                      {setup?.tunnelOnly && (
                        <p>
                          A/AAAA records are not available on this installation: Orbin is served through a Cloudflare Tunnel and the server has no public IP address.
                          Use the CNAME method above instead.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {d.verification_errors && d.status !== "active" && d.status !== "removing" && (
                <div className={cn("flex items-start gap-2 rounded-lg p-3", d.status === "failed" ? "bg-destructive/10" : "bg-amber-500/10")}>
                  <AlertCircle className={cn("mt-0.5 h-4 w-4 shrink-0", d.status === "failed" ? "text-destructive" : "text-amber-600 dark:text-amber-300")} />
                  <p className={cn("text-xs", d.status === "failed" ? "text-destructive" : "text-amber-700 dark:text-amber-300")}>{d.verification_errors}</p>
                </div>
              )}

              {d.status === "active" && (
                <div className="flex items-center gap-2 rounded-lg bg-green-50 dark:bg-green-900/20 p-3">
                  <ShieldCheck className="h-4 w-4 text-green-600 dark:text-green-400" />
                  <div>
                    <p className="text-xs font-medium text-green-700 dark:text-green-300">
                      Domain Active — SSL and routing configured via Cloudflare
                    </p>
                    <p className="text-xs text-green-600/70 dark:text-green-400/70">
                      HTTPS certificate managed by Cloudflare. Auto-renews.
                    </p>
                  </div>
                </div>
              )}
            </div>
          );
        })}
    </div>
  );
}
