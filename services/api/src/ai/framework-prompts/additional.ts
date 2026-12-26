import type { FrameworkPrompt } from "./index.js";

export const viteJsPrompt: FrameworkPrompt = {
  systemIntro: "This project uses vanilla JavaScript and Vite. Preserve the JavaScript entry point and existing HTML.",
  envConventions: "Use import.meta.env.VITE_* for public build-time values. Keep secrets on the server.",
  routing: "Use browser navigation or the routing library already present. Account for the preview base path.",
  styling: "Use the existing CSS files and conventions.",
  fileShape: "Keep index.html and the Vite entry working. Use JavaScript modules and avoid adding React unless requested.",
};

export const staticHtmlPrompt: FrameworkPrompt = {
  systemIntro: "This project is plain HTML, CSS and JavaScript served directly.",
  envConventions: "Browser files are public. Never put secrets in them.",
  routing: "Use relative links and asset paths so pages work under the preview path.",
  styling: "Edit the existing CSS files.",
  fileShape: "Keep index.html as the entry point. Avoid adding a build step or framework unless requested.",
};

export const tanstackStartPrompt: FrameworkPrompt = {
  systemIntro: "This project uses TanStack Start with React, Vite and TanStack Router. Preserve its server-rendered bootstrap.",
  envConventions: "Keep secrets in server functions. Use VITE_* only for public values.",
  routing: "Use file-based routes in src/routes and createFileRoute. The router plugin generates routeTree.gen.ts.",
  styling: "Follow the project's existing CSS conventions.",
  fileShape: "Preserve vite.config.ts, src/router.tsx and the root route. Use TanStack server functions for server-side logic.",
};
