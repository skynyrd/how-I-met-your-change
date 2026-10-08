import { IconSettings } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { Link, NavLink } from "react-router";
// inlined: the offline page is one file and allows no other request
import logo from "../assets/logo.png?inline";
import { api, type ClaudeStatus as ClaudeStatusInfo } from "../data/source";
import { ThemeMenu } from "./ThemeMenu";
import styles from "./TopBar.module.css";

export function TopBar({ source, basePath }: { source?: string; basePath?: string }) {
  const link = ({ isActive }: { isActive: boolean }) =>
    isActive ? `${styles.navLink} ${styles.active}` : styles.navLink;
  return (
    <header className={styles.bar}>
      <div className={styles.left}>
        <Link to="/" className={styles.mark} aria-label="How I Met Your Change — home">
          <img className={styles.logo} src={logo} alt="" width={38} height={38} />
          <span className={styles.brand}>How I Met Your Change</span>
        </Link>
        {api.connected ? (
          <nav className={styles.main} aria-label="Main">
            <NavLink end to="/" className={link}>
              Stories
            </NavLink>
            <NavLink to="/new" className={link}>
              New story
            </NavLink>
          </nav>
        ) : null}
      </div>
      {source ? (
        <span className={styles.source} title={source}>
          {source}
        </span>
      ) : (
        <span />
      )}
      <nav className={styles.right} aria-label="View">
        {basePath ? (
          <span className={styles.modes}>
            <NavLink end to={basePath} className={link}>
              Story
            </NavLink>
            <NavLink to={`${basePath}/diff`} className={link}>
              Diff
            </NavLink>
          </span>
        ) : null}
        <ClaudeStatus />
        {api.connected ? (
          <NavLink to="/settings" className={link} aria-label="Settings">
            <IconSettings size={16} aria-hidden />
            <span className={styles.settingsLabel}>Settings</span>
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
