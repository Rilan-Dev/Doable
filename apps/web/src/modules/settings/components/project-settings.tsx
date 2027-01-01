"use client";

import { useState, useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { apiGetProject, type ApiProject } from "@/lib/api";
import { McpPanel } from "@/modules/settings/components/mcp-panel";
import { SkillsRulesPanel } from "@/modules/settings/components/skills-rules-panel";
import { ToastContainer } from "@/components/ui/toast-container";
import { useToasts } from "@/hooks/use-toasts";
import {
  type Tab,
  SECTIONS,
  EXTRA_SECTIONS,
  SectionCard,
  SettingsLoadingSkeleton,
} from "./project-settings-shared";
import { GeneralTab, IntegrationsPanelWrapper } from "./project-settings-general";
import { ContextFilesTab } from "./project-settings-context";
import { DomainTab } from "./project-settings-domain";
import { SeoTab } from "./project-settings-seo";
import { EnvironmentsTab, DangerTab } from "./project-settings-tabs";
import { SecurityTab } from "./project-settings-security";
import { DatabaseTab } from "@/modules/settings/database/database-tab";
import { OrbinAiTab } from "./project-settings-orbin-ai";
import { AnalyticsPanel } from "@/modules/editor/panels/analytics-panel";
import { HistoryPanel } from "@/modules/editor/panels/history-panel";
import { CloudPanel } from "@/modules/editor/panels/cloud-panel";
import { FilesPanel } from "@/modules/editor/panels/files-panel";
import { SpeedPanel } from "@/modules/editor/panels/speed-panel";
import { BuildPanel } from "@/modules/editor/build/BuildPanel";
import { RuntimePanel } from "@/modules/editor/components/runtime-panel";
import { UsersTab, UsageTab, PaymentsTab, DeveloperTab, StorageTab, SecretsTab, WorkflowsTab, EmailsTab } from "./project-settings-sections";

// ─── Main Component ─────────────────────────────────────────

interface ProjectSettingsProps {
  projectId: string;
  /** Editor chat hook — lets the embedded Speed panel send "fix with AI" prompts. */
  onSendMessage?: (message: string) => void;
  /** Switches the editor into visual Design mode (the Design section's button). */
  onOpenDesignMode?: () => void;
}

/** Legacy deep links keep working against the new section ids. */
function sectionFromUrl(): Tab {
  if (typeof window === "undefined") return "settings";
  const tab = new URLSearchParams(window.location.search).get("tab");
  const remap: Record<string, Tab> = {
    general: "settings",
    integrations: "connectors",
    mcp: "connectors",
    "orbin-ai": "orbin-ai",
    analytics: "analytics", database: "database", users: "users", storage: "storage",
    secrets: "secrets", payments: "payments", workflows: "workflows", emails: "emails",
    domain: "domain", connectors: "connectors", security: "security", usage: "usage",
    settings: "settings", developer: "developer", seo: "seo", context: "context",
    skills: "skills", environments: "environments", danger: "danger",
    history: "history", cloud: "cloud", files: "files", build: "build",
    speed: "speed", runtime: "runtime", design: "design",
  };
  return (tab && remap[tab]) || "settings";
}

export function ProjectSettings({ projectId, onSendMessage, onOpenDesignMode }: ProjectSettingsProps) {
  const [activeTab, setActiveTab] = useState<Tab>(sectionFromUrl);
  const [project, setProject] = useState<ApiProject | null>(null);
  const [loading, setLoading] = useState(true);
  const { toasts, addToast, dismissToast } = useToasts();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    apiGetProject(projectId)
      .then(({ data }) => {
        if (!cancelled) {
          setProject(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          addToast("error", err instanceof Error ? err.message : "Failed to load project");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [projectId, addToast]);

  if (loading) {
    return <SettingsLoadingSkeleton />;
  }

  if (!project) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <AlertTriangle className="mb-3 h-10 w-10 text-muted-foreground" />
        <p className="text-lg font-medium">Project not found</p>
        <p className="mt-1 text-sm text-muted-foreground">
          The project may have been deleted or you don&apos;t have access to it.
        </p>
      </div>
    );
  }

  const workspaceId = project.workspace_id;

  return (
    <div className="space-y-6">
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      <div className="flex flex-col gap-6 lg:flex-row">
        {/* Section navigation — Lovable-style sidebar */}
        <nav aria-label="Project settings" className="lg:w-56 lg:shrink-0">
          <ul className="flex gap-1 overflow-x-auto rounded-lg border bg-muted/50 p-1 lg:flex-col lg:overflow-visible lg:p-1.5">
            {SECTIONS.map((tab) => {
              const Icon = tab.icon;
              return (
                <li key={tab.id}>
                  <button
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      "flex w-full items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors",
                      activeTab === tab.id
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {tab.label}
                  </button>
                </li>
              );
            })}
            <li aria-hidden className="my-1 hidden border-t lg:block" />
            {EXTRA_SECTIONS.map((tab) => {
              const Icon = tab.icon;
              return (
                <li key={tab.id}>
                  <button
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      "flex w-full items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors",
                      activeTab === tab.id
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {tab.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Section content */}
        <div className="min-w-0 flex-1">
          {activeTab === "settings" && (
            <GeneralTab
              project={project}
              onUpdate={(updated) => setProject(updated)}
              addToast={addToast}
            />
          )}
          {activeTab === "analytics" && (
            <div className="h-[70vh] overflow-hidden rounded-lg border">
              <AnalyticsPanel projectId={projectId} onClose={() => setActiveTab("settings")} />
            </div>
          )}
          {activeTab === "history" && (
            <div className="h-[70vh] overflow-hidden rounded-lg border">
              <HistoryPanel projectId={projectId} onClose={() => setActiveTab("settings")} />
            </div>
          )}
          {activeTab === "cloud" && (
            <div className="h-[70vh] overflow-hidden rounded-lg border">
              <CloudPanel projectId={projectId} onClose={() => setActiveTab("settings")} />
            </div>
          )}
          {activeTab === "files" && (
            <div className="h-[70vh] overflow-hidden rounded-lg border">
              <FilesPanel projectId={projectId} onClose={() => setActiveTab("settings")} />
            </div>
          )}
          {activeTab === "build" && (
            <div className="h-[70vh] overflow-hidden rounded-lg border">
              <BuildPanel projectId={projectId} />
            </div>
          )}
          {activeTab === "speed" && (
            <div className="h-[70vh] overflow-hidden rounded-lg border">
              <SpeedPanel
                projectId={projectId}
                onClose={() => setActiveTab("settings")}
                onSendMessage={onSendMessage ?? (() => {})}
              />
            </div>
          )}
          {activeTab === "runtime" && (
            <div className="h-[70vh] overflow-hidden rounded-lg border">
              <RuntimePanel projectId={projectId} />
            </div>
          )}
          {activeTab === "database" && <DatabaseTab projectId={projectId} />}
          {activeTab === "users" && workspaceId && <UsersTab workspaceId={workspaceId} />}
          {activeTab === "storage" && <StorageTab />}
          {activeTab === "secrets" && <SecretsTab />}
          {activeTab === "orbin-ai" && workspaceId && (
            <OrbinAiTab projectId={projectId} workspaceId={workspaceId} addToast={addToast} />
          )}
          {activeTab === "payments" && workspaceId && <PaymentsTab workspaceId={workspaceId} />}
          {activeTab === "workflows" && <WorkflowsTab />}
          {activeTab === "emails" && <EmailsTab />}
          {activeTab === "domain" && (
            <div className="space-y-6">
              <DomainTab project={project} addToast={addToast} />
              <SeoTab project={project} addToast={addToast} />
            </div>
          )}
          {activeTab === "connectors" && (
            <div className="space-y-6">
              <IntegrationsPanelWrapper projectId={projectId} />
              {workspaceId && <McpPanel workspaceId={workspaceId} />}
            </div>
          )}
          {activeTab === "security" && (
            <SecurityTab projectId={projectId} addToast={addToast} />
          )}
          {activeTab === "usage" && workspaceId && <UsageTab workspaceId={workspaceId} />}
          {activeTab === "developer" && (
            <DeveloperTab onOpenSecurity={() => setActiveTab("security")} />
          )}

          {/* Additional Orbin sections */}
          {activeTab === "seo" && <SeoTab project={project} addToast={addToast} />}
          {activeTab === "context" && (
            <ContextFilesTab projectId={projectId} addToast={addToast} />
          )}
          {activeTab === "skills" && workspaceId && (
            <SectionCard title="Skills & Rules" description="Manage reusable skills and rules that shape how the AI works across your workspace.">
              <SkillsRulesPanel workspaceId={workspaceId} />
            </SectionCard>
          )}
          {activeTab === "environments" && <EnvironmentsTab project={project} />}
          {activeTab === "design" && (
            <SectionCard
              title="Design"
              description="Visually edit your app inside the preview — select any element, restyle or rewrite it, and let the AI handle the code."
            >
              <div className="flex flex-col items-start gap-4 rounded-lg bg-muted/30 p-4">
                <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                  <span className="rounded-full border px-2.5 py-1">Click to select elements</span>
                  <span className="rounded-full border px-2.5 py-1">Live style + text editing</span>
                  <span className="rounded-full border px-2.5 py-1">AI-assisted changes</span>
                </div>
                <button
                  onClick={onOpenDesignMode}
                  disabled={!onOpenDesignMode}
                  className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
                >
                  Open Design mode
                </button>
                {!onOpenDesignMode && (
                  <p className="text-xs text-muted-foreground">Design mode is only available inside the editor.</p>
                )}
              </div>
            </SectionCard>
          )}
          {activeTab === "danger" && <DangerTab project={project} addToast={addToast} />}
        </div>
      </div>
    </div>
  );
}
