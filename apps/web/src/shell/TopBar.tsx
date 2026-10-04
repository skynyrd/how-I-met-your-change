import { useEffect, useState } from "react";
import { Link, NavLink } from "react-router";
import { api } from "../data/source";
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
        <ClaudeStatus />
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

/**
 * Is the user's Claude Code reachable? Uses `claude --version` and
 * `claude auth status` through the engine — no model call, no quota.
 */
function ClaudeStatus() {
  const [status, setStatus] = useState<{ ok: boolean; detail: string } | null>(null);
  useEffect(() => {
    if (!api.connected) return;
    let alive = true;
    const check = () =>
      api
        .providerStatus()
        .then((s) => alive && setStatus(s))
        .catch(
          () => alive && setStatus({ ok: false, detail: "The local engine is not reachable" }),
        );
    check();
    addEventListener("focus", check);
    return () => {
      alive = false;
      removeEventListener("focus", check);
    };
  }, []);
  if (!api.connected) return null;
  return (
    <Link
      to="/doctor"
      className={styles.status}
      data-ok={status ? status.ok : undefined}
      title={status ? status.detail : "Checking Claude Code…"}
    >
      <span className={styles.dot} aria-hidden />
      <span>Claude Code</span>
      <span className="visually-hidden">
        {status ? (status.ok ? " connected" : " not connected") : " checking"}
      </span>
    </Link>
  );
}
