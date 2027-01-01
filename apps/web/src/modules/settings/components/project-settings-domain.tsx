"use client";

import { ExternalLink } from "lucide-react";
import { type ApiProject } from "@/lib/api";
import { SectionCard } from "./project-settings-shared";
import { DomainManager } from "./domain-manager";
import { PUBLISH_DOMAIN, projectPublishedHostname } from "@/lib/publish-domain";

// ═══════════════════════════════════════════════════════════════
// CUSTOM DOMAIN TAB
// ═══════════════════════════════════════════════════════════════

export function DomainTab({
  project,
  addToast,
}: {
  project: ApiProject;
  addToast: (type: "success" | "error", msg: string) => void;
}) {
  return (
    <div className="space-y-6">
      {/* Default Domain */}
      <SectionCard title="Default Domain" description={`Your project is always accessible at its .${PUBLISH_DOMAIN} subdomain.`}>
        <div className="flex items-center justify-between rounded-lg bg-muted/30 p-4">
          <div>
            <p className="text-sm font-medium">Default URL</p>
            <p className="mt-0.5 font-mono text-sm text-muted-foreground">
              {projectPublishedHostname(project)}
            </p>
          </div>
          <a
            href={`https://${projectPublishedHostname(project)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            Visit
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </SectionCard>

      {/* Custom Domain — one shared implementation with the Publish dialog */}
      <SectionCard title="Custom Domain" description="Serve your published site from your own domain name.">
        <DomainManager projectId={project.id} addToast={addToast} />
      </SectionCard>
    </div>
  );
}
