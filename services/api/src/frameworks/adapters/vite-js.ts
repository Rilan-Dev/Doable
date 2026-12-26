import type { FrameworkAdapter } from "../types.js";
import { viteReactAdapter } from "./vite-react.js";

// Vite's process, installer and build tooling also work for plain JavaScript.
export const viteJsAdapter: FrameworkAdapter = {
  ...viteReactAdapter,
  id: "vite-js",
  displayName: "JavaScript (Vite)",
  capabilities: new Set([
    "static-spa", "hmr-supported", "html-injection-supported",
    "supports-base-path", "build-emits-static-only",
  ]),
  defaults: { ...viteReactAdapter.defaults, fallbackTemplateId: "vite-js-blank" },
};
