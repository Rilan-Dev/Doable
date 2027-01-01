"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DeployDialogProps, DeployResult, DeployError, DeploymentHistoryItem, Step } from "./deploy-dialog-types";
import { API_URL, getAuthHeaders, getAuthToken } from "./deploy-dialog-types";
import { ConfigureStep, BuildingStep, SuccessStep, ErrorStep, SettingsStep } from "./deploy-dialog-steps";

/** Parse one SSE event's payload; the server sends `event: <type>` + `data: <json>`. */
function eventTypeOf(line: string): string | undefined {
  return line.startsWith("event:") ? line.slice(6).trim() : undefined;
}
function eventDataOf(line: string): string | undefined {
  return line.startsWith("data:") ? line.slice(5).trim() : undefined;
}

export function DeployDialog({
  open,
  onOpenChange,
  projectId,
  projectName,
  onStatusChange,
  initialTab = "publish",
}: DeployDialogProps) {
  const [environment, setEnvironment] = useState<"production" | "preview">("production");
  const [step, setStep] = useState<Step>("configure");
  const [tab, setTab] = useState<"publish" | "settings">(initialTab);
  const [result, setResult] = useState<DeployResult | null>(null);
  const [error, setError] = useState<DeployError | null>(null);
  const [copied, setCopied] = useState(false);
  const [buildLog, setBuildLog] = useState("");
  const [showBuildLog, setShowBuildLog] = useState(false);
  const [history, setHistory] = useState<DeploymentHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [rollingBack, setRollingBack] = useState<string | null>(null);
  const [rollbackNotice, setRollbackNotice] = useState<string | null>(null);
  const buildLogRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (buildLogRef.current) {
      buildLogRef.current.scrollTop = buildLogRef.current.scrollHeight;
    }
  }, [buildLog]);

  const resetDialog = useCallback(() => {
    setStep("configure");
    setResult(null);
    setError(null);
    setCopied(false);
    setBuildLog("");
    setShowBuildLog(false);
    setRollbackNotice(null);
  }, []);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const res = await fetch(`${API_URL}/deploy/${projectId}/history?pageSize=20`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setHistory(Array.isArray(data.data) ? data.data : []);
      } else if (res.status === 401) {
        setHistoryError("Your session has expired. Sign in again to publish.");
      } else {
        setHistoryError("Could not load the publish history.");
      }
    } catch {
      setHistoryError("Could not reach the server.");
    } finally { setLoadingHistory(false); }
  }, [projectId]);

  // Lovable-style: the publish history is part of the panel, so load it as
  // soon as the dialog opens and again after every publish / rollback.
  // The dialog opens on the tab the caller asked for (Publish ▾ → Domain & settings).
  useEffect(() => { if (open) { resetDialog(); setTab(initialTab); loadHistory(); } }, [open, loadHistory, resetDialog, initialTab]);

  const handleSSEEvent = (type: string, data: Record<string, unknown>) => {
    switch (type) {
      case "status": {
        const s = data.step as string;
        if (s === "building") setStep("building");
        else if (s === "deploying") setStep("deploying");
        break;
      }
      case "log":
        setBuildLog((prev) => prev + (data.text as string));
        break;
      case "complete":
        setResult({
          deploymentId: data.deploymentId as string, url: data.url as string,
          status: data.status as string, buildTimeMs: data.buildTimeMs as number,
          deployTimeMs: data.deployTimeMs as number, durationMs: data.durationMs as number,
        });
        setStep("success"); onStatusChange?.("success"); void loadHistory(); break;
      case "error":
        setError({
          message: (data.errorMessage as string) ?? "Deployment failed",
          buildLog: typeof data.buildLog === "string" ? data.buildLog : undefined,
          deploymentId: data.deploymentId as string | undefined,
        });
        setStep("error"); onStatusChange?.("error"); break;
      default:
        break;
    }
  };

  const handleDeploy = async () => {
    setStep("building"); setBuildLog(""); setError(null); onStatusChange?.("deploying");
    try {
      const token = getAuthToken();
      const res = await fetch(`${API_URL}/deploy/${projectId}/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ environment }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: "Deployment failed" }));
        setStep("error");
        const message = res.status === 401
          ? "Your session has expired. Sign in again, then publish."
          : data.error ?? "Deployment failed";
        setError({ message, buildLog: data.data?.buildLog, deploymentId: data.data?.deploymentId });
        onStatusChange?.("error"); return;
      }
      const contentType = res.headers.get("content-type") ?? "";
      if (contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        // `event:` and `data:` lines can land in different network chunks, so
        // the pending event type must survive across reads.
        let eventType = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) { eventType = ""; continue; }
            const ev = eventTypeOf(trimmed);
            if (ev !== undefined) { eventType = ev; continue; }
            const raw = eventDataOf(trimmed);
            if (raw === undefined) continue;
            let payload: Record<string, unknown> = {};
            try { payload = JSON.parse(raw); } catch { continue; }
            const type = eventType || (typeof payload.type === "string" ? payload.type : "");
            const data = (payload.data && typeof payload.data === "object" ? payload.data : payload) as Record<string, unknown>;
            handleSSEEvent(type, data);
            eventType = "";
          }
        }
      } else {
        const data = await res.json();
        if (data.error) { setStep("error"); setError({ message: data.error, buildLog: data.data?.buildLog, deploymentId: data.data?.deploymentId }); onStatusChange?.("error"); }
        else { setResult(data.data); setStep("success"); onStatusChange?.("success"); void loadHistory(); }
      }
    } catch (err) {
      setStep("error"); setError({ message: err instanceof Error ? err.message : "Network error" }); onStatusChange?.("error");
    }
  };

  /** Restore a previous successful release (POST /deploy/:projectId/rollback/:deploymentId). */
  const handleRollback = async (deploymentId: string) => {
    setRollingBack(deploymentId);
    setRollbackNotice(null);
    try {
      const res = await fetch(`${API_URL}/deploy/${projectId}/rollback/${deploymentId}`, { method: "POST", headers: getAuthHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setRollbackNotice(data.error ?? "Could not restore this version."); return; }
      setRollbackNotice(`Restored the release from ${data.data?.url ?? "that version"}. It is live now.`);
      await loadHistory();
    } catch {
      setRollbackNotice("Could not reach the server.");
    } finally { setRollingBack(null); }
  };

  const handleTryToFix = () => {
    const errorContext = ["My deployment failed with the following error:", error?.message, error?.buildLog ? `\nBuild log:\n${error.buildLog}` : ""].filter(Boolean).join("\n");
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("orbin:deploy-error", { detail: { message: errorContext, projectId } }));
    }
    resetDialog(); onOpenChange(false);
  };

  const copyUrl = () => {
    if (result?.url) { navigator.clipboard.writeText(result.url); setCopied(true); setTimeout(() => setCopied(false), 2000); }
  };

  const handleDone = () => { resetDialog(); onOpenChange(false); };
  const busy = step === "building" || step === "deploying";

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={() => { if (!busy) handleDone(); }} />
      <div role="dialog" aria-modal="true" aria-label="Publish" className="relative z-10 w-full max-w-lg rounded-xl border bg-background p-6 shadow-lg">
        {!busy && (
          <button onClick={handleDone} aria-label="Close" className="absolute right-4 top-4 text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>
        )}
        {step === "configure" && (
          <>
            {/* Lovable-style tab bar: Publish | Settings */}
            <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
              {(["publish", "settings"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={cn("rounded-md px-3 py-1.5 text-sm transition-colors", tab === t ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  {t === "publish" ? "Publish" : "Settings"}
                </button>
              ))}
            </div>
            {tab === "publish" ? (
              <ConfigureStep
                projectName={projectName}
                environment={environment}
                setEnvironment={setEnvironment}
                loadingHistory={loadingHistory}
                historyError={historyError}
                history={history}
                rollingBack={rollingBack}
                rollbackNotice={rollbackNotice}
                onRetryHistory={loadHistory}
                onRollback={handleRollback}
                onDeploy={handleDeploy}
              />
            ) : (
              <SettingsStep
                projectId={projectId}
                liveUrl={history.find(h => h.status === "live" && h.environment === "production")?.url ?? history.find(h => h.status === "live")?.url ?? null}
              />
            )}
          </>
        )}
        {(step === "building" || step === "deploying") && (
          <BuildingStep step={step} buildLog={buildLog} showBuildLog={showBuildLog} setShowBuildLog={setShowBuildLog} buildLogRef={buildLogRef} />
        )}
        {step === "success" && result && (
          <SuccessStep result={result} buildLog={buildLog} showBuildLog={showBuildLog} setShowBuildLog={setShowBuildLog} copied={copied} onCopyUrl={copyUrl} onDone={handleDone} onPublishAgain={() => { resetDialog(); void loadHistory(); }} />
        )}
        {step === "error" && error && (
          <ErrorStep error={error} buildLog={buildLog} showBuildLog={showBuildLog} setShowBuildLog={setShowBuildLog} onCancel={handleDone} onTryToFix={handleTryToFix} onRetry={handleDeploy} />
        )}
      </div>
    </div>
  );
}
