"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { AlertCircle, GitFork, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { apiGetShareInfo, apiRemixSharedProject } from "@/lib/api";

type Status = "loading" | "needs-auth" | "ready" | "remixing" | "unavailable" | "error";

/** Public "remix" link: copy a project the owner opened for remixing into your own workspace. */
function RemixPageInner() {
  const { projectId } = useParams<{ projectId: string }>();
  const router = useRouter();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [status, setStatus] = useState<Status>("loading");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    apiGetShareInfo(projectId)
      .then((res) => {
        if (cancelled) return;
        setStatus(res.data.remixEnabled ? "ready" : "unavailable");
      })
      .catch(() => {
        if (cancelled) return;
        setStatus("unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const remix = useCallback(async () => {
    setStatus("remixing");
    setErrorMessage("");
    try {
      const res = await apiRemixSharedProject(projectId);
      router.replace(`/editor/${res.data.id}`);
    } catch (err) {
      const body = (err as { body?: { error?: string } }).body;
      setErrorMessage(body?.error ?? "Couldn't remix this project. Please try again.");
      setStatus("error");
    }
  }, [projectId, router]);

  if (authLoading || status === "loading" || status === "remixing") {
    return (
      <Card>
        <Loader2 className="text-muted-foreground h-8 w-8 animate-spin" />
        <h1 className="mt-4 text-lg font-semibold">{status === "remixing" ? "Creating your copy…" : "Loading…"}</h1>
      </Card>
    );
  }

  if (status === "unavailable") {
    return (
      <Card>
        <AlertCircle className="h-10 w-10 text-destructive" />
        <h1 className="mt-4 text-xl font-semibold">This project isn't open for remixing</h1>
        <p className="text-muted-foreground mt-2 text-sm">Ask the owner to enable “Allow anyone with the link to remix”.</p>
        <Button asChild className="mt-6" variant="outline">
          <Link href="/dashboard">Go to dashboard</Link>
        </Button>
      </Card>
    );
  }

  if (!isAuthenticated) {
    const returnTo = `/remix/${encodeURIComponent(projectId)}`;
    return (
      <Card>
        <GitFork className="text-primary h-8 w-8" />
        <h1 className="mt-4 text-xl font-semibold">Remix this project</h1>
        <p className="text-muted-foreground mt-2 text-sm">Sign in or create an account to save your own copy.</p>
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
      <GitFork className="text-primary h-8 w-8" />
      <h1 className="mt-4 text-xl font-semibold">Remix this project</h1>
      <p className="text-muted-foreground mt-2 text-sm">This creates an independent copy in your workspace. The original is not changed.</p>
      {errorMessage && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {errorMessage}
        </p>
      )}
      <Button className="mt-6 w-full" onClick={() => void remix()}>
        Remix to my workspace
      </Button>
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

export default function RemixProjectPage() {
  return (
    <Suspense fallback={null}>
      <RemixPageInner />
    </Suspense>
  );
}
