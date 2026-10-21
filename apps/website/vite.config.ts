import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { defineConfig } from "vite-plus";

// The production build is a single self-contained index.html (JS, CSS and the
// fitting worker are inlined) so it can be opened directly from disk.
export default defineConfig({
  base: "./",
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true })],
  worker: {
    format: "es",
  },
  test: {
    include: ["src/**/*.test.ts"],
    passWithNoTests: true,
  },
});
