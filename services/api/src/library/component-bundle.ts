import { build } from "esbuild";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const permitted = new Set(["react", "react/jsx-runtime", "react/jsx-dev-runtime", "react-dom", "react-dom/client"]);
export type LibraryLanguage = "tsx" | "jsx" | "ts" | "js" | "html" | "css";

/** Compile source ahead of time. User imports cannot access the server filesystem. */
export async function bundleComponent(source: string, language: LibraryLanguage): Promise<string | null> {
  if (language === "html" || language === "css") return null;
  const result = await build({
    stdin: {
      contents: `import React from 'react'; import { createRoot } from 'react-dom/client';
        import Component from 'orbin:component';
        const props = JSON.parse(document.getElementById('orbin-props').textContent || '{}');
        createRoot(document.getElementById('root')).render(React.createElement(Component, props));`,
      resolveDir: process.cwd(), sourcefile: "entry.js", loader: "js",
    },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent",
    plugins: [{ name: "restricted-component", setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, args => {
        if (args.path === "orbin:component" && args.namespace !== "component") return { path: "component", namespace: "component" };
        if (args.namespace === "component" || args.namespace === "" || /(?:^|[\\/])entry\.js$/.test(args.importer)) {
          if (!permitted.has(args.path)) return { errors: [{ text: `Import is not supported: ${args.path}` }] };
          return { path: require.resolve(args.path) };
        }
        return undefined;
      });
      plugin.onLoad({ filter: /.*/, namespace: "component" }, () => ({ contents: source, loader: language }));
    } }],
  });
  return result.outputFiles[0]!.text;
}

export function componentDocument(source: string, language: LibraryLanguage, bundle: string | null, props: Record<string, unknown> = {}, theme = "auto") {
  if (language === "html") return source;
  if (language === "css") return `<!doctype html><html><head><style>${source.replace(/</g, "\\3c ")}</style></head><body></body></html>`;
  if (!bundle) throw new Error("Component bundle is unavailable");
  const json = JSON.stringify(props).replace(/</g, "\\u003c");
  // Insert the compiled script through the DOM. A data: script can be blocked
  // by the embedding page's inherited CSP, including inside a srcdoc iframe.
  const script = JSON.stringify(bundle).replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const scheme = theme === "dark" || theme === "light" ? theme : "light dark";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html{color-scheme:${scheme}}</style></head><body><div id="root"></div><script type="application/json" id="orbin-props">${json}</script><script>const script = document.createElement("script");script.textContent=${script};document.body.appendChild(script);</script></body></html>`;
}
