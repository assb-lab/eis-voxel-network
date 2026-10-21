import { decodeEdges, encodeEdges, type Structure } from "../src/index.ts";

export * from "../src/index.ts";

export function decodeEncodedRoundTrip(s: Structure): string {
  return encodeEdges(decodeEdges(encodeEdges(s.edges!), s.nx, s.ny));
}
