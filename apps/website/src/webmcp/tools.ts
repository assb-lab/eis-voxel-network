import {
  GB,
  PARAM_KEYS,
  VOID,
  BULK,
  DEFAULT_CRACK,
  anyFace,
  validChargeTransfer,
  validInterphase,
  type ContactSurface,
  copyEdges,
  crackStats,
  cracksOf,
  edgesOf,
  hIndex,
  logFrequencies,
  scenarioLayout,
  specValues,
  vIndex,
  validCrack,
  type Counterfactuals,
  type FitProgress,
  type ModelParams,
  type ParamKey,
  type ParamSpec,
  type ScenarioOptions,
  type Structure,
} from "@eis/core";
import {
  defaultContacts,
  MAX_SPECTRUM_POINTS,
  findTab,
  fittedTabPatch,
  summarizeTab,
  summarizeProject,
  tabFrequencies,
  tabModelOptions,
  tabModelParams,
  validSpec,
  type PressureTab,
  type Project,
} from "@eis/project";
import type { EditorHandle } from "../editor/bus.ts";
import { META_BY_KEY } from "../state/params.ts";
import type { ScenarioRun } from "../worker/client.ts";
import type { FitDone, FitRequest, SimulateRequest, SimulateResult } from "../worker/compute.ts";

/*
 * WebMCP tools: what an AI agent may read and change in the open app. Reads
 * never change the project. Changes go through the app's own paths (store
 * validation, result invalidation, the model editor's undo history) and none
 * deletes anything. Errors come back as { ok: false, error } so the agent can
 * read them (a thrown error reaches it only as an opaque UnknownError).
 */

export interface Deps {
  getProject(): Project;
  updateTab(id: string, patch: (t: PressureTab) => Partial<PressureTab>): void;
  setActive(id: string): void;
  simulate(req: Omit<SimulateRequest, "type">): Promise<SimulateResult>;
  /** DC resistances without each degradation mechanism (see counterfactualsAsync). */
  counterfactuals(
    structure: Structure,
    params: ModelParams,
  ): { promise: Promise<Counterfactuals>; cancel: () => void };
  /** Degradation scenarios with a matched DC increase (see scenariosAsync). */
  scenarios(
    structure: Structure,
    params: ModelParams,
    options: ScenarioOptions,
    freq: number[],
    lambda: number,
  ): { promise: Promise<ScenarioRun>; cancel: () => void };
  fit(
    req: Omit<FitRequest, "type">,
    onProgress: (p: FitProgress) => void,
  ): { promise: Promise<FitDone>; cancel: () => void };
  /** The model editor of a tab once `ready` holds (the tab must be open). */
  editor(tabId: string, ready?: (h: EditorHandle) => boolean): Promise<EditorHandle>;
  now(): Date;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint?: boolean; untrustedContentHint?: boolean };
  execute(input: Record<string, unknown>, options?: { signal?: AbortSignal }): Promise<unknown>;
}

const UNITS = "SI units: f Hz, Z Ohm, C F, sigma S/m, lengths m, permittivities relative.";

/** Values an agent can read: plain arrays, null for ∞ / NaN. */
export function plain(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_, v: unknown) => {
      if (ArrayBuffer.isView(v) && !(v instanceof DataView))
        return Array.from(v as unknown as ArrayLike<number>);
      if (typeof v === "number" && !Number.isFinite(v)) return null;
      return v;
    }),
  ) as unknown;
}

class InputError extends Error {}

const tabSchema = {
  type: "string",
  description:
    'Pressure tab: its id, its 1-based position (as listed by get_project_state), or its pressure in MPa when unique (e.g. "150"). Default: the active tab.',
};
const paramProps = Object.fromEntries(
  PARAM_KEYS.map((k) => [k, { type: "number", description: `${k} (SI)` }]),
);
const freqProps = {
  fmin: { type: "number", exclusiveMinimum: 0, description: "Lowest frequency [Hz]" },
  fmax: { type: "number", exclusiveMinimum: 0, description: "Highest frequency [Hz]" },
  per_decade: { type: "integer", minimum: 1, maximum: 100, description: "Points per decade" },
};

function str(input: Record<string, unknown>, key: string): string | undefined {
  const v = input[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new InputError(`${key} must be a string`);
  return v;
}

function tabOf(d: Deps, input: Record<string, unknown>): PressureTab {
  try {
    return findTab(d.getProject(), str(input, "tab"));
  } catch (err) {
    throw new InputError((err as Error).message, { cause: err });
  }
}

function bool(input: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = input[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "boolean") throw new InputError(`${key} must be true or false`);
  return v;
}

function optNumber(input: Record<string, unknown>, key: string, fallback: number): number {
  const v = input[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new InputError(`${key} must be a number`);
  return v;
}

/** Overrides { key: number } of model parameters, checked like the input fields. */
function overrides(d: PressureTab, raw: unknown): Partial<Record<ParamKey, number>> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw))
    throw new InputError("params must be an object");
  const out: Partial<Record<ParamKey, number>> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!(PARAM_KEYS as readonly string[]).includes(k))
      throw new InputError(`Unknown parameter ${k}`);
    const key = k as ParamKey;
    if (
      typeof v !== "number" ||
      !validSpec(key, { ...d.specs[key], value: v, min: 0, max: Math.max(v, 0) })
    )
      throw new InputError(`Invalid value for ${k}`);
    out[key] = v;
  }
  return out;
}

function frequencies(tab: PressureTab, input: Record<string, unknown>): number[] {
  const given = ["fmin", "fmax", "per_decade"].filter((k) => input[k] !== undefined);
  if (!given.length) return tabFrequencies(tab);
  const fmin = input.fmin ?? 0.1;
  const fmax = input.fmax ?? 1e7;
  const per = input.per_decade ?? 8;
  if (
    typeof fmin !== "number" ||
    typeof fmax !== "number" ||
    typeof per !== "number" ||
    !(fmin > 0) ||
    !(fmax > fmin) ||
    !Number.isInteger(per) ||
    per < 1 ||
    per > 100
  )
    throw new InputError("Need 0 < fmin < fmax and an integer per_decade in [1, 100]");
  if (Math.log10(fmax / fmin) * per + 1 > MAX_SPECTRUM_POINTS)
    throw new InputError(`At most ${MAX_SPECTRUM_POINTS} frequencies`);
  return Array.from(logFrequencies(fmax, fmin, per));
}

function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("cancelled");
}

/** Open a tab (if needed) and wait for its model editor. */
async function openEditor(d: Deps, tab: PressureTab): Promise<EditorHandle> {
  if (d.getProject().active !== tab.id) d.setActive(tab.id);
  return d.editor(tab.id);
}

function checkEditor(d: Deps, tab: PressureTab, handle: EditorHandle, signal?: AbortSignal) {
  checkCancelled(signal);
  // Opening the editor yields to React: do not apply coordinates or history to
  // a model the user has replaced while this call was waiting.
  if (
    handle.structure !== tab.structure ||
    findTab(d.getProject(), tab.id).structure !== tab.structure
  )
    throw new Error("The model changed while opening the editor; retry the call");
}

function tabRef(d: Deps, tab: PressureTab) {
  // By id: an edit replaces the tab object.
  const index = d.getProject().tabs.findIndex((t) => t.id === tab.id);
  return { id: tab.id, index: index + 1, pressureMPa: tab.pressure };
}

export function createTools(d: Deps): ToolDef[] {
  type Run = (
    input: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ) => Promise<object>;
  const tools: (Omit<ToolDef, "execute"> & { run: Run })[] = [];
  const def = (t: Omit<ToolDef, "execute">, run: Run) => tools.push({ ...t, run });

  def(
    {
      name: "get_project_state",
      title: "Get project state",
      description: `Overview of the open EIS Voxel Network project: processes (loading/unloading), pressure tabs with grid size, cell counts, model options, parameter values/fit flags/bounds, measured-data summary and last fit. Read-only. ${UNITS}`,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
    },
    async () => ({ project: summarizeProject(d.getProject()) }),
  );

  def(
    {
      name: "get_active_tab",
      title: "Get pressure tab",
      description: `Details of one pressure tab (default: the active one). With include_structure, also the voxel grid: cells as a string of nx·ny characters row by row from the top (WE) electrode ("0" bulk, "2" void, "1" legacy GB voxel) and grain-boundary faces ("1" = boundary; first the (nx−1)·ny faces right of each voxel row by row, then the nx·(ny−1) faces below), and crackFaces in the same order when the tab has cracks. Read-only. ${UNITS}`,
      inputSchema: {
        type: "object",
        properties: {
          tab: tabSchema,
          include_structure: { type: "boolean", description: "Include the voxel grid" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
    },
    async (input) => {
      const tab = tabOf(d, input);
      const out: Record<string, unknown> = {
        tab: summarizeTab(tab, d.getProject().tabs.indexOf(tab)),
      };
      if (bool(input, "include_structure", false)) {
        const e = edgesOf(tab.structure);
        out.structure = {
          nx: tab.structure.nx,
          ny: tab.structure.ny,
          cells: Array.from(tab.structure.cells).join(""),
          gbFaces: [...e.h, ...e.v].join(""),
          ...(anyFace(tab.structure.cracks)
            ? { crackFaces: [...tab.structure.cracks!.h, ...tab.structure.cracks!.v].join("") }
            : {}),
        };
      }
      return out;
    },
  );

  def(
    {
      name: "get_impedance",
      title: "Get impedance",
      description: `Model impedance of a pressure tab with its current parameters, computed exactly as the app does (at the measured frequencies, or 0.1 Hz–10 MHz without data), with the measured spectrum and macroscopic values (R_total, R_bulk, R_GB, apparent conductivities). Optionally the model DRT. Read-only. ${UNITS}`,
      inputSchema: {
        type: "object",
        properties: {
          tab: tabSchema,
          include_measured: {
            type: "boolean",
            description: "Include the measured spectrum (default true)",
          },
          include_drt: { type: "boolean", description: "Include the model DRT (default false)" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      const tab = tabOf(d, input);
      const sim = await d.simulate({
        structure: tab.structure,
        params: tabModelParams(tab),
        freq: tabFrequencies(tab),
        measured: null,
        lambda: tab.drtLambda,
        currentAt: null,
        drtMode: "cell",
      });
      return {
        tab: tabRef(d, tab),
        model: sim.model,
        measured: bool(input, "include_measured", true) && tab.data ? tab.data : null,
        metrics: sim.metrics,
        ...(bool(input, "include_drt", false)
          ? { drt: { tau: sim.drtModel.tau, gamma: sim.drtModel.gamma, rInf: sim.drtModel.rInf } }
          : {}),
      };
    },
  );

  def(
    {
      name: "get_fit_result",
      title: "Get fit result",
      description:
        "The stored fit of a pressure tab: fitted values and start values, 1σ errors (null = not determined by the data), identifiability (condition number, parameter sets the data cannot resolve), area-specific grain-boundary values, χ², iterations, convergence and macroscopic values. null when the tab has no current fit (editing the model clears it). Read-only. SI units.",
      inputSchema: {
        type: "object",
        properties: { tab: tabSchema },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      const tab = tabOf(d, input);
      return { tab: tabRef(d, tab), result: tab.result };
    },
  );

  def(
    {
      name: "get_counterfactuals",
      title: "Get counterfactual resistances",
      description: `DC resistance of a pressure tab with each subset of its degradation mechanisms removed: grain boundaries (made ideal), crack faces (closed), contact loss (full contact), electrode interphase and charge transfer (dropped). Per mechanism: removeOne (R_total − R without it), alone (R with only it − R without all), shapley (the change averaged over every removal order; the shares add up to R_total − rClean) and min/max over the orders; interaction = (R_total − rClean) − Σ alone. The mechanisms interact, so no additive split is implied. Optional parameter overrides as in run_simulation. Does not change the project. Internal voids stay as microstructure. ${UNITS}`,
      inputSchema: {
        type: "object",
        properties: {
          tab: tabSchema,
          params: {
            type: "object",
            properties: paramProps,
            additionalProperties: false,
            description: "Parameter overrides (SI)",
          },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      const tab = tabOf(d, input);
      const values = { ...specValues(tab.specs), ...overrides(tab, input.params) };
      const params = tabModelParams(tab, values);
      const cf = await d.counterfactuals(tab.structure, params).promise;
      return {
        tab: tabRef(d, tab),
        mechanisms: cf.mechanisms,
        rTotal: cf.rTotal,
        rClean: cf.rClean,
        interaction: cf.interaction,
        shares: cf.mechanisms.map((m) => ({ mechanism: m, ...cf.shares[m]! })),
        subsets: cf.byPresent.map((r, mask) => ({
          present: cf.mechanisms.filter((_, i) => mask & (1 << i)),
          r,
        })),
      };
    },
  );

  def(
    {
      name: "compare_scenarios",
      title: "Compare degradation scenarios",
      description: `Synthetic degradation scenarios of a pressure tab, each raising the sample's DC resistance by the same amount over a reference (the tab without cracks or contact loss, full contact on both electrodes, interphases removed, charge transfer as set per electrode else the default): contact loss at the top electrode (columns grown from seeded clusters), one contiguous horizontal crack at the given depth, a top interphase (r_A = d/σ solved to the target), contact loss + interphase (contact loss aims at 1/2 of the target) and contact loss + crack + interphase (1/3 each in that order, the interphase fills the rest). Contact loss and cracks are discrete, so their count closest to the target is chosen; compare deltaR with target. The shares follow the order of addition and are not the counterfactual Shapley shares. Optionally the sample spectra (no Rs / CPE) at the tab's frequencies. Does not change the project; the app's "Degradation scenarios" dialog can add them as tabs. ${UNITS}`,
      inputSchema: {
        type: "object",
        properties: {
          tab: tabSchema,
          increase_percent: {
            type: "number",
            minimum: 0,
            maximum: 1000,
            description: "DC resistance increase over the reference in percent (default 30)",
          },
          seed: {
            type: "integer",
            minimum: 0,
            description: "Seed of the lost columns and crack faces (default 1)",
          },
          void_clusters: {
            type: "integer",
            minimum: 1,
            description: "Clusters the lost columns grow from (default 3)",
          },
          crack_depth_percent: {
            type: "number",
            minimum: 0,
            maximum: 100,
            description: "Depth of the crack row below the top electrode in percent (default 50)",
          },
          include_spectra: {
            type: "boolean",
            description: "Include the sample spectra (default false)",
          },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      const tab = tabOf(d, input);
      const increase = optNumber(input, "increase_percent", 30);
      const depth = optNumber(input, "crack_depth_percent", 50);
      const seed = optNumber(input, "seed", 1);
      const clusters = optNumber(input, "void_clusters", 3);
      if (!(increase >= 0 && increase <= 1000))
        throw new InputError("increase_percent must be in [0, 1000]");
      if (!(depth >= 0 && depth <= 100))
        throw new InputError("crack_depth_percent must be in [0, 100]");
      if (!Number.isInteger(seed) || seed < 0 || seed > 2 ** 31 - 1)
        throw new InputError("seed must be an integer ≥ 0");
      if (!Number.isInteger(clusters) || clusters < 1 || clusters > tab.structure.nx)
        throw new InputError(`void_clusters must be an integer in [1, ${tab.structure.nx}]`);
      const options: ScenarioOptions = {
        increase: increase / 100,
        seed,
        voidClusters: clusters,
        crackDepth: depth / 100,
      };
      const spectra = bool(input, "include_spectra", false);
      const freq = spectra ? tabFrequencies(tab) : [];
      const run = await d.scenarios(
        tab.structure,
        tabModelParams(tab),
        options,
        freq,
        tab.drtLambda,
      ).promise;
      return {
        tab: tabRef(d, tab),
        options,
        rReference: run.scenarios[0].r,
        target: run.scenarios[0].target,
        ...(spectra ? { freq } : {}),
        scenarios: run.scenarios.map((sc, i) => ({
          id: sc.id,
          r: sc.r,
          deltaR: sc.deltaR,
          gapColumns: sc.gapColumns,
          crackFaces: sc.crackFaces,
          interphaseRA: sc.interphaseRA,
          ...scenarioLayout(sc),
          ...(spectra ? { spectrum: run.spectra[i] } : {}),
        })),
      };
    },
  );

  def(
    {
      name: "run_simulation",
      title: "Run simulation",
      description: `What-if simulation of a pressure tab: its structure and parameters with the given overrides, optionally on another frequency sweep. Does not change the project. ${UNITS}`,
      inputSchema: {
        type: "object",
        properties: {
          tab: tabSchema,
          params: {
            type: "object",
            properties: paramProps,
            additionalProperties: false,
            description: "Parameter overrides (SI)",
          },
          ...freqProps,
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      const tab = tabOf(d, input);
      const values = { ...specValues(tab.specs), ...overrides(tab, input.params) };
      const params = tabModelParams(tab, values);
      const freq = frequencies(tab, input);
      const sim = await d.simulate({
        structure: tab.structure,
        params,
        freq,
        measured: null,
        lambda: tab.drtLambda,
        currentAt: null,
        drtMode: "cell",
      });
      return { tab: tabRef(d, tab), params, model: sim.model, metrics: sim.metrics };
    },
  );

  def(
    {
      name: "set_parameters",
      title: "Set parameters",
      description:
        "Change model parameters of a pressure tab: value, whether it is fitted, and its fit bounds (SI). Checked like the input fields; changing a parameter clears the tab's stored fit, as in the app. Returns the previous and new settings so they can be restored.",
      inputSchema: {
        type: "object",
        properties: {
          tab: tabSchema,
          params: {
            type: "object",
            description: "Per parameter: { value?, fit?, min?, max? }",
            properties: Object.fromEntries(
              PARAM_KEYS.map((k) => [
                k,
                {
                  type: "object",
                  properties: {
                    value: { type: "number" },
                    fit: { type: "boolean" },
                    min: { type: "number" },
                    max: { type: "number" },
                  },
                  additionalProperties: false,
                },
              ]),
            ),
            additionalProperties: false,
          },
        },
        required: ["params"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
    },
    async (input) => {
      const tab = tabOf(d, input);
      const raw = input.params;
      if (!raw || typeof raw !== "object" || Array.isArray(raw))
        throw new InputError("params must be an object");
      const next: Partial<Record<ParamKey, ParamSpec>> = {};
      for (const [k, patch] of Object.entries(raw)) {
        if (!(PARAM_KEYS as readonly string[]).includes(k))
          throw new InputError(`Unknown parameter ${k}`);
        if (!patch || typeof patch !== "object") throw new InputError(`${k} must be an object`);
        const key = k as ParamKey;
        const spec = { ...tab.specs[key], ...(patch as Partial<ParamSpec>) };
        if (!validSpec(key, spec)) throw new InputError(`Invalid settings for ${k}`);
        next[key] = spec;
      }
      const keys = Object.keys(next) as ParamKey[];
      const previous = Object.fromEntries(keys.map((k) => [k, tab.specs[k]]));
      const material = keys.some((k) => META_BY_KEY[k].group === "material");
      d.updateTab(tab.id, (cur) => ({
        specs: { ...cur.specs, ...next },
        // As in the parameter form: editing material constants leaves the preset.
        ...(material && cur.material !== "custom" ? { material: "custom" } : {}),
      }));
      return { tab: tabRef(d, tab), previous, current: next };
    },
  );

  def(
    {
      name: "set_crack_properties",
      title: "Set crack properties",
      description:
        "Set the opening of a pressure tab's crack faces: width w [m] (0 = no-crack limit), relative permittivity eps of the filling and its conductivity sigma [S/m] (0 = empty crack). Each cracked face adds w/(sigma + jωε₀·eps) per face area in series. Clears the tab's stored fit. Returns the previous and new values.",
      inputSchema: {
        type: "object",
        properties: {
          tab: tabSchema,
          width: { type: "number", minimum: 0 },
          eps: { type: "number", exclusiveMinimum: 0 },
          sigma: { type: "number", minimum: 0 },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
    },
    async (input) => {
      const tab = tabOf(d, input);
      const previous = tab.crack ?? DEFAULT_CRACK;
      const next = { ...previous };
      for (const k of ["width", "eps", "sigma"] as const) {
        const v = input[k];
        if (v === undefined) continue;
        if (typeof v !== "number") throw new InputError(`${k} must be a number`);
        next[k] = v;
      }
      if (!validCrack(next)) throw new InputError("Need width ≥ 0, eps > 0 and sigma ≥ 0");
      d.updateTab(tab.id, () => ({ crack: next }));
      return { tab: tabRef(d, tab), previous, current: next };
    },
  );

  def(
    {
      name: "set_electrode_interface",
      title: "Set electrode interface",
      description:
        'Set the local interface of one electrode ("top" = WE, "bottom" = CE, or "both") on its contact patches (each column has area A/nx): an interphase layer, area-specific z = thickness/(sigma + jωε₀·eps), and charge transfer z = 1/(1/r + jω·c) with r [Ω·m²] and c [F/m²]. Each is off unless given; null switches it off, omitting keeps it. Gap columns get neither, unless interphase_under_gap keeps the interphase under them in series with the gap. Added in physical units, not scaled with the sample thickness L. Enables the electrode contact model (all columns in contact) when it is off. Clears the tab\'s stored fit. Returns the previous and new settings.',
      inputSchema: {
        type: "object",
        properties: {
          tab: tabSchema,
          side: { type: "string", enum: ["top", "bottom", "both"] },
          interphase: {
            type: ["object", "null"],
            properties: {
              thickness: { type: "number", exclusiveMinimum: 0, description: "[m]" },
              sigma: { type: "number", minimum: 0, description: "[S/m]; 0 blocks DC" },
              eps: { type: "number", exclusiveMinimum: 0 },
            },
            required: ["thickness", "sigma", "eps"],
            additionalProperties: false,
          },
          charge_transfer: {
            type: ["object", "null"],
            properties: {
              r: { type: "number", exclusiveMinimum: 0, description: "r_ct [Ω·m²]" },
              c: { type: "number", minimum: 0, description: "c_dl [F/m²]" },
            },
            required: ["r", "c"],
            additionalProperties: false,
          },
          interphase_under_gap: { type: "boolean" },
        },
        required: ["side"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
    },
    async (input) => {
      const tab = tabOf(d, input);
      const sides =
        input.side === "both"
          ? (["top", "bottom"] as const)
          : input.side === "top" || input.side === "bottom"
            ? ([input.side] as const)
            : null;
      if (!sides) throw new InputError('side must be "top", "bottom" or "both"');
      const { interphase, charge_transfer: chargeTransfer, interphase_under_gap: under } = input;
      if (interphase !== undefined && interphase !== null && !validInterphase(interphase))
        throw new InputError("interphase needs thickness > 0, sigma ≥ 0 and eps > 0");
      if (
        chargeTransfer !== undefined &&
        chargeTransfer !== null &&
        !validChargeTransfer(chargeTransfer)
      )
        throw new InputError("charge_transfer needs r > 0 and c ≥ 0");
      if (under !== undefined && typeof under !== "boolean")
        throw new InputError("interphase_under_gap must be true or false");
      if (interphase === undefined && chargeTransfer === undefined && under === undefined)
        throw new InputError("Nothing to change");
      const layers = (side: ContactSurface | undefined) =>
        side
          ? {
              interphase: side.interphase ?? null,
              charge_transfer: side.chargeTransfer ?? null,
              interphase_under_gap: !!side.interphaseUnderGap,
            }
          : null;
      const before = tab.electrodes;
      const next = structuredClone(before ?? defaultContacts(tab));
      for (const key of sides) {
        const side = next[key];
        if (interphase === null) delete side.interphase;
        else if (interphase !== undefined) side.interphase = { ...interphase };
        if (chargeTransfer === null) delete side.chargeTransfer;
        else if (chargeTransfer !== undefined) side.chargeTransfer = { ...chargeTransfer };
        if (under === false) delete side.interphaseUnderGap;
        else if (under === true) side.interphaseUnderGap = true;
      }
      d.updateTab(tab.id, () => ({ electrodes: next }));
      return {
        tab: tabRef(d, tab),
        enabledContactModel: !before,
        previous: { top: layers(before?.top), bottom: layers(before?.bottom) },
        current: { top: layers(next.top), bottom: layers(next.bottom) },
      };
    },
  );

  def(
    {
      name: "run_fit",
      title: "Run fit",
      description:
        "Fit a pressure tab to its measured spectrum with its own free parameters, bounds, frequency range and weighting (as the Fit button). The fitted values and the result are stored in the tab like a fit started by hand; the start values stay in the result, so the app can revert the fit. Returns the result (see get_fit_result). Can take a while on large grids; cancelling the call cancels the fit.",
      inputSchema: {
        type: "object",
        properties: { tab: tabSchema },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
    },
    async (input, options) => {
      const tab = tabOf(d, input);
      if (!tab.data) throw new InputError("This tab has no measured data");
      const start = specValues(tab.specs);
      const job = d.fit(
        {
          structure: tab.structure,
          specs: tab.specs,
          opts: tabModelOptions(tab),
          data: tab.data,
          settings: { ...tab.fit },
        },
        () => {},
      );
      const abort = () => job.cancel();
      options?.signal?.addEventListener("abort", abort, { once: true });
      try {
        const { result, metrics } = await job.promise;
        checkCancelled(options?.signal);
        let applied = false;
        d.updateTab(tab.id, (cur) => {
          const patch = fittedTabPatch(cur, tab, result, metrics, start, d.now().toISOString());
          applied = !!patch.result;
          return patch;
        });
        return {
          tab: tabRef(d, tab),
          // The model was edited while fitting: the result belongs to the old inputs.
          applied,
          result,
          metrics,
        };
      } finally {
        options?.signal?.removeEventListener("abort", abort);
      }
    },
  );

  def(
    {
      name: "update_voxels",
      title: "Edit voxels",
      description:
        'Edit the voxel grid of a pressure tab through its model editor (the tab is opened): set cells to "bulk" or "void" (x = column from the left, y = row from the top / WE electrode, both from 0), fill a rectangle, set or clear grain boundaries on voxel faces ("right" = between (x, y) and (x+1, y), "down" = between (x, y) and (x, y+1)), and set or clear cracks on faces (independent of the grain boundaries; their opening is set with set_crack_properties). Applied as one editor step: Undo in the app (or undo_voxels) reverts it, the "GB around voids" rule applies when it is on, and the stored fit is cleared.',
      inputSchema: {
        type: "object",
        properties: {
          tab: tabSchema,
          rect: {
            type: "object",
            properties: {
              x0: { type: "integer", minimum: 0 },
              y0: { type: "integer", minimum: 0 },
              x1: { type: "integer", minimum: 0 },
              y1: { type: "integer", minimum: 0 },
              type: { enum: ["bulk", "void"] },
            },
            required: ["x0", "y0", "x1", "y1", "type"],
            additionalProperties: false,
            description: "Fill this inclusive rectangle first",
          },
          cells: {
            type: "array",
            maxItems: 9216,
            items: {
              type: "object",
              properties: {
                x: { type: "integer", minimum: 0 },
                y: { type: "integer", minimum: 0 },
                type: { enum: ["bulk", "void"] },
              },
              required: ["x", "y", "type"],
              additionalProperties: false,
            },
          },
          gb_faces: {
            type: "array",
            maxItems: 18432,
            items: {
              type: "object",
              properties: {
                x: { type: "integer", minimum: 0 },
                y: { type: "integer", minimum: 0 },
                side: { enum: ["right", "down"] },
                boundary: { type: "boolean" },
              },
              required: ["x", "y", "side", "boundary"],
              additionalProperties: false,
            },
          },
          crack_faces: {
            type: "array",
            maxItems: 18432,
            items: {
              type: "object",
              properties: {
                x: { type: "integer", minimum: 0 },
                y: { type: "integer", minimum: 0 },
                side: { enum: ["right", "down"] },
                crack: { type: "boolean" },
              },
              required: ["x", "y", "side", "crack"],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
    },
    async (input, options) => {
      const tab = tabOf(d, input);
      const { nx, ny } = tab.structure;
      const kind = (v: unknown) => {
        if (v === "bulk") return BULK;
        if (v === "void") return VOID;
        throw new InputError('type must be "bulk" or "void"');
      };
      const at = (x: unknown, y: unknown) => {
        if (!Number.isInteger(x) || !Number.isInteger(y))
          throw new InputError("x and y must be integers");
        const [cx, cy] = [x as number, y as number];
        if (cx < 0 || cy < 0 || cx >= nx || cy >= ny)
          throw new InputError(`(${cx}, ${cy}) is outside the ${nx} × ${ny} grid`);
        return [cx, cy] as const;
      };
      const list = (key: string, max: number) => {
        const v = input[key];
        if (v === undefined) return [] as Record<string, unknown>[];
        if (!Array.isArray(v) || v.length > max)
          throw new InputError(`${key} must be an array of at most ${max} items`);
        return v as Record<string, unknown>[];
      };
      // Validate everything before touching the editor.
      const rect = input.rect as Record<string, unknown> | undefined;
      const r = rect && { a: at(rect.x0, rect.y0), b: at(rect.x1, rect.y1), type: kind(rect.type) };
      const cells = list("cells", nx * ny).map((c) => ({ p: at(c.x, c.y), type: kind(c.type) }));
      const faceList = (key: string, flag: string) =>
        list(key, 2 * nx * ny).map((f) => {
          const [x, y] = at(f.x, f.y);
          if (f.side === "right" ? x >= nx - 1 : f.side === "down" ? y >= ny - 1 : true)
            throw new InputError(`No ${String(f.side)} face at (${x}, ${y})`);
          if (typeof f[flag] !== "boolean") throw new InputError(`${flag} must be true or false`);
          return { x, y, side: f.side as "right" | "down", on: f[flag] as boolean };
        });
      const faces = faceList("gb_faces", "boundary");
      const crackFaces = faceList("crack_faces", "crack");
      if (!r && !cells.length && !faces.length && !crackFaces.length)
        throw new InputError("Nothing to edit");

      const h = await openEditor(d, tab);
      checkEditor(d, tab, h, options?.signal);
      const s = h.structure;
      if (s.cells.includes(GB) && faces.length)
        throw new InputError(
          "This structure has legacy GB voxels; convert them to boundaries in the editor first",
        );
      const next = Uint8Array.from(s.cells);
      const edges = copyEdges(edgesOf(s));
      if (r)
        for (let y = Math.min(r.a[1], r.b[1]); y <= Math.max(r.a[1], r.b[1]); y++)
          for (let x = Math.min(r.a[0], r.b[0]); x <= Math.max(r.a[0], r.b[0]); x++)
            next[y * nx + x] = r.type;
      for (const c of cells) next[c.p[1] * nx + c.p[0]] = c.type;
      const cracks = copyEdges(cracksOf(s));
      const setFace = (e: typeof edges, f: { x: number; y: number; side: string; on: boolean }) => {
        if (f.side === "right") e.h[hIndex(nx, f.x, f.y)] = +f.on;
        else e.v[vIndex(nx, f.x, f.y)] = +f.on;
      };
      for (const f of faces) setFace(edges, f);
      for (const f of crackFaces) setFace(cracks, f);
      const beforeCracks = cracksOf(s);
      const changedCracks =
        cracks.h.reduce((n, v, i) => n + +(v !== beforeCracks.h[i]), 0) +
        cracks.v.reduce((n, v, i) => n + +(v !== beforeCracks.v[i]), 0);
      const changedCells = next.reduce((n, v, i) => n + +(v !== s.cells[i]), 0);
      const before = edgesOf(s);
      const changedFaces =
        edges.h.reduce((n, v, i) => n + +(v !== before.h[i]), 0) +
        edges.v.reduce((n, v, i) => n + +(v !== before.v[i]), 0);
      if (!changedCells && !changedFaces && !changedCracks)
        return { tab: tabRef(d, tab), changedCells: 0, changedFaces: 0, changedCracks: 0 };
      h.commit({ cells: next, edges, cracks });
      const after = await d.editor(tab.id, (e) => e.structure !== s);
      const now = findTab(d.getProject(), tab.id);
      return {
        tab: tabRef(d, tab),
        changedCells,
        changedFaces,
        changedCracks,
        cracks: crackStats(after.structure),
        cells: summarizeTab(now, d.getProject().tabs.indexOf(now)).grid.cells,
        // The editor may add or remove boundaries around voids ("GB around voids").
        appliedFaceChanges:
          edgesOf(after.structure).h.reduce((n, v, i) => n + +(v !== before.h[i]), 0) +
          edgesOf(after.structure).v.reduce((n, v, i) => n + +(v !== before.v[i]), 0),
        undo: "undo_voxels reverts this edit",
      };
    },
  );

  for (const [name, title, verb] of [
    ["undo_voxels", "Undo voxel edit", "undo"],
    ["redo_voxels", "Redo voxel edit", "redo"],
  ] as const)
    def(
      {
        name,
        title,
        description: `${verb === "undo" ? "Undo the last" : "Redo the last undone"} edit in the model editor of a pressure tab (the tab is opened), exactly like the editor's ${verb === "undo" ? "Undo" : "Redo"} button. The editor's history is kept while the tab stays open.`,
        inputSchema: {
          type: "object",
          properties: { tab: tabSchema },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false },
      },
      async (input, options) => {
        const tab = tabOf(d, input);
        const h = await openEditor(d, tab);
        checkEditor(d, tab, h, options?.signal);
        const s = h.structure;
        const done = verb === "undo" ? h.undo() : h.redo();
        if (done) await d.editor(tab.id, (e) => e.structure !== s);
        return { tab: tabRef(d, tab), [verb === "undo" ? "undone" : "redone"]: done };
      },
    );

  return tools.map(({ run, ...t }) => ({
    ...t,
    async execute(input, options) {
      try {
        if (options?.signal?.aborted) return { ok: false, error: "cancelled" };
        return plain({ ok: true, ...(await run(input ?? {}, options)) });
      } catch (err) {
        const message = (err as Error).message;
        return {
          ok: false,
          error: message === "cancelled" ? "cancelled" : message,
          ...(err instanceof InputError ? { kind: "input" } : {}),
        };
      }
    },
  }));
}
