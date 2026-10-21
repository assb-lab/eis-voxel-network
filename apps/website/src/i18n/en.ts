export const en = {
  "app.title": "EIS Voxel Network",
  "app.subtitle": "2D voxel-network impedance simulation & pressure-dependent fitting",
  "theme.label": "Theme",
  "theme.auto": "Auto",
  "theme.light": "Light",
  "theme.dark": "Dark",
  "lang.label": "Language",
  "plot.nyquist": "Nyquist plot",
  "plot.bode": "Bode plot",
  "plot.drt": "Distribution of relaxation times (DRT)",
  "plot.capacitance": "Capacitance",
  "plot.permittivity": "Permittivity",
  "plot.measured": "Measured",
  "plot.model": "Model",
  "plot.empty": "No data",
  "export.svgHint": "Export as vector SVG (3.25 in, ACS single column)",
  "export.pngHint": "Export as PNG at 600 dpi",
} as const;

export type MessageKey = keyof typeof en;
