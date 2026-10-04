import {
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { THEMES, themeVars } from "../design/themes";
import { offeredThemes, useTheme } from "../ui/hooks";
import styles from "./ThemeMenu.module.css";

const AUTO = {
  id: "system",
  name: "Auto",
  credit: "Paper by day, Ink by night (follows your system)",
};

/** Two columns from this width (keep in sync with ThemeMenu.module.css). */
const TWO_COLUMNS = "(min-width: 900px)";

/**
 * Theme picker (a menu of radio items): each entry shows its own colors, and
 * its own fonts while it is hovered or focused — so opening the menu loads no
 * font. Arrow keys, Home/End and typing a name move; Enter or Space chooses;
 * Escape, Tab or a click elsewhere closes. The menu's keys stay in the menu.
 */
export function ThemeMenu() {
  const [theme, setTheme] = useTheme();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const typed = useRef({ text: "", at: 0 });
  const entries = useMemo(() => {
    const offer = offeredThemes();
    return [AUTO, ...THEMES].filter((t) => !offer || offer.includes(t.id));
  }, []);
  const current = entries.find((t) => t.id === theme) ?? AUTO;
  const [focused, setFocused] = useState(0);

  // opening focuses the chosen theme
  useEffect(() => {
    const el = root.current;
    if (!open || !el) return;
    const i = Math.max(
      0,
      entries.findIndex((t) => t.id === theme),
    );
    setFocused(i);
    items(el)[i]?.focus();
    const onDown = (e: MouseEvent) => {
      if (!el.contains(e.target as Node)) setOpen(false);
    };
    // focus left the button and the menu (Tab, a click elsewhere)
    const onFocusOut = (e: FocusEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) setOpen(false);
    };
    addEventListener("mousedown", onDown);
    el.addEventListener("focusout", onFocusOut);
    return () => {
      removeEventListener("mousedown", onDown);
      el.removeEventListener("focusout", onFocusOut);
    };
  }, [open, entries, theme]);

  const choose = (id: string) => {
    setTheme(id);
    setOpen(false);
    button.current?.focus();
  };

  const move = (i: number) => {
    const list = items(root.current);
    const k = (i + list.length) % list.length;
    setFocused(k);
    list[k]?.focus();
  };

  /** Keys in the menu are the menu's: the story's own keys (← → [ ] d Esc) must not act behind it. */
  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const i = focused;
    // two columns read down: → and ← jump a column
    const rows =
      entries.length > 8 && matchMedia(TWO_COLUMNS).matches ? Math.ceil(entries.length / 2) : 0;
    const take = () => e.preventDefault();
    switch (e.key) {
      case "ArrowDown":
        take();
        return move(i + 1);
      case "ArrowUp":
        take();
        return move(i - 1);
      case "ArrowRight":
        take();
        return rows ? move(Math.min(entries.length - 1, i + rows)) : undefined;
      case "ArrowLeft":
        take();
        return rows ? move(Math.max(0, i - rows)) : undefined;
      case "Home":
        take();
        return move(0);
      case "End":
        take();
        return move(entries.length - 1);
      case "Escape":
        take();
        setOpen(false);
        button.current?.focus();
        return;
      case "Tab":
        setOpen(false);
        return;
    }
    // type-ahead: the next theme whose name starts with what was typed
    if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      take();
      const now = performance.now();
      const t = typed.current;
      t.text = now - t.at > 700 ? e.key.toLowerCase() : t.text + e.key.toLowerCase();
      t.at = now;
      const order = [...entries.keys()].map(
        (k) => (i + (t.text.length > 1 ? 0 : 1) + k) % entries.length,
      );
      const hit = order.find((k) => entries[k]!.name.toLowerCase().startsWith(t.text));
      if (hit !== undefined) move(hit);
    }
  };

  // one theme on offer (an offline page whose fonts only one theme shares): nothing to choose
  if (entries.length === 1)
    return (
      <div className={styles.wrap}>
        <span className={`${styles.button} ${styles.fixed}`}>Theme · {current.name}</span>
      </div>
    );

  return (
    <div className={styles.wrap} ref={root}>
      <button
        ref={button}
        type="button"
        className={styles.button}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }
        }}
      >
        Theme · {current.name}
      </button>
      {open ? (
        <div
          className={styles.menu}
          role="menu"
          id={menuId}
          aria-label="Themes"
          data-columns={entries.length > 8 ? 2 : 1}
          style={{ "--rows": Math.ceil(entries.length / 2) } as CSSProperties}
          onKeyDown={onMenuKey}
        >
          {entries.map((t, i) => {
            const def = THEMES.find((x) => x.id === t.id);
            const v = def ? themeVars(def) : undefined;
            const checked = theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                // named by the theme; its source is the description
                aria-labelledby={`${menuId}-${t.id}`}
                aria-describedby={`${menuId}-${t.id}-credit`}
                tabIndex={i === focused ? 0 : -1}
                className={styles.item}
                onClick={() => choose(t.id)}
                onFocus={() => setFocused(i)}
                style={
                  v
                    ? ({
                        background: v["--paper"],
                        color: v["--ink"],
                        // its own fonts, used only while hovered or focused (ThemeMenu.module.css)
                        "--pv-serif": v["--font-serif"],
                        "--pv-sans": v["--font-sans"],
                        "--pv-mono": v["--font-mono"],
                        "--pv-kw": v["--syn-kw"],
                        "--pv-ink-2": v["--ink-2"],
                      } as CSSProperties)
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
                <span className={styles.name}>
                  <span className={styles.check} aria-hidden>
                    {checked ? "✓" : ""}
                  </span>
                  <span id={`${menuId}-${t.id}`}>{t.name}</span>
                </span>
                <span className={styles.sample} aria-hidden>
                  {v ? "fn()" : ""}
                </span>
                <span className={styles.credit} id={`${menuId}-${t.id}-credit`}>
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

const items = (root: HTMLElement | null) => [
  ...(root?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []),
];
