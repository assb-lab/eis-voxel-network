/*
 * Machine-readable output. JSON: two-space indented, typed arrays as plain
 * arrays, non-finite numbers (∞, NaN) as null. CSV: one header row, optional
 * "# key: value" comment lines first (metadata), values as full-precision numbers.
 */

export function toJson(value: unknown): string {
  return (
    JSON.stringify(
      value,
      (_, v: unknown) => {
        if (ArrayBuffer.isView(v) && !(v instanceof DataView))
          return Array.from(v as unknown as ArrayLike<number>);
        if (typeof v === "number" && !Number.isFinite(v)) return null;
        return v;
      },
      2,
    ) + "\n"
  );
}

function cell(v: unknown): string {
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  const s =
    v === null || v === undefined
      ? ""
      : typeof v === "object"
        ? JSON.stringify(v)
        : String(v as string | boolean | bigint);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function toCsv(
  header: string[],
  rows: unknown[][],
  comments: Record<string, unknown> | null,
): string {
  const lines: string[] = [];
  if (comments)
    for (const [k, v] of Object.entries(comments))
      lines.push(
        `# ${k}: ${typeof v === "string" ? v.replaceAll("\r", "\\r").replaceAll("\n", "\\n") : JSON.stringify(v)}`,
      );
  lines.push(header.map(cell).join(","));
  for (const r of rows) lines.push(r.map(cell).join(","));
  return lines.join("\n") + "\n";
}
