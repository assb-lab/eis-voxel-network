import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import logoUrl from "./assets/logo.svg";
import { applyTheme, loadThemePref } from "./lib/theme.ts";
import "./style.css";

applyTheme(loadThemePref());

const icon = document.createElement("link");
icon.rel = "icon";
icon.href = logoUrl;
document.head.appendChild(icon);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
