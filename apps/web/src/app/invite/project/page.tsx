"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Loader2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { ApiError, apiAcceptProjectInvite, apiGetProjectInvite } from "@/lib/api";

interface InviteDetails {
  projectName: string;
  role: "admin" | "editor" | "viewer";
  email: string;
  inviterName: string | null;
  expiresAt: string;
}

type Status = "loading" | "ready" | "needs-auth" | "accepting" | "success" | "error";

const ROLE_LABELS: Record<InviteDetails["role"], string> = {
  admin: "can edit and manage sharing",
  editor: "can edit the project",
  viewer: "can view the project",
};

function AcceptProjectInvitePageInner() {
  const search = useSearchParams();
  const token = search.get("token") ?? "";
  const { isAuthenticated, isLoading: authLoading } = useAuth();

  const [status, setStatus] = useState<Status>("loading");
  const [invite, setInvite] = useState<InviteDetails | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);

  // The invitation itself is public: the invitee should see what they were
  // invited to (and by whom) before signing in — Lovable-style.
  useEffect(() => {
    if (!token) {
      setStatus("error");
      setErrorMessage("This invite link is missing a token.");
      return;
    }
    let cancelled = false;
    apiGetProjectInvite(token)
      .then((res) => {
        if (cancelled) return;
        setInvite(res.data);
        setStatus("ready");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        let message = "This invitation is invalid, expired, or has been revoked.";
        if (err instanceof ApiError && err.body && typeof err.body === "object") {
          const body = err.body as { error?: string };
          if (body.error) message = body.error;
        }
        setErrorMessage(message);
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const accept = useCallback(() => {
    setStatus("accepting");
    apiAcceptProjectInvite(token)
      .then((res) => {
        setProjectId(res.data.projectId);
        setStatus("success");
      })
      .catch((err: unknown) => {
        let message = "Couldn't accept this invitation.";
        if (err instanceof ApiError && err.body && typeof err.body === "object") {
          const body = err.body as { error?: string };
          if (body.error) message = body.error;
        }
        setErrorMessage(message);
        setStatus("error");
      });
  }, [token]);

  useEffect(() => {
    if (status !== "ready" || authLoading) return;
    if (!isAuthenticated) setStatus("needs-auth");
  }, [status, authLoading, isAuthenticated]);

  const returnTo = token ? `/invite/project?token=${encodeURIComponent(token)}` : "/dashboard";
  const inviter = invite?.inviterName ?? "A teammate";

  return (
    <div className="bg-background text-foreground min-h-screen px-4 py-10 flex items-center justify-center">
      <div className="bg-card border-border w-full max-w-md rounded-2xl border p-8 shadow-sm">
        {(status === "loading" || status === "accepting") && (
          <div className="flex flex-col items-center text-center">
            <Loader2 className="text-muted-foreground h-8 w-8 animate-spin" />
            <h1 className="mt-4 text-lg font-semibold">
              {status === "accepting" ? "Adding you to the project…" : "Loading invitation…"}
            </h1>
          </div>
        )}

        {status === "error" && (
          <div className="flex flex-col items-center text-center">
            <AlertCircle className="h-10 w-10 text-destructive" />
            <h1 className="mt-4 text-xl font-semibold">This invitation isn't available</h1>
            <p className="text-muted-foreground mt-2 text-sm">{errorMessage}</p>
            <Button asChild className="mt-6" variant="outline">
              <Link href="/dashboard">Go to dashboard</Link>
            </Button>
          </div>
        )}

        {(status === "ready" || status === "needs-auth") && invite && (
          <div className="flex flex-col items-center text-center">
            <div className="bg-primary/10 text-primary rounded-full p-3">
              <Users className="h-6 w-6" aria-hidden="true" />
            </div>
            <p className="text-muted-foreground mt-4 text-sm">{inviter} invited you to collaborate on</p>
            <h1 className="mt-1 text-2xl font-semibold break-words">{invite.projectName}</h1>
            <p className="text-muted-foreground mt-3 text-sm">
              You'll join as <span className="text-foreground font-medium">{invite.role}</span> — {ROLE_LABELS[invite.role]}.
            </p>
            <p className="text-muted-foreground mt-1 text-xs">
              Invited to <span className="font-medium">{invite.email}</span>
            </p>
            {status === "needs-auth" ? (
              <div className="mt-6 flex w-full flex-col gap-2">
                <Button asChild className="w-full">
                  <Link href={`/login?returnTo=${encodeURIComponent(returnTo)}`}>Sign in to accept</Link>
                </Button>
                <Button asChild variant="outline" className="w-full">
                  <Link href={`/signup?returnTo=${encodeURIComponent(returnTo)}`}>Create an account</Link>
                </Button>
                <p className="text-muted-foreground mt-2 text-xs">
                  Use <span className="font-medium">{invite.email}</span> — invitations can only be accepted by the invited address.
                </p>
              </div>
            ) : (
              <div className="mt-6 flex w-full flex-col gap-2">
                <Button className="w-full" onClick={accept}>
                  Accept invitation
                </Button>
                <Button asChild variant="ghost" className="w-full">
                  <Link href="/dashboard">Not now</Link>
                </Button>
              </div>
            )}
          </div>
        )}

        {status === "success" && (
          <div className="flex flex-col items-center text-center">
            <CheckCircle2 className="h-10 w-10 text-success" />
            <h1 className="mt-4 text-xl font-semibold">You've joined the project</h1>
            <p className="text-muted-foreground mt-2 text-sm">
              {invite?.projectName} is now in your projects under “Shared with me”.
            </p>
            <Button asChild className="mt-6">
              <Link href={projectId ? `/editor/${projectId}` : "/dashboard"}>Open project</Link>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AcceptProjectInvitePage() {
  return (
    <Suspense fallback={null}>
      <AcceptProjectInvitePageInner />
    </Suspense>
  );
}
