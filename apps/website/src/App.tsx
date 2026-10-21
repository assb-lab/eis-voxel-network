import logoUrl from "./assets/logo.svg";
import { setLang, useLang, useT, type Lang } from "./i18n/index.ts";
import { setThemePref, useThemePref, type ThemePref } from "./lib/theme.ts";

const THEMES: ThemePref[] = ["auto", "light", "dark"];
const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "EN" },
  { id: "ja", label: "日本語" },
];

export function App() {
  const t = useT();
  const theme = useThemePref();
  const lang = useLang();

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img src={logoUrl} alt="" />
          <div>
            <h1>{t("app.title")}</h1>
            <p>{t("app.subtitle")}</p>
          </div>
        </div>
        <div className="spacer" />
        <div className="toolbar">
          <div className="segmented" role="group" aria-label={t("theme.label")}>
            {THEMES.map((th) => (
              <button
                key={th}
                type="button"
                aria-pressed={theme === th}
                onClick={() => setThemePref(th)}
              >
                {t(`theme.${th}`)}
              </button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label={t("lang.label")}>
            {LANGS.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={lang === l.id}
                onClick={() => setLang(l.id)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
      </header>
      <main />
    </div>
  );
}
