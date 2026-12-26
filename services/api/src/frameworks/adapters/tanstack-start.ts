import type { FrameworkAdapter } from "../types.js";
import { viteReactAdapter } from "./vite-react.js";

// Start uses Vite for development and produces a server bundle for hosting.
export const tanstackStartAdapter: FrameworkAdapter = {
  ...viteReactAdapter,
  id: "tanstack-start",
  displayName: "TanStack Start",
  capabilities: new Set([
    "ssr-node", "hmr-supported", "visual-edit-supported",
    "html-injection-supported", "supports-base-path", "requires-long-lived-process",
  ]),
  defaults: {
    ...viteReactAdapter.defaults,
    requiredFiles: ["package.json"],
    criticalFiles: ["package.json", "vite.config.ts"],
    fallbackTemplateId: "tanstack-start-blank",
    devReadinessTimeoutMs: 120_000,
    buildTimeoutMs: 240_000,
  },
};
