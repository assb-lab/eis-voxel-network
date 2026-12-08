# WebMCP tools

In browsers that support [WebMCP](https://github.com/webmachinelearning/webmcp), the web app registers tools on `document.modelContext` so that an AI agent in the browser can read and operate the open project. Everything runs in the page, so it also works from the single `index.html` (no server).

## Support

- WebMCP is a Draft Community Group Report of the W3C Web Machine Learning CG, not a standard. In Chrome it is an origin trial (from Chrome 149); Edge runs its own trial. Firefox and Safari have not announced support.
- **Local testing in Chrome:** enable `chrome://flags/#enable-webmcp-testing` ("WebMCP for testing") and relaunch. The [Model Context Tool Inspector](https://chromewebstore.google.com/detail/gbpdfapgefenggkahomfgkhfehlcenpd) extension lists the registered tools and calls them by hand.
- **On a hosted page:** an origin-trial token issued for the hosting origin is needed. Build with it and the token is put into the page:

  ```bash
  WEBMCP_ORIGIN_TRIAL_TOKEN=<token> vp run website#build
  ```

  Whether a host such as ChatGPT Sites serves the page from an origin that can use a token, and whether its agent calls page tools, has not been verified.

- **Without WebMCP** (no `document.modelContext`, nor the older `navigator.modelContext`) nothing is registered and the app works as usual. A registration that the browser rejects (e.g. a `Permissions-Policy` without `tools`) is only logged to the console.
- The page needs a secure context (`https://` or `localhost`); a file opened from disk (`file://`) may not get the API.

## Tools

Every tool returns `{ "ok": true, ... }` or `{ "ok": false, "error": "...", "kind"?: "input" }`. Errors are returned, not thrown, because a thrown error reaches the agent only as an opaque `UnknownError`. Numbers are SI (Hz, Ω, F, S/m, m; permittivities relative); ∞ and NaN are `null`. `tab` (optional everywhere) is a pressure tab's id, its 1-based position as `get_project_state` lists it, or its pressure in MPa when only one tab has it; default: the active tab.

### Read-only (`readOnlyHint`)

| Tool                  | Input                                                     | Returns                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_project_state`   | —                                                         | Processes and every tab: grid size and cell counts, voxel size, model options (applied end correction, electrode contacts), parameter specs (value, fit, bounds), data summary, last fit — the same summary as `eis-voxel inspect`                                                                                                                  |
| `get_active_tab`      | `tab`, `include_structure`                                | One tab's summary; with `include_structure`, the grid as `cells` (nx·ny characters row by row from the top / WE electrode: `0` bulk, `2` void, `1` legacy GB voxel) and `gbFaces` (`1` = boundary; the (nx−1)·ny faces right of each voxel row by row, then the nx·(ny−1) faces below), plus `crackFaces` in the same order when the tab has cracks |
| `get_impedance`       | `tab`, `include_measured` (true), `include_drt` (false)   | The model spectrum with the current parameters, computed by the app's own workers (measured frequencies, or 0.1 Hz–10 MHz), the measured spectrum, macroscopic values, optionally the model DRT                                                                                                                                                     |
| `get_fit_result`      | `tab`                                                     | The stored fit (values, start values, 1σ errors with `null` = not determined, identifiability, area-specific GB values, χ², metrics) or `null`                                                                                                                                                                                                      |
| `get_counterfactuals` | `tab`, `params` (overrides)                               | DC resistance with each subset of the degradation mechanisms removed and each mechanism's shares (remove only, keep only, Shapley, range over orders) plus the interaction; see [counterfactuals.md](counterfactuals.md). The project is not changed                                                                                                |
| `run_simulation`      | `tab`, `params` (overrides), `fmin`, `fmax`, `per_decade` | A what-if spectrum and macroscopic values; the project is not changed. At most 2 048 frequencies                                                                                                                                                                                                                                                    |

`get_project_state` and `get_active_tab` are also marked `untrustedContentHint`: labels and file names come from the project file.

### Changing the project

None of these deletes anything, and each goes through the same path as the user interface:

| Tool                         | Input                                                                                                                                                                           | What it does                                                                                                                                                                                                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set_parameters`             | `tab`, `params: { key: { value?, fit?, min?, max? } }`                                                                                                                          | Checked like the input fields; clears the tab's stored fit; editing a material constant switches the preset to "custom". Returns the previous and new settings                                                                                                                                                              |
| `set_crack_properties`       | `tab`, `width`, `eps`, `sigma`                                                                                                                                                  | Sets the tab's crack opening w [m], permittivity and conductivity [S/m] (see [cracks.md](cracks.md)); validated, clears the stored fit, returns the previous and new values                                                                                                                                                 |
| `set_electrode_interface`    | `tab`, `side` (`top` \| `bottom` \| `both`), `interphase: { thickness, sigma, eps } \| null`, `charge_transfer: { r, c } \| null`, `interphase_under_gap`                       | Interphase and charge transfer on the contact patches of an electrode (see [electrode-interface.md](electrode-interface.md)); omitted = unchanged, null = off. Enables the contact model (all in contact) when it is off; clears the stored fit; returns the previous and new settings                                      |
| `run_fit`                    | `tab`                                                                                                                                                                           | Fits the tab with its own free parameters, bounds, range and weighting on the worker pool (like the Fit button) and stores the result with its start values (the app can revert). Cancelling the call cancels the fit. `applied: false` if the model was edited meanwhile                                                   |
| `update_voxels`              | `tab`, `rect: { x0, y0, x1, y1, type }`, `cells: [{ x, y, type }]` (≤ nx·ny), `gb_faces: [{ x, y, side: "right" \| "down", boundary }]`, `crack_faces: [{ x, y, side, crack }]` | Opens the tab and applies the edit as one step of its model editor: Undo reverts it, "GB around voids" applies when on, the stored fit is cleared. `type` is `bulk` or `void`; x from the left, y from the top (WE), from 0. Cracks are independent of the boundaries. Everything is validated before the editor is touched |
| `undo_voxels`, `redo_voxels` | `tab`                                                                                                                                                                           | The editor's Undo / Redo (history kept while the tab stays open)                                                                                                                                                                                                                                                            |

Editor mutations cancelled while waiting for the editor do not commit. If the grid changes during that wait, the call returns an error and must be retried against the new model. Fit results are applied only while the original inputs still match; `applied` reports whether this call actually stored its result.

## Implementation

- `apps/website/src/webmcp/tools.ts` defines the tools with their dependencies injected (store, compute, editor), so the tests run them against fakes.
- `apps/website/src/webmcp/index.ts` handles feature detection and registration with an `AbortSignal`, which unregisters the tools.
- Edits reach the model editor through `apps/website/src/editor/bus.ts`. The editor registers a handle for its tab, and a tool opens the tab and waits for it.
- Summaries, tab lookup and the fit-result update come from `@eis/project`, the same code the CLI uses.
