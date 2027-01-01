export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface DeployDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  projectName: string;
  onStatusChange?: (status: DeployStatus) => void;
  /** Which tab is shown first: "publish" (default) or "settings"
   *  (custom domains — Lovable opens this from the Publish ▾ menu). */
  initialTab?: "publish" | "settings";
}

export type DeployStatus = "idle" | "deploying" | "success" | "error";

export type Step = "configure" | "building" | "deploying" | "success" | "error";

export interface DeployResult {
  deploymentId: string;
  url: string;
  status: string;
  buildTimeMs?: number;
  deployTimeMs?: number;
  durationMs: number;
}

export interface DeployError {
  message: string;
  buildLog?: string;
  deploymentId?: string;
}

export interface DeploymentHistoryItem {
  id: string;
  environment: string;
  status: string;
  url: string | null;
  adapter: string;
  build_time_ms: number | null;
  deploy_time_ms: number | null;
  error_message?: string | null;
  created_at: string;
  updated_at?: string | null;
}

/** Read the session token from the same key the rest of the app uses (lib/api-core). */
function readAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("orbin_access_token") ?? localStorage.getItem("access_token");
}

export function getAuthHeaders(): HeadersInit {
  const token = readAccessToken();
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export function getAuthToken(): string | null {
  return readAccessToken();
}

/** "just now" / "5 min ago" / "2 hours ago" / "Yesterday 11:16" / "Dec 29, 11:16". */
export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const diff = Date.now() - then;
  const min = Math.round(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return `yesterday at ${new Date(then).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  if (days < 7) return `${days} days ago`;
  return new Date(then).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function deploymentStatusLabel(status: string): string {
  switch (status) {
    case "live": return "Live";
    case "rolled_back": return "Superseded";
    case "building": return "Building";
    case "deploying": return "Deploying";
    case "queued": return "Queued";
    case "failed": return "Failed";
    default: return status.replace(/_/g, " ");
  }
}
