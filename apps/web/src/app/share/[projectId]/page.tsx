"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { ApiError, apiGetShareInfo, apiJoinSharedProject } from "@/lib/api";

type Status = "loading" | "needs-auth" | "ready" | "joining" | "done" | "error";

/**
 * Landing page for a link-shared project. When the owner set a share password,
 * it is asked here before the visitor is added as a collaborator.
 */
function SharePageInner() {
  const { projectId } = useParams<{ projectId: string }>();
  const router = useRouter();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [status, setStatus] = useState<Status>("loading");
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    apiGetShareInfo(projectId)
      .then((res) => {
        if (cancelled) return;
        setPasswordRequired(res.data.passwordRequired);
        setStatus("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setErrorMessage("This share link is invalid or the project is no longer shared.");
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const join = useCallback(async () => {
    setStatus("joining");
    setErrorMessage("");
    try {
      await apiJoinSharedProject(projectId, password);
      setStatus("done");
      router.replace(`/editor/${projectId}`);
    } catch (err) {
      const body = (err as { body?: { error?: string } }).body;
      setErrorMessage(body?.error ?? "Couldn't open the project. Please try again.");
      setStatus("ready");
    }
  }, [projectId, password, router]);

  if (authLoading || status === "loading" || status === "joining") {
    return (
      <Card>
        <Loader2 className="text-muted-foreground h-8 w-8 animate-spin" />
        <h1 className="mt-4 text-lg font-semibold">{status === "joining" ? "Opening project…" : "Loading…"}</h1>
      </Card>
    );
  }

  if (status === "error") {
    return (
      <Card>
        <AlertCircle className="h-10 w-10 text-destructive" />
        <h1 className="mt-4 text-xl font-semibold">Can't open this project</h1>
        <p className="text-muted-foreground mt-2 text-sm">{errorMessage}</p>
        <Button asChild className="mt-6" variant="outline">
          <Link href="/dashboard">Go to dashboard</Link>
        </Button>
      </Card>
    );
  }

  if (!isAuthenticated) {
    const returnTo = `/share/${encodeURIComponent(projectId)}`;
    return (
      <Card>
        <Lock className="text-primary h-8 w-8" />
        <h1 className="mt-4 text-xl font-semibold">You've been invited to a project</h1>
        <p className="text-muted-foreground mt-2 text-sm">Sign in or create an account to open it.</p>
        <div className="mt-6 flex w-full flex-col gap-2">
          <Button asChild className="w-full">
            <Link href={`/login?returnTo=${encodeURIComponent(returnTo)}`}>Sign in</Link>
          </Button>
          <Button asChild variant="outline" className="w-full">
            <Link href={`/signup?returnTo=${encodeURIComponent(returnTo)}`}>Create an account</Link>
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      {passwordRequired ? (
        <>
          <Lock className="text-primary h-8 w-8" />
          <h1 className="mt-4 text-xl font-semibold">This project is password-protected</h1>
          <p className="text-muted-foreground mt-2 text-sm">Enter the share password to open it.</p>
          <form
            className="mt-6 flex w-full flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void join();
            }}
          >
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
              aria-label="Share password"
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/50"
            />
            {errorMessage && (
              <p role="alert" className="text-xs text-destructive">
                {errorMessage}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={!password}>
              Open project
            </Button>
          </form>
        </>
      ) : (
        <>
          <CheckCircle2 className="h-10 w-10 text-success" />
          <h1 className="mt-4 text-xl font-semibold">Open shared project</h1>
          <p className="text-muted-foreground mt-2 text-sm">You'll join as an editor and can start building right away.</p>
          {errorMessage && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {errorMessage}
            </p>
          )}
          <Button className="mt-6 w-full" onClick={() => void join()}>
            Open project
          </Button>
        </>
      )}
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-background text-foreground min-h-screen px-4 py-10 flex items-center justify-center">
      <div className="bg-card border-border flex w-full max-w-md flex-col items-center rounded-2xl border p-8 text-center shadow-sm">{children}</div>
    </div>
  );
}

export default function ShareProjectPage() {
  return (
    <Suspense fallback={null}>
      <SharePageInner />
    </Suspense>
  );
}
