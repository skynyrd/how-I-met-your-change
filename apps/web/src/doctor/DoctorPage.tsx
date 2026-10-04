import type { DoctorReport } from "@himyc/schema";
import { useCallback, useEffect, useState } from "react";
import type { ApiDataSource } from "../data/source";
import { callModel } from "../new/modelNames";
import { TopBar } from "../shell/TopBar";
import { usePageTitle } from "../ui/hooks";
import styles from "./DoctorPage.module.css";

const secs = (ms?: number) =>
  ms === undefined ? "—" : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;

/** Recent calls shown before "Show all". */
const FIRST_CALLS = 12;

/** "present_C2" (the log file's stage) → "Writing a step", with the step's ID as its title. */
const STAGE_NAMES: Record<string, string> = {
  triage: "Sorting the changes",
  classify: "Sorting the changes",
  investigate: "Looking around the repository",
  structure: "Finding the concepts",
  narrative: "Problem and solution",
  present: "Writing a step",
  synthesis: "Putting it together",
  question: "Answering a question",
};
function stageName(stage: string): { name: string; title?: string } {
  const [head = stage, rest] = stage.split(/_(.+)/);
  const name = STAGE_NAMES[head];
  if (!name) return { name: stage };
  return head === "present" && rest ? { name, title: `Concept ${rest}` } : { name };
}

/** When a call started, relative to now: "just now", "12 min ago", "3 h ago", "Oct 2". */
function ago(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  const min = Math.round(Math.max(0, now - t) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.round(min / 60)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
const fullTime = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? undefined : new Date(t).toLocaleString();
};

/** A call ended because its run was stopped ("Stop", "Cancel"): nothing went wrong. */
const stoppedByYou = (c: DoctorReport["recentCalls"][number]) =>
  c.outcome === "error" && /^(error: )?cancell?ed\b/i.test(c.detail ?? "");

/** `himyc doctor` in the browser: local checks only, none uses model quota. */
export function DoctorPage({ api }: { api: ApiDataSource }) {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [allCalls, setAllCalls] = useState(false);
  const check = useCallback(() => {
    setChecking(true);
    setError(null);
    api
      .doctor()
      .then(setReport)
      .catch((e: Error) => setError(e.message))
      .finally(() => setChecking(false));
  }, [api]);
  useEffect(() => {
    if (api.connected) check();
  }, [api, check]);
  usePageTitle("Doctor");
  const now = Date.now();

  const calls = report
    ? allCalls
      ? report.recentCalls
      : report.recentCalls.slice(0, FIRST_CALLS)
    : [];

  return (
    <>
      <TopBar />
      <main className="page-frame" data-width="narrow">
        <p className="page-kicker">Doctor</p>
        <h1 className="page-title">Is everything connected?</h1>
        <p className={styles.lede}>
          These checks run <code>claude --version</code> and <code>claude auth status</code> on your
          machine. They never call a model, so they don't use your plan's quota.
        </p>
        {!api.connected ? (
          <p className={styles.error}>Open this page through the link himyc prints.</p>
        ) : null}
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        {report ? (
          <>
            <ul className={styles.checks} aria-label="Checks">
              {report.checks.map((c) => {
                // Claude Code answered but didn't confirm a login: neither ✓ nor ✗
                const unknown = c.id === "claude" && report.claude.authenticated === "unknown";
                const state = unknown ? "unknown" : c.ok ? "ok" : "failed";
                return (
                  <li key={c.id} data-state={state}>
                    <span className={styles.mark} aria-hidden>
                      {unknown ? "?" : c.ok ? "✓" : "✗"}
                    </span>
                    <span className={styles.label}>
                      {c.label}
                      <span className="visually-hidden">
                        {unknown ? ": not confirmed" : c.ok ? ": fine" : ": needs attention"}
                      </span>
                    </span>
                    <span className={styles.detail}>
                      {c.detail}
                      {c.fix ? <span className={styles.fix}>{c.fix}</span> : null}
                      {unknown ? (
                        <span className={styles.fix}>
                          If stories fail to start, run <code>claude auth login</code>.
                        </span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
            {report.claude.billingNote ? (
              <p className={styles.note}>{report.claude.billingNote}</p>
            ) : null}
            <p className={styles.note}>
              Data directory <code>{report.dataDir}</code>
            </p>

            <section className={styles.section} aria-labelledby="calls">
              <h2 id="calls" className={styles.sectionTitle}>
                Recent Claude Code calls
              </h2>
              {report.recentCalls.length ? (
                <div className={styles.tableWrap}>
                  <table className={styles.calls}>
                    <thead>
                      <tr>
                        <th scope="col">Step</th>
                        <th scope="col">When</th>
                        <th scope="col">Model</th>
                        <th scope="col">Started after</th>
                        <th scope="col">Took</th>
                        <th scope="col">Outcome</th>
                      </tr>
                    </thead>
                    <tbody>
                      {calls.map((c) => (
                        <tr key={c.file} data-outcome={stoppedByYou(c) ? "stopped" : c.outcome}>
                          <td title={stageName(c.stage).title}>{stageName(c.stage).name}</td>
                          {/* "12 min ago" stays on one line */}
                          <td title={fullTime(c.startedAt)}>
                            {ago(c.startedAt, now).replace(/ /g, "\u00a0")}
                          </td>
                          {/* "Sonnet 5.5" never splits across lines in a narrow table */}
                          <td>{callModel(c).replace(/^(\S+) (\d)/, "$1 $2")}</td>
                          <td>
                            {c.startedAfterMs !== undefined ? secs(c.startedAfterMs) : "never"}
                          </td>
                          <td>{secs(c.durationMs)}</td>
                          <td>
                            {stoppedByYou(c) ? (
                              "stopped"
                            ) : (
                              <>
                                {c.outcome === "unfinished" ? "running or stopped" : c.outcome}
                                {c.detail ? <span className={styles.fix}>{c.detail}</span> : null}
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className={styles.note}>No calls yet.</p>
              )}
              {report.recentCalls.length > FIRST_CALLS ? (
                <p className={styles.more}>
                  <button
                    type="button"
                    className={styles.again}
                    aria-expanded={allCalls}
                    onClick={() => setAllCalls((a) => !a)}
                  >
                    {allCalls
                      ? `Show the latest ${FIRST_CALLS}`
                      : `Show all (${report.recentCalls.length})`}
                  </button>
                </p>
              ) : null}
              <p className={styles.note}>
                One log per call in <code>{report.logDir}</code> — timings, event types and errors;
                never your code or Claude's answers.
              </p>
            </section>
          </>
        ) : null}
        {api.connected ? (
          <p className={styles.actions}>
            <button type="button" className={styles.again} onClick={check} disabled={checking}>
              {checking ? "Checking…" : "Check again"}
            </button>
          </p>
        ) : null}
      </main>
    </>
  );
}
