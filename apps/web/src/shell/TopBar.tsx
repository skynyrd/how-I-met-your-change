import { Link, NavLink } from "react-router";
import { type Theme, useTheme } from "../ui/hooks";
import styles from "./TopBar.module.css";

const NEXT: Record<Theme, Theme> = { system: "light", light: "dark", dark: "system" };
const LABEL: Record<Theme, string> = { system: "Auto", light: "Day", dark: "Night" };

export function TopBar({ source, basePath }: { source?: string; basePath?: string }) {
  const [theme, setTheme] = useTheme();
  return (
    <header className={styles.bar}>
      <Link to="/" className={styles.mark} aria-label="How I Met Your Change — home">
        <span className={styles.slash} aria-hidden />
        How I Met Your Change
      </Link>
      {source ? <span className={styles.source}>{source}</span> : <span />}
      <nav className={styles.right} aria-label="View">
        {basePath ? (
          <span className={styles.modes}>
            <NavLink
              end
              to={basePath}
              className={({ isActive }) => (isActive ? styles.active : undefined)}
            >
              Story
            </NavLink>
            <NavLink
              to={`${basePath}/diff`}
              className={({ isActive }) => (isActive ? styles.active : undefined)}
            >
              Diff
            </NavLink>
          </span>
        ) : null}
        <button
          type="button"
          className={styles.theme}
          onClick={() => setTheme(NEXT[theme])}
          title="Theme: auto → day → night"
        >
          {LABEL[theme]}
        </button>
      </nav>
    </header>
  );
}
