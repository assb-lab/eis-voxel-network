# EIS Voxel Network

2D voxel-network impedance (EIS) simulation and pressure-dependent fitting for solid electrolytes with grain boundaries and voids. Ships as a single self-contained `index.html`.

## Development

```bash
vp install
vp run dev        # dev server
vp check          # format, lint, type check
vp run -r test    # tests
vp run build      # single-file build → apps/website/dist/index.html
```

## Layout

- `apps/website` — React UI (single-file build via `vite-plugin-singlefile`)
- `packages/core` — solver, fitting, DRT and parsers (UI independent)
