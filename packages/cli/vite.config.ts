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
    // An executable, not a library: no declarations (they would also be emitted
    // next to the web app sources the tests import).
    dts: false,
  },
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
