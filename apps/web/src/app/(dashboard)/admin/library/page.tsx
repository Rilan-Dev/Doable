"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { usePlatformAdmin } from "@/hooks/use-platform-admin";

type Kind = "components" | "embeds";
type Entry = {
  id: string; name: string; owner_name: string | null; owner_email: string | null;
  is_public?: boolean; featured?: boolean; category?: string; is_active?: boolean;
  api_key_required?: boolean; component_name?: string; slug?: string;
};

export default function LibraryModerationPage() {
  const { isPlatformAdmin } = usePlatformAdmin();
  const [kind, setKind] = useState<Kind>("components");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [issuedKey, setIssuedKey] = useState("");
  const requestId = useRef(0);

  const load = useCallback(async () => {
    if (!isPlatformAdmin) return;
    const id = ++requestId.current;
    setBusy(true); setError("");
    try {
      const result = await apiFetch<{ data: Entry[]; nextOffset: number | null }>(
        `/admin/library/${kind}?limit=30&offset=${offset}&q=${encodeURIComponent(query)}`,
      );
      if (id === requestId.current) { setEntries(result.data); setNextOffset(result.nextOffset); }
    } catch (e) {
      if (id === requestId.current) setError(e instanceof Error ? e.message : "Could not load library");
    } finally { if (id === requestId.current) setBusy(false); }
  }, [isPlatformAdmin, kind, offset, query]);
  useEffect(() => { void load(); return () => { requestId.current++; }; }, [load]);

  async function change(entry: Entry, fields?: Record<string, boolean>) {
    if (!fields && !window.confirm(`Permanently delete ${entry.name}? This can also remove related data.`)) return;
    setBusy(true); setError(""); setIssuedKey("");
    try {
      const result = await apiFetch<{ data: { apiKey?: string } }>(`/admin/library/${kind}/${entry.id}`, {
        method: fields ? "PATCH" : "DELETE", ...(fields ? { body: JSON.stringify(fields) } : {}),
      });
      if (result.data.apiKey) setIssuedKey(result.data.apiKey);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Moderation failed"); setBusy(false); }
  }
  function submit(event: FormEvent) { event.preventDefault(); setOffset(0); setQuery(search.trim()); }
  if (!isPlatformAdmin) return <main className="p-8">Platform admin access required.</main>;
  return <main className="mx-auto max-w-5xl space-y-5 p-6">
    <Link href="/admin" className="text-sm text-muted-foreground">Back to admin</Link>
    <h1 className="text-2xl font-bold">Library moderation</h1>
    <div className="flex flex-wrap gap-2">
      {(["components", "embeds"] as const).map(tab => <button key={tab} disabled={busy}
        className={`rounded border px-3 py-2 ${kind === tab ? "bg-secondary" : ""}`}
        onClick={() => { setKind(tab); setOffset(0); setEntries([]); setIssuedKey(""); }}>
        {tab === "components" ? "Components" : "Embeds"}</button>)}
    </div>
    <form onSubmit={submit} className="flex gap-2">
      <input className="min-w-0 flex-1 rounded border bg-background px-3 py-2" value={search}
        onChange={event => setSearch(event.target.value)} placeholder="Search by name" aria-label="Search library" />
      <button className="rounded border px-3" disabled={busy}>Search</button>
    </form>
    {error && <p role="alert" className="text-red-500">{error}</p>}
    {issuedKey && <section className="rounded border p-3"><p>Copy this embed key now. It is shown once.</p>
      <code className="break-all">{issuedKey}</code> <button className="underline" onClick={() => setIssuedKey("")}>Dismiss</button></section>}
    {busy && <p role="status">Loading…</p>}
    {!busy && !entries.length && <p>No results.</p>}
    <ul className="space-y-3">{entries.map(entry => <li key={entry.id} className="rounded border p-4">
      <h2 className="font-semibold">{entry.name}</h2>
      <p className="text-sm text-muted-foreground">{entry.owner_name ?? "Unknown"} · {entry.owner_email}</p>
      <p className="text-sm">{kind === "components" ? `${entry.is_public ? "Public" : "Private"}${entry.featured ? " · Featured" : ""}`
        : `${entry.component_name ?? ""} · ${entry.is_active ? "Active" : "Paused"}`}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {kind === "components" ? <>
          <button disabled={busy} className="rounded border px-3 py-1" onClick={() => change(entry, { isPublic: !entry.is_public })}>
            {entry.is_public ? "Make private" : "Make public"}</button>
          {entry.is_public && <button disabled={busy} className="rounded border px-3 py-1" onClick={() => change(entry, { featured: !entry.featured })}>
            {entry.featured ? "Unfeature" : "Feature"}</button>}
        </> : <>
          <button disabled={busy} className="rounded border px-3 py-1" onClick={() => change(entry, { isActive: !entry.is_active })}>
            {entry.is_active ? "Pause" : "Activate"}</button>
          <button disabled={busy} className="rounded border px-3 py-1" onClick={() => change(entry, { apiKeyRequired: !entry.api_key_required })}>
            {entry.api_key_required ? "Remove key requirement" : "Require key"}</button>
        </>}
        <button disabled={busy} className="rounded border border-red-500 px-3 py-1 text-red-500" onClick={() => change(entry)}>Delete</button>
      </div>
    </li>)}</ul>
    <div className="flex gap-3">
      <button disabled={busy || !offset} className="rounded border px-3 py-1" onClick={() => setOffset(Math.max(0, offset - 30))}>Previous</button>
      <button disabled={busy || nextOffset === null} className="rounded border px-3 py-1" onClick={() => nextOffset !== null && setOffset(nextOffset)}>Next</button>
    </div>
  </main>;
}
