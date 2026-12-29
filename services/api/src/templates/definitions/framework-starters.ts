import type { TemplateDefinition } from "../registry.js";

function starter(id: string, name: string, framework: string, files: Record<string, string>): TemplateDefinition {
  return {
    id, name, framework_id: framework, description: `${name} starter project`,
    category: "starter", tags: [framework, "starter"], previewImageUrl: null,
    isOfficial: true, codeFiles: files,
  };
}

export const viteJsBlankTemplate = starter("vite-js-blank", "JavaScript (Vite)", "vite-js", {
  "package.json": JSON.stringify({
    name: "orbin-vite-js", private: true, type: "module",
    scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
    devDependencies: { vite: "^8.0.0" },
  }, null, 2),
  "vite.config.js": `import { defineConfig } from "vite";
export default defineConfig({});`,
  "index.html": `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>JavaScript starter</title></head>
<body><main id="app"></main><script type="module" src="/src/main.js"></script></body></html>`,
  "src/main.js": `const app = document.querySelector("#app");
let count = 0;
app.innerHTML = '<h1>JavaScript starter</h1><button type="button">Count: 0</button>';
app.querySelector("button").addEventListener("click", (event) => {
  event.currentTarget.textContent = \`Count: \${++count}\`;
});
import "./style.css";`,
  "src/style.css": "body { font-family: system-ui, sans-serif; margin: 3rem; } button { padding: .6rem 1rem; cursor: pointer; }",
});

export const staticHtmlBlankTemplate = starter("static-html-blank", "Static HTML", "static-html", {
  "index.html": `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Static HTML starter</title><link rel="stylesheet" href="./style.css"></head>
<body><main><h1>Static HTML starter</h1><button type="button" id="counter">Count: 0</button></main><script src="./app.js"></script></body></html>`,
  "style.css": "body { font-family: system-ui, sans-serif; margin: 3rem; } button { padding: .6rem 1rem; cursor: pointer; }",
  "app.js": `let count = 0;
const button = document.querySelector("#counter");
button.addEventListener("click", () => { button.textContent = "Count: " + (++count); });`,
});

export const tanstackStartBlankTemplate = starter("tanstack-start-blank", "TanStack Start", "tanstack-start", {
  "package.json": JSON.stringify({
    name: "orbin-tanstack-start", private: true, type: "module",
    scripts: { dev: "vite dev", build: "vite build" },
    dependencies: {
      "@tanstack/react-start": "^1.170.3", "@tanstack/react-router": "^1.170.3",
      react: "^19.0.0", "react-dom": "^19.0.0",
    },
    devDependencies: {
      vite: "^8.0.0", "@vitejs/plugin-react": "^6.0.0", typescript: "^5.7.0",
      "@types/node": "^22.0.0", "@types/react": "^19.0.0", "@types/react-dom": "^19.0.0",
    },
  }, null, 2),
  "vite.config.ts": `import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
export default defineConfig({ plugins: [tanstackStart(), react()] });`,
  "tsconfig.json": JSON.stringify({ compilerOptions: {
    target: "ES2022", module: "ESNext", moduleResolution: "Bundler", jsx: "react-jsx",
    strict: true, skipLibCheck: true, noEmit: true, types: ["vite/client", "node"],
  }, include: ["src", "vite.config.ts"] }, null, 2),
  "src/router.tsx": `import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
export function getRouter() { return createRouter({ routeTree, scrollRestoration: true }); }
declare module "@tanstack/react-router" {
  interface Register { router: ReturnType<typeof getRouter>; }
}`,
  "src/routes/__root.tsx": `import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
export const Route = createRootRoute({
  component: () => <html lang="en"><head><HeadContent /></head><body><Outlet /><Scripts /></body></html>,
});`,
  "src/routes/index.tsx": `import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
export const Route = createFileRoute("/")({ component: Home });
function Home() {
  const [count, setCount] = useState(0);
  return <main style={{ fontFamily: "system-ui", margin: "3rem" }}>
    <h1>TanStack Start starter</h1>
    <button onClick={() => setCount(count + 1)}>Count: {count}</button>
  </main>;
}`,
  ".gitignore": "node_modules/\ndist/\n.output/\n.vinxi/\n",
});
