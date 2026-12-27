"use client";

import { useEffect, useState } from "react";
import { apiFetch, getStoredTokens, refreshAccessToken } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const request = <T,>(path: string, method = "GET", data?: unknown) => apiFetch<{ data: T }>(path, {
  method, ...(data === undefined ? {} : { body: JSON.stringify(data) }),
});
type Comment = { id: string; author_id: string; author_name: string | null; parent_id: string | null; content: string; like_count: number; liked: boolean };
type DesignComment = Comment & { x: number; y: number; resolved: boolean };
type Rating = { count: number; average: number; my_rating: number | null; distribution: { rating: number; count: number }[] };
type Profile = { id: string; display_name: string | null; followers: number; following: number; is_following: boolean };
type Notice = { id: string; kind: string; actor_name: string | null; component_name: string | null; is_read: boolean };
const btn = "outline" as const;

export function CommunityPanel({ componentId, ownerId, userId, isPublic }: {
  componentId: string; ownerId: string; userId?: string; isPublic: boolean;
}) {
  const [revision, setRevision] = useState(0);
  const [comments, setComments] = useState<Comment[]>([]);
  const [design, setDesign] = useState<DesignComment[]>([]);
  const [rating, setRating] = useState<Rating | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [message, setMessage] = useState("");
  const [reply, setReply] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [pin, setPin] = useState<{ x: number; y: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [preview, setPreview] = useState("");
  const [feedback, setFeedback] = useState("");
  const [designReply, setDesignReply] = useState<string | null>(null);
  const [designEdit, setDesignEdit] = useState<string | null>(null);
  const [designText, setDesignText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => setRevision(n => n + 1);
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await action(); refresh(); } catch (e) { setError(e instanceof Error ? e.message : "Request failed"); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    let live = true;
    setComments([]); setDesign([]); setRating(null); setProfile(null); setError("");
    const base = `/components/${componentId}`;
    const loads: Promise<void>[] = [
      request<DesignComment[]>(base + "/design-comments").then(r => { if (live) setDesign(r.data); }),
      request<Profile>(`/library/users/${ownerId}`).then(r => { if (live) setProfile(r.data); }),
    ];
    if (isPublic) loads.push(
      request<Comment[]>(base + "/comments").then(r => { if (live) setComments(r.data); }),
      request<Rating>(base + "/ratings").then(r => { if (live) setRating(r.data); }),
    );
    void Promise.all(loads).catch(e => { if (live) setError(e instanceof Error ? e.message : "Unable to load feedback"); });
    return () => { live = false; };
  }, [componentId, ownerId, isPublic, revision]);
  useEffect(() => {
    let live = true;
    setPreview("");
    if (!picking) return () => { live = false; };
    const load = async () => {
      const url = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000") + `/components/${componentId}/render`;
      const get = (token: string | null) => fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      let response = await get(getStoredTokens().accessToken);
      if (response.status === 401) response = await get((await refreshAccessToken())?.accessToken ?? null);
      if (!response.ok) throw new Error("Unable to render this component");
      const html = await response.text();
      const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">`;
      const head = /<head(?:\s[^>]*)?>/i;
      if (live) setPreview(head.test(html) ? html.replace(head, match => match + policy) : policy + html);
    };
    void load().catch(e => { if (live) setError(e instanceof Error ? e.message : "Preview failed"); });
    return () => { live = false; };
  }, [componentId, picking]);
  return <section className="space-y-4 border-t border-border pt-4">
    <h3 className="font-semibold">Community and feedback</h3>
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {profile && <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>By {profile.display_name ?? "Orbin member"} · {profile.followers} followers</span>
      {userId !== ownerId && <Button variant={btn} disabled={busy} onClick={() => run(async () => {
        await request(`/library/users/${ownerId}/follow`, profile.is_following ? "DELETE" : "PUT");
      })}>{profile.is_following ? "Unfollow" : "Follow"}</Button>}
    </div>}
    {isPublic && <div className="space-y-2">
      <h4 className="text-sm font-semibold">Ratings and discussion</h4>
      <p className="text-sm">{rating ? `${rating.average.toFixed(1)} / 5 · ${rating.count} ratings` : "Loading ratings"}</p>
      {rating && <p className="text-xs text-muted-foreground">{rating.distribution.map(r => `${r.rating}★ ${r.count}`).join(" · ")}</p>}
      <div className="flex flex-wrap gap-1">{[1, 2, 3, 4, 5].map(n => <Button key={n} variant={rating?.my_rating === n ? "default" : btn} disabled={busy}
        onClick={() => run(async () => { await request(`/components/${componentId}/ratings`, "PUT", { rating: n }); })}>{n}</Button>)}
        {rating?.my_rating && <Button variant={btn} disabled={busy} onClick={() => run(async () => { await request(`/components/${componentId}/ratings`, "DELETE"); })}>Clear</Button>}
      </div>
      {comments.map(c => <div key={c.id} className={`space-y-2 rounded-md border border-border p-2 text-sm ${c.parent_id ? "ml-4" : ""}`}>
        <strong>{c.author_name ?? "Orbin member"}</strong>
        {editing === c.id ? <><Textarea value={editText} onChange={e => setEditText(e.target.value)} />
          <Button disabled={busy || !editText.trim()} onClick={() => run(async () => { await request(`/library/comments/${c.id}`, "PATCH", { content: editText }); setEditing(null); })}>Save</Button>
          <Button variant={btn} onClick={() => setEditing(null)}>Cancel</Button></> : <p className="whitespace-pre-wrap">{c.content}</p>}
        <div className="flex flex-wrap gap-2"><Button variant={btn} disabled={busy} onClick={() => run(async () => { await request(`/library/comments/${c.id}/like`, c.liked ? "DELETE" : "PUT"); })}>{c.liked ? "Unlike" : "Like"} {c.like_count}</Button>
          <Button variant={btn} onClick={() => setReply(c.id)}>Reply</Button>
          {c.author_id === userId && <><Button variant={btn} onClick={() => { setEditing(c.id); setEditText(c.content); }}>Edit</Button>
            <Button variant="destructive" disabled={busy} onClick={() => { if (window.confirm("Delete this comment and its replies?")) void run(async () => { await request(`/library/comments/${c.id}`, "DELETE"); }); }}>Delete</Button></>}
        </div>
      </div>)}
      {reply && <p className="text-sm">Replying to a comment <button className="underline" onClick={() => setReply(null)}>Cancel</button></p>}
      <Textarea aria-label="Discussion comment" value={message} maxLength={4000} onChange={e => setMessage(e.target.value)} />
      <Button disabled={busy || !message.trim()} onClick={() => run(async () => {
        await request(`/components/${componentId}/comments`, "POST", { content: message, parentId: reply }); setMessage(""); setReply(null);
      })}>Post comment</Button>
    </div>}
    <div className="space-y-2"><h4 className="text-sm font-semibold">Design feedback</h4>
      <Button variant={btn} onClick={() => { setPicking(!picking); setPin(null); setDesignReply(null); }}>{picking ? "Close preview" : "Place a comment on preview"}</Button>
      {picking && <div className="relative aspect-video overflow-hidden rounded-md border border-border bg-white">
        {preview && <iframe title="Design feedback preview" sandbox="allow-scripts" className="h-full w-full" srcDoc={preview} />}
        <button aria-label="Select feedback position in preview" className="absolute inset-0 cursor-crosshair" onClick={e => {
          const r = e.currentTarget.getBoundingClientRect();
          if (r.width && r.height) setPin({ x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) });
        }} />
        {pin && <span className="pointer-events-none absolute rounded-full bg-primary px-2 text-primary-foreground" style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}>●</span>}
      </div>}
      {pin && <><Textarea aria-label="Design feedback" value={feedback} maxLength={4000} onChange={e => setFeedback(e.target.value)} />
        <Button disabled={busy || !feedback.trim()} onClick={() => run(async () => {
          await request(`/components/${componentId}/design-comments`, "POST", { ...pin, content: feedback, parentId: designReply });
          setPin(null); setFeedback(""); setPicking(false); setDesignReply(null);
        })}>Save design comment</Button></>}
      {designReply && <p className="text-sm">Replying to design feedback <button className="underline" onClick={() => setDesignReply(null)}>Cancel</button></p>}
      {design.map(c => <div key={c.id} className={`space-y-2 rounded-md border border-border p-2 text-sm ${c.parent_id ? "ml-4" : ""}`}>
        <strong>{c.author_name ?? "Orbin member"}</strong> · {c.resolved ? "Resolved" : "Open"} · {Math.round(c.x * 100)}%, {Math.round(c.y * 100)}%
        {designEdit === c.id ? <><Textarea value={designText} onChange={e => setDesignText(e.target.value)} />
          <Button disabled={busy || !designText.trim()} onClick={() => run(async () => {
            await request(`/library/design-comments/${c.id}`, "PATCH", { content: designText }); setDesignEdit(null);
          })}>Save</Button><Button variant={btn} onClick={() => setDesignEdit(null)}>Cancel</Button></> : <p className="whitespace-pre-wrap">{c.content}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant={btn} onClick={() => { setDesignReply(c.id); setPin({ x: c.x, y: c.y }); setPicking(true); }}>Reply</Button>
          {userId === c.author_id && <Button variant={btn} onClick={() => { setDesignEdit(c.id); setDesignText(c.content); }}>Edit</Button>}
          {(userId === ownerId || userId === c.author_id) && <Button variant={btn} disabled={busy} onClick={() => run(async () => {
            await request(`/library/design-comments/${c.id}`, "PATCH", { resolved: !c.resolved });
          })}>{c.resolved ? "Reopen" : "Resolve"}</Button>}
          {(userId === ownerId || userId === c.author_id) && <Button variant="destructive" disabled={busy} onClick={() => run(async () => {
            await request(`/library/design-comments/${c.id}`, "DELETE");
          })}>Delete</Button>}
        </div></div>)}
    </div>
  </section>;
}

export function LibraryNotifications() {
  const [items, setItems] = useState<Notice[]>([]);
  const [prefs, setPrefs] = useState<Record<string, boolean>>({});
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void Promise.all([request<Notice[]>("/library/notifications"), request<Record<string, boolean>>("/library/notification-preferences")])
      .then(([n, p]) => { if (live) { setItems(n.data); setPrefs(p.data); } })
      .catch(e => { if (live) setError(e instanceof Error ? e.message : "Unable to load notifications"); });
    return () => { live = false; };
  }, [revision]);
  const change = async (path: string, method: string, data: unknown) => {
    try { await request(path, method, data); setRevision(n => n + 1); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Request failed"); }
  };
  return <section className="space-y-3"><h2 className="font-semibold">Library notifications</h2>
    {error && <p role="alert" className="text-red-500">{error}</p>}
    <Button variant={btn} onClick={() => change("/library/notifications", "PATCH", {})}>Mark all read</Button>
    {items.map(n => <div key={n.id} className="flex items-center justify-between rounded-md border border-border p-2 text-sm">
      <span>{n.actor_name ?? "Orbin member"} · {n.kind.replaceAll("_", " ")} {n.component_name ?? ""}</span>
      {!n.is_read && <Button variant={btn} onClick={() => change("/library/notifications", "PATCH", { ids: [n.id] })}>Mark read</Button>}
    </div>)}
    <h3 className="font-semibold">Notification preferences</h3>
    {Object.entries(prefs).map(([key, value]) => <label key={key} className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={value} onChange={e => change("/library/notification-preferences", "PUT", { [key]: e.target.checked })} />{key.replaceAll("_", " ")}
    </label>)}
  </section>;
}
