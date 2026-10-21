import { realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

async function identity(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // Also compare future output files through symlinked parent directories.
    const absolute = resolve(path);
    const parent = dirname(absolute);
    if (parent === absolute) return absolute;
    return join(await identity(parent), basename(absolute));
  }
}

export async function sameFile(a: string, b: string): Promise<boolean> {
  if ((await identity(a)) === (await identity(b))) return true;
  try {
    const [sa, sb] = await Promise.all([stat(a), stat(b)]);
    return sa.dev === sb.dev && sa.ino === sb.ino;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return false;
  }
}
