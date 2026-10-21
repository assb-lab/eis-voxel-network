# README screenshots

These are unmodified browser captures of the built-in synthetic LLZO-like demo,
not experimental data or completed fits. The demo spectra include 0.5% noise;
the model parameters remain at their initial preset values. All seven pressure
tabs have finished their simulation before the summary is captured.

- Source: `369dcc2` (main, 2026-10-21).
- Build: `vp install`, then `vp run --no-cache build` in a dedicated worktree.
- Serve that worktree's `apps/website/dist` on a separate localhost port to avoid
  changing another developer's build or browser project.
- Browser: Chrome; Japanese UI; light theme; 100% zoom.
- `demo-workspace.jpg`: 1600 × 1280 viewport, first loading tab (25 MPa), standard
  figure size, Nyquist arc view, whole-cell DRT. Captured JPEG: 1585 × 1268 pixels.
- `demo-summary.jpg`: 1600 × 908 viewport, summary with both processes enabled,
  large figure size, page scrolled to the top. It includes the parameter table
  and the first row of pressure plots. Captured JPEG: 1585 × 899 pixels.

To refresh, open the fresh build on a dedicated origin, skip the tour and load
**Demo**. Reproduce the settings above and wait for spectra and summary values
to finish computing. Replace both JPEGs, check the README's relative links and
captions, and keep the captures free of personal or experimental project data.
