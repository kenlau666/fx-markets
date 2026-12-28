import react from "@vitejs/plugin-react";
import { type Plugin, defineConfig } from "vite";

/** Fetches the app's own chunk along with the light first screen, and not only once that has run. */
const preloadApp: Plugin = {
  name: "preload-app",
  transformIndexHtml: {
    order: "post",
    handler: (_, { bundle }) =>
      Object.values(bundle ?? {})
        .filter((chunk) => chunk.type === "chunk" && chunk.name === "App")
        .map((chunk) => ({ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, fetchpriority: "low", href: `./${chunk.fileName}` }, injectTo: "head" as const })),
  },
};

// Relative asset paths, so the build works from any folder or sub-path.
export default defineConfig({ base: "./", plugins: [react(), preloadApp], build: { chunkSizeWarningLimit: 1500 } });
