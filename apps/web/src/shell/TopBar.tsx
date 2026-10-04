import { useEffect, useState } from "react";
import { Link, NavLink } from "react-router";
import { api } from "../data/source";
import { ThemeMenu } from "./ThemeMenu";
import styles from "./TopBar.module.css";

export function TopBar({ source, basePath }: { source?: string; basePath?: string }) {
  return (
    <header className={styles.bar}>
      <Link to="/" className={styles.mark} aria-label="How I Met Your Change — home">
        <span className={styles.slash} aria-hidden />
        <span className={styles.brand}>How I Met Your Change</span>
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
        <ThemeMenu />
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
      <span className={styles.statusLabel}>Claude Code</span>
      <span className="visually-hidden">
        {status ? (status.ok ? " connected" : " not connected") : " checking"}
      </span>
    </Link>
  );
}
