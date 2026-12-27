"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CommunityPanel, LibraryNotifications } from "./community-panel";

type Language = "tsx" | "jsx" | "ts" | "js" | "html" | "css";
type Component = {
  id: string; ownerId: string; name: string; description: string; type: string;
  language: Language; source: string; tags: string[]; category: string; isPublic: boolean; version: number; deps: string[];
  schema: Record<string, unknown>; props: Record<string, unknown>;
};
type Draft = Pick<Component, "name" | "description" | "type" | "language" | "source" | "tags" | "category" | "isPublic" | "deps" | "schema" | "props">;
type Collection = { id: string; name: string; description: string; is_public: boolean; item_count: number };
type CollectionDetail = Collection & { items: { id: string; name: string }[] };
type Embed = { id: string; slug: string; name: string; api_key_required: boolean; allowed_origins: string[]; theme: string; width: string; height: string; props_json: Record<string, unknown>; is_active: boolean };
type GalleryItem = Pick<Component, "id" | "name" | "description" | "type" | "language" | "version"> & { category: string; average_rating: number; rating_count: number; comment_count: number; fork_count: number; featured: boolean };
type Graph = { nodes: { id: string; name: string }[]; links: { source: string; target: string }[] };
type Tab = "Components" | "Collections" | "Gallery" | "Graph" | "Embeds" | "Activity";
const tabs: Tab[] = ["Components", "Collections", "Gallery", "Graph", "Embeds", "Activity"];
const emptyDraft = (): Draft => ({
  name: "", description: "", type: "custom", language: "tsx", source: "",
  tags: [], category: "", isPublic: false, deps: [], schema: {}, props: {},
});
const request = <T,>(path: string, method = "GET", body?: unknown) =>
  apiFetch<{ data: T }>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const field = "space-y-1 text-sm";
const selectClass = "w-full rounded-md border border-border bg-background px-3 py-2 text-sm";

export default function ComponentLibraryPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("Components");
  const [revision, setRevision] = useState(0);
  const [components, setComponents] = useState<Component[]>([]);
  const [gallery, setGallery] = useState<GalleryItem[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [collection, setCollection] = useState<CollectionDetail | null>(null);
  const [collectionId, setCollectionId] = useState("");
  const [collectionName, setCollectionName] = useState("");
  const [collectionPublic, setCollectionPublic] = useState(false);
  const [collectionEditName, setCollectionEditName] = useState("");
  const [collectionEditDescription, setCollectionEditDescription] = useState("");
  const [itemId, setItemId] = useState("");
  const [embeds, setEmbeds] = useState<Embed[]>([]);
  const [embedComponent, setEmbedComponent] = useState("");
  const [origins, setOrigins] = useState("");
  const [embedKeyRequired, setEmbedKeyRequired] = useState(false);
  const [newEmbed, setNewEmbed] = useState<{ slug: string; apiKey?: string } | null>(null);
  const [graph, setGraph] = useState<Graph>({ nodes: [], links: [] });
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("recent");
  const [filterType, setFilterType] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterTag, setFilterTag] = useState("");
  const [collectionSearch, setCollectionSearch] = useState("");
  const [collectionSort, setCollectionSort] = useState("recent");
  const [canFeature, setCanFeature] = useState(false);
  const [publicCollections, setPublicCollections] = useState<Collection[]>([]);
  const [publicCollection, setPublicCollection] = useState<CollectionDetail | null>(null);
  const [editEmbed, setEditEmbed] = useState<Embed | null>(null);
  const [embedProps, setEmbedProps] = useState("{}");
  const [selected, setSelected] = useState<Component | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [tags, setTags] = useState("");
  const [schemaJson, setSchemaJson] = useState("{}");
  const [propsJson, setPropsJson] = useState("{}");
  const [versions, setVersions] = useState<{ version: number; created_at: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = () => setRevision(n => n + 1);

  useEffect(() => {
    let live = true;
    request<Component[]>("/components").then(r => { if (live) setComponents(r.data); })
      .catch(e => { if (live) setError(String(e.message ?? e)); });
    return () => { live = false; };
  }, [revision]);
  useEffect(() => {
    let live = true;
    request<{ canFeature: boolean }>("/library/capabilities").then(r => { if (live) setCanFeature(r.data.canFeature); }).catch(() => {});
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    const load = async () => {
      if (tab === "Gallery") {
        const query = new URLSearchParams({ q: search, sort, type: filterType, category: filterCategory, tag: filterTag });
        const r = await request<GalleryItem[]>("/gallery?" + query.toString());
        if (live) setGallery(r.data);
      } else if (tab === "Collections") {
        const r = await request<Collection[]>("/collections");
        if (live) setCollections(r.data);
        const publicResult = await request<Collection[]>("/collections/public?" + new URLSearchParams({ q: collectionSearch, sort: collectionSort }));
        if (live) setPublicCollections(publicResult.data);
      } else if (tab === "Graph") {
        const r = await request<Graph>("/graph");
        if (live) setGraph(r.data);
      } else if (tab === "Embeds") {
        const r = await request<Embed[]>("/embeds");
        if (live) setEmbeds(r.data);
      }
    };
    void load().catch(e => { if (live) setError(String(e.message ?? e)); });
    return () => { live = false; };
  }, [tab, revision, search, sort, filterType, filterCategory, filterTag, collectionSearch, collectionSort]);
  useEffect(() => {
    let live = true;
    setCollection(null);
    if (collectionId) request<CollectionDetail>("/collections/" + collectionId)
      .then(r => { if (live) {
        setCollection(r.data); setCollectionEditName(r.data.name); setCollectionEditDescription(r.data.description ?? "");
      } })
      .catch(e => { if (live) setError(String(e.message ?? e)); });
    return () => { live = false; };
  }, [collectionId, revision]);
  useEffect(() => {
    let live = true;
    setVersions([]);
    if (selected && selected.ownerId === user?.id) {
      request<{ version: number; created_at: string }[]>("/components/" + selected.id + "/versions")
        .then(r => { if (live) setVersions(r.data); }).catch(e => { if (live) setError(String(e.message ?? e)); });
    }
    return () => { live = false; };
  }, [selected, user?.id, revision]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : "Request failed"); }
    finally { setBusy(false); }
  };
  const selectComponent = useCallback((c: Component | null) => {
    setSelected(c);
    setDraft(c ? { name: c.name, description: c.description, type: c.type, language: c.language,
      source: c.source, tags: c.tags, category: c.category ?? "", isPublic: c.isPublic, deps: c.deps, schema: c.schema, props: c.props } : emptyDraft());
    setTags(c?.tags.join(", ") ?? "");
    setSchemaJson(JSON.stringify(c?.schema ?? {}, null, 2));
    setPropsJson(JSON.stringify(c?.props ?? {}, null, 2));
  }, []);
  const update = <K extends keyof Draft,>(key: K, value: Draft[K]) => setDraft(d => ({ ...d, [key]: value }));
  const openComponent = (id: string) => run(async () => {
    const { data } = await request<Component>("/components/" + id);
    if (data.isPublic) void request("/components/" + id + "/view", "POST").catch(() => {});
    selectComponent(data); setTab("Components");
  });
  const save = () => run(async () => {
    const objectFromJson = (value: string, label: string): Record<string, unknown> => {
      let parsed: unknown;
      try { parsed = JSON.parse(value); } catch { throw new Error(`${label} must contain valid JSON.`); }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`);
      return parsed as Record<string, unknown>;
    };
    const input = { ...draft, schema: objectFromJson(schemaJson, "Schema"), props: objectFromJson(propsJson, "Props"),
      tags: [...new Set(tags.split(",").map(t => t.trim()).filter(Boolean))] };
    const { data } = await request<Component>(selected ? "/components/" + selected.id : "/components", selected ? "PATCH" : "POST", input);
    selectComponent(data); refresh(); setNotice("Component saved.");
  });
  const own = !selected || selected.ownerId === user?.id;
  const forkSelected = () => run(async () => {
    if (!selected) return;
    const { data } = await request<Component>("/components", "POST", {
      ...draft, name: (draft.name.slice(0, 74) + " copy"), isPublic: false, forkedFromId: selected.id,
    });
    selectComponent(data); refresh(); setNotice("Component forked.");
  });
  const componentName = (id: string) => graph.nodes.find(n => n.id === id)?.name ?? id;
  const embedUrl = (slug: string) => (process.env.NEXT_PUBLIC_API_URL ?? window.location.origin + "/api") + "/embed/" + slug;
  const download = (format: "source" | "json") => {
    if (!selected) return;
    const blob = new Blob([format === "source" ? selected.source : JSON.stringify(selected, null, 2)], { type: "text/plain" });
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `${selected.name.replace(/[^a-zA-Z0-9_-]+/g, "-") || "component"}.${format === "source" ? selected.language : "json"}`;
    a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div className="mx-auto max-w-6xl space-y-5 p-5 pt-14 md:p-8">
      <header><h1 className="text-2xl font-semibold">Component library</h1>
        <p className="text-sm text-muted-foreground">Manage reusable components, collections and embeds.</p></header>
      <nav aria-label="Library sections" className="flex flex-wrap gap-2">
        {tabs.map(t => <Button key={t} variant={tab === t ? "default" : "outline"} onClick={() => { setTab(t); setError(""); setNotice(""); }}>{t}</Button>)}
      </nav>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {tab === "Components" && <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
        <aside className="space-y-2">
          <Button onClick={() => selectComponent(null)}>New component</Button>
          {components.map(c => <button key={c.id} onClick={() => selectComponent(c)}
            className={"block w-full rounded-md border p-2 text-left text-sm " + (selected?.id === c.id ? "border-primary bg-accent" : "border-border")}>
            {c.name} <span className="text-muted-foreground">v{c.version}</span></button>)}
        </aside>
        <section className="space-y-3 rounded-lg border border-border p-4">
          <h2 className="font-semibold">{selected ? (own ? "Edit component" : "View component") : "New component"}</h2>
          <fieldset disabled={!own || busy} className="space-y-3">
            <label className={field}>Name<Input value={draft.name} maxLength={80} onChange={e => update("name", e.target.value)} /></label>
            <label className={field}>Description<Textarea value={draft.description} onChange={e => update("description", e.target.value)} /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={field}>Type<Input value={draft.type} onChange={e => update("type", e.target.value)} /></label>
              <label className={field}>Language<select className={selectClass} value={draft.language} onChange={e => update("language", e.target.value as Language)}>
                {["tsx", "jsx", "ts", "js", "html", "css"].map(l => <option key={l}>{l}</option>)}</select></label>
            </div>
            <label className={field}>Source<Textarea className="min-h-40 font-mono" value={draft.source} onChange={e => update("source", e.target.value)} /></label>
            <label className={field}>Tags<Input value={tags} onChange={e => setTags(e.target.value)} placeholder="Comma-separated tags" /></label>
            <label className={field}>Category<Input value={draft.category} maxLength={80} onChange={e => update("category", e.target.value)} /></label>
            <label className={field}>Schema (JSON)<Textarea className="font-mono" value={schemaJson} onChange={e => setSchemaJson(e.target.value)} /></label>
            <label className={field}>Props (JSON)<Textarea className="font-mono" value={propsJson} onChange={e => setPropsJson(e.target.value)} /></label>
            <label className={field}>Dependencies<select multiple className={selectClass} value={draft.deps}
              onChange={e => update("deps", Array.from(e.target.selectedOptions, o => o.value))}>
              {components.filter(c => c.id !== selected?.id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.isPublic} onChange={e => update("isPublic", e.target.checked)} /> Publish to gallery</label>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            {own ? <Button disabled={busy || !draft.name.trim()} onClick={save}>Save component</Button> : <Button disabled={busy} onClick={forkSelected}>Fork component</Button>}
            {selected && own && <Button variant="destructive" disabled={busy} onClick={() => {
              if (window.confirm("Delete this component and its versions?")) void run(async () => {
                await request("/components/" + selected.id, "DELETE"); selectComponent(null); refresh(); setNotice("Component deleted.");
              });
            }}>Delete</Button>}
            {selected && <><Button variant="outline" onClick={() => download("source")}>Export source</Button>
              <Button variant="outline" onClick={() => download("json")}>Export JSON</Button></>}
          </div>
          {draft.language === "html" && draft.source && <div><h3 className="text-sm font-semibold">HTML preview</h3>
            <iframe title="Component preview" sandbox="allow-scripts" className="mt-2 h-64 w-full rounded-md border border-border bg-white"
              srcDoc={"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;\">" + draft.source} /></div>}
          {versions.length > 0 && <div className="space-y-2"><h3 className="text-sm font-semibold">Version history</h3>
            {versions.map(v => <div key={v.version} className="flex items-center justify-between text-sm">
              <span>Version {v.version}</span><Button variant="outline" disabled={busy || v.version === selected?.version} onClick={() => run(async () => {
                const { data } = await request<Component>("/components/" + selected!.id + "/versions/" + v.version + "/restore", "POST");
                selectComponent(data); refresh(); setNotice("Version restored.");
              })}>Restore</Button></div>)}</div>}
          {selected && <CommunityPanel key={selected.id} componentId={selected.id} ownerId={selected.ownerId} userId={user?.id} isPublic={selected.isPublic} />}
        </section>
      </div>}
      {tab === "Gallery" && <section className="space-y-3">
        <Input aria-label="Search gallery" placeholder="Search gallery" value={search} onChange={e => setSearch(e.target.value)} />
        <div className="grid gap-2 sm:grid-cols-4">
          <select aria-label="Sort gallery" className={selectClass} value={sort} onChange={e => setSort(e.target.value)}>
            {["recent", "name", "versions", "featured", "popular", "rated"].map(s => <option key={s} value={s}>{s}</option>)}</select>
          <Input aria-label="Filter type" placeholder="Type" value={filterType} onChange={e => setFilterType(e.target.value)} />
          <Input aria-label="Filter category" placeholder="Category" value={filterCategory} onChange={e => setFilterCategory(e.target.value)} />
          <Input aria-label="Filter tag" placeholder="Tag" value={filterTag} onChange={e => setFilterTag(e.target.value)} />
        </div>
        {gallery.map(c => <button key={c.id} className="block w-full rounded-lg border border-border p-3 text-left" onClick={() => openComponent(c.id)}>
          <strong>{c.name}{c.featured ? " · Featured" : ""}</strong><p className="text-sm text-muted-foreground">{c.description}</p>
          <p className="text-xs text-muted-foreground">{c.category || c.type} · {c.average_rating.toFixed(1)} / 5 ({c.rating_count}) · {c.comment_count} comments · {c.fork_count} forks</p></button>)}
        {canFeature && gallery.map(c => <Button key={c.id} variant="outline" disabled={busy} onClick={() => run(async () => {
          await request(`/library/components/${c.id}/featured`, "PUT", { featured: !c.featured }); refresh();
        })}>{c.featured ? "Unfeature" : "Feature"} {c.name}</Button>)}
        {!gallery.length && <p className="text-sm text-muted-foreground">No published components found.</p>}
      </section>}
      {tab === "Collections" && <section className="space-y-3">
        <h2 className="font-semibold">Public collections</h2>
        <Input aria-label="Search public collections" value={collectionSearch} onChange={e => setCollectionSearch(e.target.value)} placeholder="Search collections" />
        <select aria-label="Sort public collections" className={selectClass} value={collectionSort} onChange={e => setCollectionSort(e.target.value)}>
          {["recent", "items", "name"].map(s => <option key={s}>{s}</option>)}</select>
        {publicCollections.map(c => <Button key={c.id} variant="outline" onClick={() => run(async () => {
          const { data } = await request<CollectionDetail>("/collections/public/" + c.id); setPublicCollection(data);
        })}>{c.name} · {c.item_count} items</Button>)}
        {publicCollection && <div className="space-y-2 rounded-md border border-border p-3"><strong>{publicCollection.name}</strong>
          {publicCollection.items.map(item => <div key={item.id}><Button variant="outline" onClick={() => openComponent(item.id)}>{item.name}</Button></div>)}
          <Button variant="outline" onClick={() => setPublicCollection(null)}>Close</Button></div>}
        <h2 className="font-semibold">Your collections</h2>
        <label className={field}>Collection name<Input value={collectionName} onChange={e => setCollectionName(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={collectionPublic} onChange={e => setCollectionPublic(e.target.checked)} /> Public collection</label>
        <Button disabled={busy || !collectionName.trim()} onClick={() => run(async () => {
          const { data } = await request<Collection>("/collections", "POST", { name: collectionName, isPublic: collectionPublic });
          setCollectionName(""); setCollectionId(data.id); refresh(); setNotice("Collection created.");
        })}>Create collection</Button>
        <label className={field}>Collection<select className={selectClass} value={collectionId} onChange={e => setCollectionId(e.target.value)}>
          <option value="">Select a collection</option>{collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        {collection && <div className="space-y-3 rounded-lg border border-border p-4">
          <h2 className="font-semibold">{collection.name}</h2>
          <label className={field}>Collection title<Input value={collectionEditName} onChange={e => setCollectionEditName(e.target.value)} /></label>
          <label className={field}>Collection description<Textarea value={collectionEditDescription} onChange={e => setCollectionEditDescription(e.target.value)} /></label>
          <Button variant="outline" disabled={busy || !collectionEditName.trim()} onClick={() => run(async () => {
            await request("/collections/" + collection.id, "PATCH", { name: collectionEditName, description: collectionEditDescription });
            refresh(); setNotice("Collection saved.");
          })}>Save collection</Button>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={collection.is_public} disabled={busy} onChange={e => run(async () => {
            await request("/collections/" + collection.id, "PATCH", { isPublic: e.target.checked }); refresh();
          })} /> Public collection</label>
          {collection.items.map(item => <div key={item.id} className="flex items-center justify-between text-sm"><span>{item.name}</span>
            <Button variant="outline" disabled={busy} onClick={() => run(async () => {
              await request("/collections/" + collection.id + "/items/" + item.id, "DELETE"); refresh();
            })}>Remove</Button></div>)}
          <select aria-label="Component to add" className={selectClass} value={itemId} onChange={e => setItemId(e.target.value)}>
            <option value="">Select a component</option>{components.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <Button disabled={busy || !itemId} onClick={() => run(async () => {
            await request("/collections/" + collection.id + "/items", "POST", { componentId: itemId }); setItemId(""); refresh();
          })}>Add component</Button>
          <Button variant="destructive" disabled={busy} onClick={() => {
            if (window.confirm("Delete this collection?")) void run(async () => {
              await request("/collections/" + collection.id, "DELETE"); setCollectionId(""); refresh();
            });
          }}>Delete collection</Button>
        </div>}
      </section>}
      {tab === "Graph" && <section className="space-y-2">
        <h2 className="font-semibold">Component dependencies</h2>
        {graph.links.map(l => <div key={l.source + l.target} className="rounded-md border border-border p-3 text-sm">
          {componentName(l.source)} depends on {componentName(l.target)}</div>)}
        {!graph.links.length && <p className="text-sm text-muted-foreground">No dependencies to display.</p>}
      </section>}
      {tab === "Embeds" && <section className="space-y-3">
        <label className={field}>Component<select className={selectClass} value={embedComponent} onChange={e => setEmbedComponent(e.target.value)}>
          <option value="">Select a component</option>{components.map(c => <option key={c.id} value={c.id}>{c.name} · {c.language}</option>)}</select></label>
        <label className={field}>Allowed origins<Input value={origins} onChange={e => setOrigins(e.target.value)} placeholder="https://example.com, https://other.example" /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={embedKeyRequired} onChange={e => setEmbedKeyRequired(e.target.checked)} /> Require an embed key</label>
        <Button disabled={busy || !embedComponent} onClick={() => run(async () => {
          const { data } = await request<{ slug: string; apiKey?: string }>("/embeds", "POST", {
            componentId: embedComponent, allowedOrigins: origins.split(",").map(s => s.trim()).filter(Boolean), apiKeyRequired: embedKeyRequired,
          });
          setNewEmbed(data); refresh(); setNotice("Embed created. Copy its key now if one was requested.");
        })}>Create embed</Button>
        {newEmbed && <div className="rounded-md border border-border p-3 text-sm">
          <p className="break-all">{embedUrl(newEmbed.slug)}</p>
          {newEmbed.apiKey && <p className="break-all">X-Embed-Key　{newEmbed.apiKey}</p>}
          <Button variant="outline" onClick={() => setNewEmbed(null)}>Dismiss</Button></div>}
        {embeds.map(e => <div key={e.id} className="flex items-center justify-between gap-3 rounded-md border border-border p-3 text-sm">
          <span>{e.name} · {e.api_key_required ? "Key required" : "Public URL"}</span>
          <Button variant="outline" onClick={() => { setEditEmbed(e); setEmbedProps(JSON.stringify(e.props_json, null, 2)); }}>Edit</Button>
          <Button variant="outline" disabled={busy} onClick={() => {
            if (window.confirm("Revoke this embed?")) void run(async () => { await request("/embeds/" + e.id, "DELETE"); refresh(); });
          }}>Revoke</Button></div>)}
        {editEmbed && <div className="space-y-3 rounded-md border border-border p-4">
          <label className={field}>Name<Input value={editEmbed.name} onChange={e => setEditEmbed({ ...editEmbed, name: e.target.value })} /></label>
          <label className={field}>Origins<Input value={editEmbed.allowed_origins.join(", ")} onChange={e => setEditEmbed({ ...editEmbed, allowed_origins: e.target.value.split(",").map(s => s.trimStart()) })} /></label>
          <label className={field}>Theme<select className={selectClass} value={editEmbed.theme} onChange={e => setEditEmbed({ ...editEmbed, theme: e.target.value })}>
            {["auto", "light", "dark"].map(v => <option key={v}>{v}</option>)}</select></label>
          <label className={field}>Width<Input value={editEmbed.width} onChange={e => setEditEmbed({ ...editEmbed, width: e.target.value })} /></label>
          <label className={field}>Height<Input value={editEmbed.height} onChange={e => setEditEmbed({ ...editEmbed, height: e.target.value })} /></label>
          <label className={field}>Props (JSON)<Textarea value={embedProps} onChange={e => setEmbedProps(e.target.value)} /></label>
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={editEmbed.is_active} onChange={e => setEditEmbed({ ...editEmbed, is_active: e.target.checked })} /> Active</label>
          <Button disabled={busy} onClick={() => run(async () => {
            const props: unknown = JSON.parse(embedProps);
            if (!props || typeof props !== "object" || Array.isArray(props)) throw new Error("Props must be a JSON object.");
            await request("/embeds/" + editEmbed.id, "PATCH", { name: editEmbed.name, allowedOrigins: editEmbed.allowed_origins.map(s => s.trim()).filter(Boolean),
              theme: editEmbed.theme, width: editEmbed.width, height: editEmbed.height, props, isActive: editEmbed.is_active });
            setEditEmbed(null); refresh();
          })}>Save embed</Button>
          <Button variant="outline" disabled={busy} onClick={() => run(async () => {
            const { data } = await request<{ slug: string; apiKey: string }>("/embeds/" + editEmbed.id, "PATCH", { rotateKey: true });
            setNewEmbed(data); setEditEmbed(null); refresh(); setNotice("Key rotated. Copy the new key now.");
          })}>Rotate key</Button>
          <Button variant="outline" onClick={() => setEditEmbed(null)}>Cancel</Button>
        </div>}
      </section>}
      {tab === "Activity" && <LibraryNotifications />}
    </div>
  );
}
