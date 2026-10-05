import { useEffect, useState } from "react";
import { Link, NavLink } from "react-router";
import { api, type ClaudeStatus as ClaudeStatusInfo } from "../data/source";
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
        {api.connected ? (
          <NavLink
            to="/settings"
            className={({ isActive }) => `${styles.settings}${isActive ? ` ${styles.active}` : ""}`}
          >
            Settings
          </NavLink>
        ) : null}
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
  const [status, setStatus] = useState<ClaudeStatusInfo | null>(null);
  useEffect(() => {
    if (!api.connected) return;
    let alive = true;
    const check = () =>
      api
        .claudeStatus()
        .then((s) => alive && setStatus(s))
        .catch(
          (e: Error) => alive && setStatus({ state: "failed", detail: e.message || "No answer" }),
        );
    check();
    addEventListener("focus", check);
    return () => {
      alive = false;
      removeEventListener("focus", check);
    };
  }, []);
  if (!api.connected) return null;
  // the engine doesn't answer this page: that says nothing about Claude Code
  if (status?.state === "expired")
    return (
      <Link to="/" className={styles.status} data-state="expired" title={status.detail}>
        <span className={styles.statusLabel}>Reader link expired</span>
      </Link>
    );
  const state = status?.state;
  return (
    <Link
      to="/doctor"
      className={styles.status}
      data-state={state}
      title={status ? status.detail : "Checking Claude Code…"}
    >
      <span className={styles.dot} aria-hidden />
      <span className={styles.statusLabel}>
        Claude Code{state === "unknown" ? " (login not confirmed)" : ""}
      </span>
      <span className="visually-hidden">
        {state === "ok"
          ? " connected"
          : state === "failed"
            ? " not connected"
            : state === "unknown"
              ? ""
              : " checking"}
      </span>
    </Link>
  );
}
