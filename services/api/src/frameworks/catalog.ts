/** Frameworks available for new projects. Every entry has a registered adapter. */
export const FRAMEWORK_CATALOG = [
  { id: "vite-react", name: "React (Vite)", description: "Client-side SPA", category: "Frontend" },
  { id: "nextjs-app", name: "Next.js", description: "Full-stack React", category: "Full-Stack" },
  { id: "vite-js", name: "JavaScript (Vite)", description: "Vanilla JavaScript SPA", category: "Frontend" },
  { id: "tanstack-start", name: "TanStack Start", description: "Full-stack React with TanStack Router", category: "Full-Stack" },
  { id: "static-html", name: "Static HTML", description: "HTML, CSS and JavaScript without a build step", category: "Frontend" },
] as const;

export function filterFrameworkIds(ids: unknown[]): string[] {
  return [...new Set(ids.filter((id): id is string =>
    typeof id === "string" && FRAMEWORK_CATALOG.some((framework) => framework.id === id),
  ))];
}
