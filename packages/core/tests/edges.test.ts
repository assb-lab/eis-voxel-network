import { describe, expect, test } from "vite-plus/test";
import {
  GB,
  VOID,
  buildNetwork,
  convertGbCells,
  decodeEncodedRoundTrip,
  encodeEdges,
  fillRectEdges,
  filled,
  generateGrains,
  hIndex,
  macroscopic,
  outlineRect,
  sampleImpedance,
  vIndex,
  type ModelParams,
} from "./helpers.ts";

const base: ModelParams = {
  sigmaBulk: 0.05,
  epsBulk: 100,
  sigmaGb: 1e-5,
  epsGb: 100,
  delta: 10e-9,
  epsVoid: 1,
  area: 1e-4,
  thickness: 500e-6,
  particleSize: 2e-6,
  cellsPerParticle: 1,
  autoGb: false,
  rs: 0,
  cpeQ: 0,
  cpeN: 1,
};
const f = [1e-2, 1e2, 1e5, 1e8];

describe("grain boundaries on voxel faces", () => {
  test("boundaries on every face equal the per-voxel particle model (autoGb, k = 1)", () => {
    const s = filled(5, 6);
    const all = { ...s, edges: fillRectEdges(s, 0, 0, 4, 5, 1) };
    const za = sampleImpedance(buildNetwork(all, base), base, f);
    const auto = { ...base, autoGb: true };
    const zb = sampleImpedance(buildNetwork(s, auto), auto, f);
    for (let i = 0; i < f.length; i++) {
      expect(za.re[i] / zb.re[i]).toBeCloseTo(1, 10);
      expect(za.im[i] / zb.im[i]).toBeCloseTo(1, 10);
    }
  });

  test("a full horizontal boundary adds one δ layer in series", () => {
    const s = filled(4, 6);
    const e = outlineRect(s, 0, 0, 3, 2, 1);
    // Outline of the top three rows: only the face below row 2 lies inside the grid.
    expect(Array.from(e.v).filter(Boolean)).toHaveLength(4);
    const m = macroscopic({ ...s, edges: e }, base);
    const rGb =
      (base.thickness * base.delta) / (6 * base.particleSize) / (base.sigmaGb * base.area);
    expect(m.rGb / rGb).toBeCloseTo(1, 6);
    expect(m.gbInterfaceFraction).toBeCloseTo(4 / (3 * 6 + 4 * 5), 10);
  });

  test("faces next to voids carry no boundary element", () => {
    const s = filled(3, 3);
    s.cells[4] = VOID;
    const edges = fillRectEdges(s, 0, 0, 2, 2, 1);
    const withE = macroscopic({ ...s, edges }, base);
    const auto = macroscopic(s, { ...base, autoGb: true });
    expect(withE.rTotal / auto.rTotal).toBeCloseTo(1, 10);
  });

  test("generated grains use faces between k×k grains", () => {
    const s = generateGrains({
      nx: 6,
      ny: 6,
      grain: 3,
      gbLines: true,
      voidFraction: 0,
      voidCluster: 1,
      seed: 1,
    });
    expect(Array.from(s.cells).some((c) => c === GB)).toBe(false);
    expect(s.edges!.h[hIndex(6, 2, 0)]).toBe(1);
    expect(s.edges!.h[hIndex(6, 1, 0)]).toBe(0);
    expect(s.edges!.v[vIndex(6, 0, 2)]).toBe(1);
  });

  test("legacy GB lines convert to one boundary per line", () => {
    const s = generateGrains({
      nx: 7,
      ny: 7,
      grain: 3,
      gbLines: true,
      gbMode: "cells",
      voidFraction: 0,
      voidCluster: 1,
      seed: 1,
    });
    const c = convertGbCells(s);
    expect(Array.from(c.cells).some((v) => v === GB)).toBe(false);
    // Horizontal GB line in row 3 → boundary on the face above it (rows 2|3).
    expect(c.edges!.v[vIndex(7, 0, 2)]).toBe(1);
    expect(c.edges!.v[vIndex(7, 0, 3)]).toBe(0);
    // Vertical GB line in column 3 → boundary on its left face (columns 2|3).
    expect(c.edges!.h[hIndex(7, 2, 0)]).toBe(1);
  });

  test("encoding round-trips", () => {
    const s = generateGrains({
      nx: 5,
      ny: 4,
      grain: 2,
      gbLines: true,
      voidFraction: 0,
      voidCluster: 1,
      seed: 1,
    });
    expect(decodeEncodedRoundTrip(s)).toBe(encodeEdges(s.edges!));
  });

  test("converting crossed legacy lines preserves a complete boundary in both directions", () => {
    const s = generateGrains({
      nx: 7,
      ny: 7,
      grain: 3,
      gbLines: true,
      gbMode: "cells",
      voidFraction: 0,
      voidCluster: 1,
      seed: 1,
    });
    const converted = convertGbCells(s);
    // A gap at the crossing gives current a bulk-only bypass around the boundary.
    for (let x = 0; x < 7; x++) expect(converted.edges!.v[vIndex(7, x, 2)]).toBe(1);
    for (let y = 0; y < 7; y++) expect(converted.edges!.h[hIndex(7, 2, y)]).toBe(1);
    const expected = filled(7, 7);
    expected.edges = outlineRect(expected, 0, 0, 2, 6, 1);
    expected.edges = outlineRect(expected, 0, 0, 6, 2, 1);
    const actualZ = sampleImpedance(buildNetwork(converted, base), base, f);
    const expectedZ = sampleImpedance(buildNetwork(expected, base), base, f);
    for (let i = 0; i < f.length; i++) {
      expect(actualZ.re[i] / expectedZ.re[i]).toBeCloseTo(1, 10);
      expect(actualZ.im[i] / expectedZ.im[i]).toBeCloseTo(1, 10);
    }
  });
});
