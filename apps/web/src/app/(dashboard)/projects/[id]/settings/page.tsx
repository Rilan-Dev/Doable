import { redirect } from "next/navigation";

// Project Settings now lives inside the editor (More → Settings), Lovable-style.
// This route only exists to keep old links working: /projects/:id/settings?tab=users
// → /editor/:id?view=settings&tab=users. The embedded ProjectSettings still reads
// the ?tab= section on mount.
interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function ProjectSettingsPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const { tab } = await searchParams;
  const section = Array.isArray(tab) ? tab[0] : tab;
  const suffix = section ? `&tab=${encodeURIComponent(section)}` : "";
  redirect(`/editor/${id}?view=settings${suffix}`);
}
