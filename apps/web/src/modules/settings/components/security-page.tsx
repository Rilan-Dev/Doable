"use client";

/**
 * Security page — Lovable-style tabs (Findings, Dependencies, Map) plus all
 * existing Orbin security features (the audit scanner under Findings, and
 * Keys & Access for API keys / rate limiting / connector allowlist).
 */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { SecurityPanel } from "@/modules/editor/panels/security-panel";
import { SecurityDependencies } from "./security-dependencies";
import { SecurityMap } from "./security-map";
import { SecurityTab } from "./project-settings-security";

type SecuritySection = "findings" | "dependencies" | "map" | "keys";

const SECTIONS: { id: SecuritySection; label: string }[] = [
  { id: "findings", label: "Findings" },
  { id: "dependencies", label: "Dependencies" },
  { id: "map", label: "Map" },
  { id: "keys", label: "Keys & Access" },
];

export function SecurityPage({
  projectId,
  addToast,
}: {
  projectId: string;
  addToast: (type: "success" | "error", msg: string) => void;
}) {
  const [section, setSection] = useState<SecuritySection>("findings");

  return (
    <div className="space-y-5">
      {/* Tab bar */}
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:grid-cols-4">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            onClick={() => setSection(s.id)}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm transition-colors",
              section === s.id
                ? "bg-background font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {s.label}
          </button>
        ))}
      </div>

      {section === "findings" && (
        <div className="h-[70vh] overflow-hidden rounded-lg border">
          <SecurityPanel projectId={projectId} />
        </div>
      )}
      {section === "dependencies" && <SecurityDependencies projectId={projectId} />}
      {section === "map" && <SecurityMap projectId={projectId} />}
      {section === "keys" && <SecurityTab projectId={projectId} addToast={addToast} />}
    </div>
  );
}
