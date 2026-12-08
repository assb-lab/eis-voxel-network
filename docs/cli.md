# eis-voxel CLI

`eis-voxel` runs the computations of EIS Voxel Network on a project file without the browser: for scripts, batch jobs and AI agents (Codex, Claude Code, ChatGPT, …). It uses the same `@eis/core` engine and the same project model (`@eis/project`) as the web app, so a tab gives the same spectra and fits in both.

## Install and run

```bash
vp install
vp run @eis/cli#build                          # → packages/cli/dist/eis-voxel.mjs (single file, Node ≥ 22)
node packages/cli/dist/eis-voxel.mjs --help
```

`eis-voxel.mjs` has no dependencies and can be copied anywhere with Node.js 22 or later.

## Input

- A project saved by the web app (**Save** → `.eisvoxel.json`, format v2; v1 files are migrated). `-` reads the project from stdin.
- The input is never modified. Symlinks, hard links and symlinked parent directories are checked as aliases of the same file. Result (`--output`) and project (`--write`) paths must be different, even with `--force`. `--output` and `--write` refuse to write to the input path unless `--force` is given.
- `--tab` selects a pressure tab by id, by 1-based position (as `inspect` lists them), or by pressure in MPa (`--tab 150` or `--tab 150MPa`) when only one tab has it. Without `--tab`, the project's active tab is used.

## Output

- stdout carries only the result. Messages, `wrote <file>` notices and `--progress` lines go to stderr.
- JSON: two-space indented. Every JSON result has a `meta` object: `tool`, `version`, `command`, `input`, `tab` (`id`, `index`, `process`, `pressureMPa`, `label`) when a tab is involved, `units`, `createdAt`.
- CSV: one header row. Unless `--plain` is given, `# key: value` comment lines with the same metadata plus model `params` and `options` come first (pandas: `read_csv(..., comment="#")`).
- Units: SI throughout (Hz, Ω, F, S/m, m; permittivities relative). Non-finite numbers (∞, NaN) are `null` in JSON and empty in CSV, e.g. `rTotal` without a DC path.
- `--format json|csv` selects the format; `simulate`, `drt`, `sweep`, `counterfactual` and `scenarios` support both. `inspect`, `fit`, `fit-global` and `rve` are JSON-only and reject CSV. An `--output` ending in `.json` or `.csv` sets the format too. Options unsupported by the selected command are rejected before computation or writing. Frequency options apply only to model DRT, spectral sweeps or `scenarios --spectra`; generated spectra are limited to 2,048 points.
- Exit codes: `0` success, `1` input or computation error, `2` usage error.

## Commands

| Command          | Default output | What it does                                                                                                                                                                                                                                                      |
| ---------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inspect`        | JSON           | Processes and tabs: grid and cell counts, voxel size, model options (applied end correction, electrode contacts with their interphase and charge transfer, cracks), parameter specs, data summary, fit settings, last fit                                         |
| `simulate`       | CSV            | Whole-cell and sample spectrum of a tab at its measured frequencies (or `--fmin/--fmax/--per-decade`); JSON adds the parameters, options and macroscopic metrics                                                                                                  |
| `drt`            | CSV            | DRT of the measured data (`--source data`, default when present) or the model (`--source model`), of the whole cell or the sample (`--mode cell                                                                                                                   | sample`), with `--lambda` (default: the tab's) |
| `fit`            | JSON           | Fit a tab to its data with its own free parameters, bounds, range and weighting (`--max-iter` overrides the limit); `--write out.json` saves the project with the fitted values and result                                                                        |
| `fit-global`     | JSON           | Shared fit of several tabs (`--tabs`, default: all tabs with data); `--shared` / `--individual` lists replace the defaults (material constants shared, Rs/Q/n per tab); `--write` applies the values                                                              |
| `rve`            | JSON           | Representative-volume check: the grid against its four quadrants                                                                                                                                                                                                  |
| `sweep`          | CSV            | One parameter over `--min`…`--max` in `--steps` (log or linear `--scale`): macroscopic values per step, or with `--spectra` the whole-cell spectrum per step (long format)                                                                                        |
| `counterfactual` | JSON           | DC resistance with each subset of the degradation mechanisms removed (grain boundaries, cracks, contact loss, interphase, charge transfer), with each mechanism’s shares (see [counterfactuals.md](counterfactuals.md))                                           |
| `scenarios`      | JSON           | Contact loss, a crack, an interphase and their combinations, each raising the DC resistance by the same `--increase` % over a reference with full contact (`--seed`, `--clusters`, `--depth`); `--spectra` adds sample spectra (see [scenarios.md](scenarios.md)) |

### simulate (CSV)

`freq_Hz, Zre_Ohm, Zim_Ohm, Zre_sample_Ohm, Zim_sample_Ohm` — whole cell (sample + Rs + CPE) and sample alone.
JSON: `{ meta, settings: { frequencies: "measured"|"default"|"sweep", params, options }, spectrum: { freq, re, im, sampleRe, sampleIm }, metrics }`.

### drt (CSV)

`tau_s, gamma_Ohm`, with `rInf_Ohm` and `cSeries_F` among the comment lines. JSON: `{ meta, settings: { source, mode, lambda }, drt: { tau, gamma, rInf, cSeries, fitRe, fitIm } }`.

### fit (JSON)

`{ meta, settings: { fMin, fMax, weighting, maxIterations, options, free }, start, result, metrics }` where `result` is the fit result of the app: `values`, `stdErr` (null when not determined), `identifiability` (`condition`, `degenerate`), `gbAreal` (δ-independent `rGbA` [Ω m²] and `cGbA` [F m⁻²] with errors), `chi2`, `iterations`, `converged`, `points`.

### fit-global (JSON)

`{ meta, settings: { modes, maxIterations, tabs }, shared: { key: { value, err } }, gbAreal, chi2, totalSsr, iterations, converged, condition, degenerate, tabs: [{ id, pressureMPa, process, values, stdErr, ssr, ssrOwnFit, gbAreal }] }`.
Each tab’s `gbAreal` contains `rGbA`, `cGbA`, `rErr`, `cErr` (SI), including when δ is fitted individually; unavailable values are null.
`ssr` is the weighted residual sum of squares of the tab in the shared fit; `ssrOwnFit` is estimated from the tab's last separate fit (null if none).

### rve (JSON)

`{ meta, result: { windows: [{ id, nx, ny, metrics, connected }], summary: [{ quantity, full, quadrantMean, change, spread, verdict }], percolation, verdict } }` — verdicts `ok` (≤ 5 %), `fair` (≤ 20 %), `poor`, or `na`.

### sweep (CSV)

`<param>, rTotal_Ohm, rBulk_Ohm, rGb_Ohm, rInterface_Ohm, sigmaTotal_S_per_m, sigmaBulkApparent_S_per_m, sigmaGbApparent_S_per_m, cGeo_F`; with `--spectra`: `<param>, freq_Hz, Zre_Ohm, Zim_Ohm`. JSON: `{ meta, settings: { param, values, frequencies }, points: [{ value, metrics, spectrum }] }`.
Parameters: `sigmaBulk epsBulk sigmaGb epsGb delta epsVoid area thickness particleSize rs cpeQ cpeN` (SI). Structural changes (void fraction, contact masks) are edits of the structure and are not swept.

### counterfactual (JSON)

`{ meta, settings: { params, options }, result: { mechanisms, rTotal, rClean, interaction, shares: [{ mechanism, removeOne, alone, shapley, min, max }], subsets: [{ present, r }] } }` (Ω). CSV: `mechanism, removeOne_Ohm, alone_Ohm, shapley_Ohm, min_Ohm, max_Ohm`, with `rTotal_Ohm`, `rClean_Ohm` and `interaction_Ohm` among the comment lines.

### scenarios (JSON)

`{ meta, settings: { params, options, scenario: { increase, seed, voidClusters, crackDepth }, frequencies }, result: { rReference, target, scenarios: [{ id, r, deltaR, target, gapColumns, crackFaces, interphaseRA, lostColumns, crack: { row, columns } | null, electrodes, spectrum }] } }`. Scenario ids: `reference`, `void`, `crack`, `interphase`, `voidInterphase`, `voidCrackInterphase`. Resistances in Ω and `interphaseRA` in Ω m², all of the sample without Rs or CPE. `lostColumns` are the 0-based top-electrode columns without contact. `crack.row` is the 0-based row from the top whose lower faces are cracked. `spectrum` (`{ freq, re, im }`, sample only) is present with `--spectra`, else `null`. `--increase` and `--depth` are in percent (defaults 30 and 50). CSV: `scenario, R_Ohm, deltaR_Ohm, target_Ohm, gapColumns, crackFaces, interphaseRA_Ohm_m2`; with `--spectra`: `scenario, freq_Hz, Zre_Ohm, Zim_Ohm`.

## Examples

```bash
E="node packages/cli/dist/eis-voxel.mjs"

# What is in the project?
$E inspect lgps.eisvoxel.json | jq '.project.tabs[] | {index, id, pressureMPa, points: .data.points}'

# Grain-boundary conductivity over four decades: macroscopic values, then spectra and DRTs
$E sweep lgps.eisvoxel.json --tab 2 --param sigmaGb --min 1e-8 --max 1e-4 --steps 50 -o sweep.csv
$E sweep lgps.eisvoxel.json --tab 2 --param sigmaGb --min 1e-8 --max 1e-4 --steps 5 --spectra -o spectra.csv

# Fit one pressure and keep the fitted project for the app
$E fit series.eisvoxel.json --tab 150MPa --progress --write series-fitted.eisvoxel.json > fit150.json

# Can one set of material constants describe the whole loading series?
$E fit-global series.eisvoxel.json --tabs 1,2,3,4 --max-iter 200 > shared.json
jq '.tabs[] | {pressureMPa, ssr, ssrOwnFit}' shared.json

# Model DRT of the sample without the electrode terms
$E drt series.eisvoxel.json --tab 3 --source model --mode sample --plain > drt.csv

# Contact loss, crack and interphase with the same +50 % DC increase, with sample spectra
$E scenarios series.eisvoxel.json --tab 2 --increase 50 --spectra -f csv -o scenarios.csv

# Is the drawn grid large enough?
$E rve series.eisvoxel.json --tab 3 | jq '.result.verdict, .result.summary'
```
