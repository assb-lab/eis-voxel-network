import { mkdtemp, readFile, writeFile, symlink, link, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "vite-plus/test";
import { newProject, serialize } from "@eis/project";
import { main } from "../src/main.ts";
import { sameFile } from "../src/paths.ts";

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "eis-cli-paths-"));
  let stdout = "",
    stderr = "";
  const io = {
    readText: (p: string) => readFile(p, "utf8"),
    writeText: (p: string, value: string) => writeFile(p, value, "utf8"),
    readStdin: async () => "",
    stdout: (value: string) => {
      stdout += value;
    },
    stderr: (value: string) => {
      stderr += value;
    },
    resolve,
    sameFile,
    now: () => new Date(),
  };
  const p = newProject();
  p.tabs[0].structure = { nx: 3, ny: 3, cells: new Uint8Array(9) };
  const text = serialize(p),
    input = join(dir, "input.json");
  await writeFile(input, text);
  return { dir, input, text, io, output: () => ({ stdout, stderr }) };
}

test.each(["symlink", "hardlink"])(
  "input aliases cannot bypass overwrite protection: %s",
  async (kind) => {
    const f = await setup();
    try {
      const alias = join(f.dir, "alias.json");
      await (kind === "symlink" ? symlink(f.input, alias) : link(f.input, alias));
      expect(await main(["simulate", f.input, "-o", alias], f.io)).toBe(2);
      expect(await readFile(f.input, "utf8")).toBe(f.text);
      expect(f.output().stdout).toBe("");
      expect(f.output().stderr).toContain("--force");
      // Explicit permission still allows updating the same destination.
      expect(await main(["inspect", alias, "-o", f.input, "--force"], f.io)).toBe(0);
    } finally {
      await rm(f.dir, { recursive: true, force: true });
    }
  },
);

test("future result/project paths through a symlinked directory cannot collide", async () => {
  const f = await setup();
  try {
    const dir = join(f.dir, "real"),
      alias = join(f.dir, "alias");
    await mkdir(dir);
    await symlink(dir, alias);
    expect(
      await main(
        [
          "fit",
          f.input,
          "--output",
          join(dir, "fit.json"),
          "--write",
          join(alias, "fit.json"),
          "--force",
        ],
        f.io,
      ),
    ).toBe(2);
    expect(f.output().stderr).toContain("different files");
    expect(await readFile(f.input, "utf8")).toBe(f.text);
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});
