"use client";

import { useEffect, useState } from "react";
import type { AgentApproval } from "@orbin/shared/types/agent-timeline";
import { apiFetch } from "@/lib/api";

interface ApprovalDetails extends AgentApproval { details: unknown }

export function ApprovalCard({ projectId, approval, onResume }: {
  projectId: string; approval: AgentApproval; onResume?: (id: string) => void;
}) {
  const [current, setCurrent] = useState<AgentApproval>(approval);
  const [details, setDetails] = useState<unknown>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pollVersion, setPollVersion] = useState(0);
  const path = `/projects/${projectId}/chat/approvals/${approval.id}`;

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const { data } = await apiFetch<{ data: ApprovalDetails }>(path);
        if (!alive) return;
        setCurrent(data);
        setDetails(data.details);
        setError("");
        if (["pending", "approved", "executing"].includes(data.status) || (data.deliveryPending && !data.needsContinuation)) {
          timer = setTimeout(refresh, 2000);
        }
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "Could not load approval.");
      }
    };
    void refresh();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [path, pollVersion]);

  async function decide(approve: boolean) {
    setBusy(true);
    setError("");
    try {
      await apiFetch(`${path}/decision`, { method: "POST", body: JSON.stringify({ approve }) });
      const { data } = await apiFetch<{ data: ApprovalDetails }>(path);
      setCurrent(data);
      setDetails(data.details);
      // Refresh the card's polling effect after the decision.
      setPollVersion(v => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record decision.");
    } finally { setBusy(false); }
  }

  return (
    <div className="my-2 rounded-lg border border-amber-500/35 bg-amber-500/5 p-3 text-xs">
      <div className="font-semibold text-foreground">Approval · {current.toolName}</div>
      <div className="mt-1 text-muted-foreground">Status · {current.status}</div>
      {details !== undefined && <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2">{JSON.stringify(details, null, 2)}</pre>}
      {current.status === "pending" && details !== undefined && (
        <div className="mt-2 flex gap-2">
          <button disabled={busy} onClick={() => void decide(true)} className="rounded bg-primary px-3 py-1.5 text-primary-foreground">Approve</button>
          <button disabled={busy} onClick={() => void decide(false)} className="rounded border border-border px-3 py-1.5">Deny</button>
        </div>
      )}
      {current.status === "approved" && <button disabled={busy} onClick={() => void decide(true)} className="mt-2 underline">Continue execution</button>}
      {current.status === "uncertain" && <p className="mt-2 text-amber-600">The action may have run. Check the database before attempting it again.</p>}
      {current.needsContinuation && onResume && (
        <button onClick={() => onResume(current.id)} className="mt-2 rounded bg-primary px-3 py-1.5 text-primary-foreground">Resume agent</button>
      )}
      {error && <p role="alert" className="mt-2 text-red-500">{error}</p>}
    </div>
  );
}
