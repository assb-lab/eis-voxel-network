import type { ReactNode } from "react";

/** HTML rendering of the plot-label markup: $italic$, _{sub}, ^{sup}. */
export function Rich({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const re = /(\$[^$]+\$|_\{[^}]*\}|\^\{[^}]*\})/g;
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("$")) out.push(<i key={k++}>{tok.slice(1, -1)}</i>);
    else if (tok.startsWith("_")) out.push(<sub key={k++}>{tok.slice(2, -1)}</sub>);
    else out.push(<sup key={k++}>{tok.slice(2, -1)}</sup>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <span className="rich">{out}</span>;
}
