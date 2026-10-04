import { useEffect, useRef, useState } from "react";
import { THEMES, themeVars } from "../design/themes";
import { useTheme } from "../ui/hooks";
import styles from "./ThemeMenu.module.css";

const AUTO = {
  id: "system",
  name: "Auto",
  credit: "Paper by day, Ink by night (follows your system)",
};

/** Theme picker: each entry previews its own colors and fonts. */
export function ThemeMenu() {
  const [theme, setTheme] = useTheme();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const current = theme === "system" ? AUTO : (THEMES.find((t) => t.id === theme) ?? AUTO);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    addEventListener("mousedown", close);
    addEventListener("keydown", close);
    root.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    return () => {
      removeEventListener("mousedown", close);
      removeEventListener("keydown", close);
    };
  }, [open]);

  const choose = (id: string) => {
    setTheme(id);
    setOpen(false);
  };

  return (
    <div className={styles.wrap} ref={root}>
      <button
        type="button"
        className={styles.button}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title="Theme"
      >
        Theme · {current.name}
      </button>
      {open ? (
        <div className={styles.menu} role="menu" aria-label="Themes">
          {[AUTO, ...THEMES].map((t) => {
            const def = THEMES.find((x) => x.id === t.id);
            const v = def ? themeVars(def) : undefined;
            return (
              <button
                key={t.id}
                type="button"
                role="menuitemradio"
                aria-checked={theme === t.id}
                className={styles.item}
                onClick={() => choose(t.id)}
                style={
                  v
                    ? {
                        background: v["--paper"],
                        color: v["--ink"],
                        borderColor: theme === t.id ? v["--mark"] : "transparent",
                      }
                    : undefined
                }
              >
                <span className={styles.swatches} aria-hidden>
                  {v ? (
                    ["--mark", "--syn-kw", "--syn-str", "--syn-type", "--diff-add-ink"].map((k) => (
                      <span key={k} style={{ background: v[k] }} />
                    ))
                  ) : (
                    <span className={styles.auto} />
                  )}
                </span>
                <span
                  className={styles.name}
                  style={v ? { fontFamily: v["--font-serif"] } : undefined}
                >
                  {t.name}
                </span>
                <span
                  className={styles.sample}
                  style={v ? { fontFamily: v["--font-mono"], color: v["--syn-kw"] } : undefined}
                >
                  {v ? "fn()" : ""}
                </span>
                <span
                  className={styles.credit}
                  style={v ? { fontFamily: v["--font-sans"], color: v["--ink-2"] } : undefined}
                >
                  {t.credit}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
