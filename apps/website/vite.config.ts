import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { defineConfig, type Plugin } from "vite-plus";

/**
 * WebMCP origin trial: Chrome enables `document.modelContext` on an origin that
 * presents a token issued for it. Set WEBMCP_ORIGIN_TRIAL_TOKEN when building
 * for a host that has one; without it the page is unchanged.
 */
function webMcpOriginTrial(): Plugin {
  const token = process.env.WEBMCP_ORIGIN_TRIAL_TOKEN?.trim();
  return {
    name: "webmcp-origin-trial",
    transformIndexHtml: () =>
      token
        ? [
            {
              tag: "meta",
              attrs: { "http-equiv": "origin-trial", content: token },
              injectTo: "head-prepend",
            },
          ]
        : [],
  };
}

// The production build is a single self-contained index.html (JS, CSS and the
// fitting worker are inlined) so it can be opened directly from disk.
export default defineConfig({
  base: "./",
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true }), webMcpOriginTrial()],
  worker: {
    format: "es",
  },
  run: {
    tasks: {
      // A task (not a package.json script) so the origin-trial token is part of the cache key.
      build: { command: "tsc && vp build", cache: { env: ["WEBMCP_ORIGIN_TRIAL_TOKEN"] } },
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    passWithNoTests: true,
  },
});
