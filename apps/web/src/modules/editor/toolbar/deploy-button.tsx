"use client";

import { useState, useCallback, useEffect } from "react";
import { Rocket, CheckCircle, Loader2, AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { DeployDialog } from "./deploy-dialog";
import type { DeployStatus } from "./deploy-dialog-types";

interface DeployButtonProps {
  projectId: string;
  projectName: string;
  lastDeployedUrl?: string | null;
  className?: string;
  /** Called once when a publish completes so the host editor can refresh
   *  its own published-url state. */
  onPublished?: () => void;
  /** Increment to open the dialog from outside (e.g. the Ctrl/Cmd+Shift+P
   *  editor shortcut). Ignored while a publish is in flight. */
  openSignal?: number;
}

export function DeployButton({
  projectId,
  projectName,
  lastDeployedUrl,
  className,
  onPublished,
  openSignal,
}: DeployButtonProps) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [status, setStatus] = useState<DeployStatus>("idle");

  const handleStatusChange = useCallback((next: DeployStatus) => {
    setStatus(next);
    if (next === "success") onPublished?.();
  }, [onPublished]);

  useEffect(() => {
    if (openSignal && openSignal > 0) setDialogOpen(true);
  }, [openSignal]);

  const statusIcon = {
    idle: <Rocket className="h-4 w-4" />,
    deploying: <Loader2 className="h-4 w-4 animate-spin" />,
    success: <CheckCircle className="h-4 w-4" />,
    error: <AlertCircle className="h-4 w-4" />,
  };

  const statusLabel = {
    idle: "Publish",
    deploying: "Publishing...",
    success: "Live",
    error: "Retry",
  };

  return (
    <>
      <button
        onClick={() => setDialogOpen(true)}
        disabled={status === "deploying"}
        className={cn(
          "inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          "disabled:pointer-events-none disabled:opacity-50",
          status === "success"
            ? "bg-green-600 text-white hover:bg-green-700"
            : status === "error"
              ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
              : "bg-gradient-to-r from-brand-600 to-brand-500 text-white shadow-lg shadow-brand-900/30 hover:brightness-110",
          className
        )}
      >
        {statusIcon[status]}
        {statusLabel[status]}
      </button>

      <DeployDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open && status === "success") {
            setTimeout(() => setStatus("idle"), 2000);
          }
        }}
        projectId={projectId}
        projectName={projectName}
        onStatusChange={handleStatusChange}
      />
    </>
  );
}
