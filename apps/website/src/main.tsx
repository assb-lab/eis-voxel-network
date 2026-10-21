import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import logoUrl from "./assets/logo.svg";
import { applyFigSize } from "./lib/figsize.ts";
import { applyTheme, loadThemePref } from "./lib/theme.ts";
import "./style.css";
import { registerWebMcp } from "./webmcp/index.ts";

applyTheme(loadThemePref());
applyFigSize();

const icon = document.createElement("link");
icon.rel = "icon";
icon.href = logoUrl;
document.head.appendChild(icon);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// AI agents can use the app through WebMCP where the browser supports it.
const unregister = registerWebMcp();
import.meta.hot?.dispose(unregister);
