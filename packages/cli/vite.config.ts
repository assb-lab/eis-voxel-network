import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    // One self-contained file: the workspace packages are bundled in.
    entry: { "eis-voxel": "src/cli.ts" },
    format: ["esm"],
    platform: "node",
    outDir: "dist",
    noExternal: [/^@eis\//],
    clean: true,
  },
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
