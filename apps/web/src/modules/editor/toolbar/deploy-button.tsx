"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import {
  Rocket, CheckCircle, Loader2, AlertCircle, ChevronDown, ExternalLink, Copy, Globe, Check,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { DeployDialog } from "./deploy-dialog";
import type { DeployStatus } from "./deploy-dialog-types";

interface DeployButtonProps {
  projectId: string;
  projectName: string;
  /** Live URL of the last production publish — when set the button reads
   *  "Update" and gets a chevron with publishing options (Lovable-style). */
  publishedUrl?: string | null;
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
  publishedUrl,
  className,
  onPublished,
  openSignal,
}: DeployButtonProps) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogTab, setDialogTab] = useState<"publish" | "settings">("publish");
  const [status, setStatus] = useState<DeployStatus>("idle");
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const handleStatusChange = useCallback((next: DeployStatus) => {
    setStatus(next);
    if (next === "success") onPublished?.();
  }, [onPublished]);

  useEffect(() => {
    if (openSignal && openSignal > 0) {
      setDialogTab("publish");
      setDialogOpen(true);
    }
  }, [openSignal]);

  // Close the options dropdown on any outside click.
  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [menuOpen]);

  const openDialog = (tab: "publish" | "settings") => {
    setMenuOpen(false);
    setDialogTab(tab);
    setDialogOpen(true);
  };

  const copyLink = () => {
    if (!publishedUrl) return;
    navigator.clipboard.writeText(publishedUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const statusIcon = {
    idle: <Rocket className="h-4 w-4" />,
    deploying: <Loader2 className="h-4 w-4 animate-spin" />,
    success: <CheckCircle className="h-4 w-4" />,
    error: <AlertCircle className="h-4 w-4" />,
  };

  const published = !!publishedUrl;
  const statusLabel = {
    idle: published ? "Update" : "Publish",
    deploying: "Publishing...",
    success: "Update",
    error: "Retry",
  };

  const tone = cn(
    status === "success"
      ? "bg-green-600 text-white hover:bg-green-700"
      : status === "error"
        ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
        : "bg-gradient-to-r from-brand-600 to-brand-500 text-white shadow-lg shadow-brand-900/30 hover:brightness-110",
  );

  return (
    <>
      <div className={cn("inline-flex items-stretch", className)} ref={menuRef}>
        <button
          onClick={() => openDialog("publish")}
          disabled={status === "deploying"}
          aria-label={statusLabel[status]}
          className={cn(
            "inline-flex items-center gap-2 px-4 py-2 text-sm font-medium transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            "disabled:pointer-events-none disabled:opacity-50",
            published ? "rounded-l-md" : "rounded-md",
            tone,
          )}
        >
          {statusIcon[status]}
          {statusLabel[status]}
        </button>

        {/* Chevron with publishing options — appears once the project is published */}
        {published && (
          <div className="relative flex">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              disabled={status === "deploying"}
              aria-label="Publish options"
              aria-expanded={menuOpen}
              className={cn(
                "inline-flex items-center rounded-r-md border-l border-white/20 px-1.5 text-white transition-colors",
                "disabled:pointer-events-none disabled:opacity-50",
                tone,
              )}
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>

            {menuOpen && (
              <div role="menu" className="absolute right-0 top-full z-50 mt-1 w-56 rounded-lg border border-border bg-muted py-1 shadow-xl">
                <button
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); if (publishedUrl) window.open(publishedUrl, "_blank", "noopener"); }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-foreground hover:bg-accent"
                >
                  <ExternalLink className="h-4 w-4 flex-shrink-0" />
                  View your site
                </button>
                <button
                  role="menuitem"
                  onClick={() => { copyLink(); setMenuOpen(false); }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-foreground hover:bg-accent"
                >
                  {copiedLink ? <Check className="h-4 w-4 flex-shrink-0 text-green-500" /> : <Copy className="h-4 w-4 flex-shrink-0" />}
                  {copiedLink ? "Link copied" : "Copy link"}
                </button>
                <div className="my-1 border-t border-border" />
                <button
                  role="menuitem"
                  onClick={() => openDialog("settings")}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-foreground hover:bg-accent"
                >
                  <Globe className="h-4 w-4 flex-shrink-0" />
                  Domain &amp; settings
                </button>
              </div>
            )}
          </div>
        )}
      </div>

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
        initialTab={dialogTab}
      />
    </>
  );
}
