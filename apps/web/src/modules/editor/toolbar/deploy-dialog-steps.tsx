import type { RefObject } from "react";
import {
  Rocket, ExternalLink, Copy, CheckCircle, AlertCircle, Loader2, Clock, RotateCcw, Sparkles,
  ChevronDown, ChevronUp, History, Globe, Link as LinkIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { DeployResult, DeployError, DeploymentHistoryItem, Step } from "./deploy-dialog-types";
import { timeAgo, deploymentStatusLabel } from "./deploy-dialog-types";
import { DomainManager } from "@/modules/settings/components/domain-manager";

function StatusDot({ status }: { status: string }) {
  return <span className={cn("h-2 w-2 shrink-0 rounded-full", status === "live" ? "bg-green-500" : status === "failed" ? "bg-red-500" : status === "rolled_back" ? "bg-amber-500" : status === "building" || status === "deploying" ? "animate-pulse bg-blue-500" : "bg-gray-400")} />;
}

function StatusChip({ status }: { status: string }) {
  const label = deploymentStatusLabel(status);
  return <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium", status === "live" ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" : status === "failed" ? "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400" : status === "rolled_back" ? "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300" : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400")}>{label}</span>;
}

function UrlText({ url, fallback }: { url: string | null; fallback: string }) {
  return <>{url ? url.replace(/^https?:\/\//, "") : fallback}</>;
}

// ─── Configure / Publish panel (Lovable-style) ───────────────

export function ConfigureStep({
  projectName,
  environment,
  setEnvironment,
  loadingHistory,
  historyError,
  history,
  rollingBack,
  rollbackNotice,
  onRetryHistory,
  onRollback,
  onDeploy,
}: {
  projectName: string;
  environment: "production" | "preview";
  setEnvironment: (v: "production" | "preview") => void;
  loadingHistory: boolean;
  historyError: string | null;
  history: DeploymentHistoryItem[];
  rollingBack: string | null;
  rollbackNotice: string | null;
  onRetryHistory: () => void;
  onRollback: (deploymentId: string) => void;
  onDeploy: () => void;
}) {
  const live = history.find(h => h.status === "live" && h.environment === "production") ?? history.find(h => h.status === "live");
  const previous = history.filter(h => h.status === "rolled_back" || (h.status === "live" && h.id !== live?.id));
  const lastLive = history.find(h => h.status === "live" && h.environment === environment);
  return (
    <div className="space-y-5">
      <div className="pr-6">
        <h2 className="text-lg font-semibold">Publish {projectName}</h2>
        <p className="mt-1 text-sm text-muted-foreground">Put the latest version of your project online.</p>
      </div>

      {/* Current live version */}
      <div className="rounded-lg border bg-muted/30 p-3">
        {live ? (
          <div className="flex items-center gap-3">
            <StatusDot status="live" />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1 text-xs text-muted-foreground"><Globe className="h-3 w-3" /> Live · published {timeAgo(live.created_at)}</p>
              <a href={live.url ?? undefined} target="_blank" rel="noopener noreferrer" className="block truncate font-mono text-sm text-foreground hover:underline" title={live.url ?? undefined}>
                <UrlText url={live.url} fallback={live.id.slice(0, 8)} />
              </a>
            </div>
            {live.url && (
              <>
                <button onClick={() => navigator.clipboard.writeText(live.url!)} title="Copy link" className="shrink-0 rounded p-1.5 hover:bg-background"><Copy className="h-4 w-4" /></button>
                <a href={live.url} target="_blank" rel="noopener noreferrer" title="Open site" className="shrink-0 rounded p-1.5 hover:bg-background"><ExternalLink className="h-4 w-4" /></a>
              </>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-3 text-sm text-muted-foreground"><LinkIcon className="h-4 w-4" />Not published yet. Publish to get a public link.</div>
        )}
        {lastLive && environment === "preview" && lastLive.id !== live?.id && (
          <p className="mt-2 text-xs text-muted-foreground">Preview link: <a className="font-mono text-foreground hover:underline" href={lastLive.url ?? undefined} target="_blank" rel="noopener noreferrer"><UrlText url={lastLive.url} fallback="" /></a></p>
        )}
      </div>

      {/* Environment */}
      <div className="space-y-2">
        <label className="text-sm font-medium">Environment</label>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
          {(["production", "preview"] as const).map((env) => (
            <button key={env} onClick={() => setEnvironment(env)} className={cn("rounded-md px-3 py-2 text-sm transition-colors", environment === env ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {env === "production" ? "Live" : "Preview"}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{environment === "production" ? "Updates your live site for every visitor." : "Creates a separate preview link; the live site stays untouched."}</p>
      </div>

      <button onClick={onDeploy} className="flex w-full items-center justify-center gap-2 rounded-md bg-green-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-700">
        <Rocket className="h-4 w-4" />{live && environment === "production" ? "Publish changes" : environment === "production" ? "Publish" : "Publish preview"}
      </button>

      {/* History */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-sm font-medium"><History className="h-4 w-4 text-muted-foreground" />Publish history</p>
          {history.length > 0 && <span className="text-xs text-muted-foreground">{history.length} version{history.length === 1 ? "" : "s"}</span>}
        </div>
        {rollbackNotice && (
          <div role="status" className="flex items-start gap-2 rounded-md border border-green-500/30 bg-green-500/5 p-2 text-xs text-green-700 dark:text-green-400">
            <CheckCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{rollbackNotice}
          </div>
        )}
        <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border p-2">
          {loadingHistory ? (
            <div className="flex items-center justify-center py-6"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
          ) : historyError ? (
            <div className="py-3 text-center text-sm text-muted-foreground">
              {historyError}
              <button onClick={onRetryHistory} className="ml-2 text-brand-500 hover:underline">Retry</button>
            </div>
          ) : history.length === 0 ? (
            <p className="py-3 text-center text-sm text-muted-foreground">No versions published yet</p>
          ) : (
            history.map((item) => {
              const isLive = item.status === "live";
              const canRollback = (item.status === "rolled_back" || (isLive && item.id !== live?.id)) && previous.some(p => p.id === item.id);
              return (
                <div key={item.id} className={cn("flex items-center gap-3 rounded-md border p-2 text-sm", isLive ? "border-green-500/30 bg-green-500/5" : "bg-background")}>
                  <StatusDot status={item.status} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-xs" title={item.url ?? undefined}><UrlText url={item.url} fallback={item.id.slice(0, 8)} /></p>
                    <p className="text-xs text-muted-foreground">
                      {timeAgo(item.created_at)} · {item.environment === "production" ? "live site" : "preview"}
                      {item.build_time_ms != null ? ` · build ${(item.build_time_ms / 1000).toFixed(0)}s` : ""}
                    </p>
                    {item.status === "failed" && item.error_message && <p className="mt-0.5 truncate text-xs text-red-500" title={item.error_message ?? undefined}>{item.error_message}</p>}
                  </div>
                  <StatusChip status={item.status} />
                  {item.url && <a href={item.url} target="_blank" rel="noopener noreferrer" title="Open" className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"><ExternalLink className="h-3.5 w-3.5" /></a>}
                  {canRollback && (
                    <button onClick={() => onRollback(item.id)} disabled={rollingBack !== null} title="Restore this version" className="flex shrink-0 items-center gap-1 rounded border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50">
                      {rollingBack === item.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}Restore
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Settings panel (custom domains — Lovable "Settings" tab) ─

export function SettingsStep({ projectId, liveUrl }: { projectId: string; liveUrl: string | null }) {
  return (
    <div className="space-y-5">
      <div className="pr-6">
        <h2 className="text-lg font-semibold">Publish settings</h2>
        <p className="mt-1 text-sm text-muted-foreground">Connect a custom domain to your published site.</p>
      </div>

      {liveUrl && (
        <div className="flex items-center gap-3 rounded-lg border bg-muted/30 p-3">
          <Globe className="h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">Your site is live at</p>
            <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="block truncate font-mono text-sm text-foreground hover:underline" title={liveUrl}>
              <UrlText url={liveUrl} fallback="" />
            </a>
          </div>
          <button onClick={() => navigator.clipboard.writeText(liveUrl)} title="Copy link" className="shrink-0 rounded p-1.5 hover:bg-background"><Copy className="h-4 w-4" /></button>
          <a href={liveUrl} target="_blank" rel="noopener noreferrer" title="Open site" className="shrink-0 rounded p-1.5 hover:bg-background"><ExternalLink className="h-4 w-4" /></a>
        </div>
      )}

      <DomainManager projectId={projectId} />
    </div>
  );
}

// ─── Building / Deploying Step ──────────────────────────────

export function BuildingStep({
  step, buildLog, showBuildLog, setShowBuildLog, buildLogRef,
}: {
  step: Step;
  buildLog: string;
  showBuildLog: boolean;
  setShowBuildLog: (v: boolean) => void;
  buildLogRef: RefObject<HTMLPreElement | null>;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center gap-3 pt-2">
        <Loader2 className="h-10 w-10 animate-spin text-primary" />
        <p className="font-medium">{step === "building" ? "Building the latest version..." : "Putting it live..."}</p>
        <p className="text-sm text-muted-foreground">Usually under a minute. Keep this tab open.</p>
      </div>
      <div className="flex w-full gap-2">
        {["Building", "Deploying", "Live"].map((label, i) => (
          <div key={label} className="flex-1 space-y-1">
            <div className={cn("h-1.5 rounded-full transition-colors", (step === "building" && i === 0) || (step === "deploying" && i <= 1) ? "bg-primary" : "bg-muted")} />
            <p className={cn("text-center text-xs", (step === "building" && i === 0) || (step === "deploying" && i <= 1) ? "text-foreground" : "text-muted-foreground")}>{label}</p>
          </div>
        ))}
      </div>
      {buildLog && (
        <div className="space-y-1">
          <button onClick={() => setShowBuildLog(!showBuildLog)} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            Build output {showBuildLog ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
          {showBuildLog && (
            <pre ref={buildLogRef} className="max-h-40 overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">{buildLog}</pre>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Success Step ───────────────────────────────────────────

export function SuccessStep({ result, buildLog, showBuildLog, setShowBuildLog, copied, onCopyUrl, onDone, onPublishAgain }: {
  result: DeployResult; buildLog: string; showBuildLog: boolean; setShowBuildLog: (v: boolean) => void; copied: boolean;
  onCopyUrl: () => void; onDone: () => void; onPublishAgain?: () => void;
}) {
  return (
    <div className="space-y-5">
      <div className="flex flex-col items-center gap-3 pt-2">
        <CheckCircle className="h-12 w-12 text-green-600" />
        <div className="text-center">
          <h2 className="text-lg font-semibold">Your site is live!</h2>
          <p className="mt-1 text-sm text-muted-foreground">The latest version is now published.</p>
        </div>
      </div>
      <div className="flex items-center gap-2 rounded-lg bg-muted p-3">
        <span className="flex-1 truncate font-mono text-sm">{result.url}</span>
        <button onClick={onCopyUrl} className="shrink-0 rounded p-1.5 hover:bg-background" title="Copy URL">
          {copied ? <CheckCircle className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
        </button>
        <a href={result.url} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded p-1.5 hover:bg-background" title="Open in new tab">
          <ExternalLink className="h-4 w-4" />
        </a>
      </div>
      <div className="flex justify-center gap-6 text-xs text-muted-foreground">
        {result.buildTimeMs != null && <span>Build: {(result.buildTimeMs / 1000).toFixed(1)}s</span>}
        {result.deployTimeMs != null && <span>Deploy: {(result.deployTimeMs / 1000).toFixed(1)}s</span>}
        <span>Total: {(result.durationMs / 1000).toFixed(1)}s</span>
      </div>
      {buildLog && (
        <div className="space-y-1">
          <button onClick={() => setShowBuildLog(!showBuildLog)} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            Build output {showBuildLog ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
          {showBuildLog && <pre className="max-h-40 overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">{buildLog}</pre>}
        </div>
      )}
      <div className="flex gap-3">
        {onPublishAgain && <button onClick={onPublishAgain} className="flex-1 rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent"><Clock className="mr-1.5 inline h-3.5 w-3.5" />History</button>}
        <a href={result.url} target="_blank" rel="noopener noreferrer" className="flex flex-1 items-center justify-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700">
          <ExternalLink className="h-4 w-4" />View your site
        </a>
        <button onClick={onDone} className="rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent">Done</button>
      </div>
    </div>
  );
}

// ─── Error Step ─────────────────────────────────────────────

export function ErrorStep({ error, buildLog, showBuildLog, setShowBuildLog, onCancel, onTryToFix, onRetry }: {
  error: DeployError; buildLog: string; showBuildLog: boolean; setShowBuildLog: (v: boolean) => void;
  onCancel: () => void; onTryToFix: () => void; onRetry: () => void;
}) {
  return (
    <div className="space-y-5">
      <div className="flex flex-col items-center gap-3 pt-2">
        <AlertCircle className="h-12 w-12 text-destructive" />
        <div className="text-center">
          <h2 className="text-lg font-semibold">Publishing failed</h2>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">{error.message}</p>
        </div>
      </div>
      {(buildLog || error.buildLog) && (
        <div className="space-y-1">
          <button onClick={() => setShowBuildLog(!showBuildLog)} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            Build output {showBuildLog ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
          {showBuildLog && <pre className="max-h-40 overflow-auto rounded-md bg-destructive/10 p-3 font-mono text-xs leading-relaxed text-destructive">{buildLog || error.buildLog}</pre>}
        </div>
      )}
      <div className="flex gap-3">
        <button onClick={onCancel} className="flex-1 rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent">Cancel</button>
        <button onClick={onTryToFix} className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700">
          <Sparkles className="h-3.5 w-3.5" />Fix with AI
        </button>
        <button onClick={onRetry} className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          <RotateCcw className="h-3.5 w-3.5" />Retry
        </button>
      </div>
    </div>
  );
}
