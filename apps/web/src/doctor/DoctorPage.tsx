import type { DoctorReport } from "@himyc/schema";
import { useCallback, useEffect, useState } from "react";
import type { ApiDataSource } from "../data/source";
import { callModel } from "../new/modelNames";
import { TopBar } from "../shell/TopBar";
import styles from "./DoctorPage.module.css";

const secs = (ms?: number) =>
  ms === undefined ? "—" : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;

/** "present_C2" (the log file's stage) → "Writing step C2". */
const STAGE_NAMES: Record<string, string> = {
  triage: "Sorting the changes",
  classify: "Sorting the changes",
  investigate: "Looking around the repository",
  structure: "Finding the concepts",
  narrative: "Problem and solution",
  present: "Writing step",
  synthesis: "Putting it together",
  question: "Answering a question",
};
function stageName(stage: string): string {
  const [head = stage, rest] = stage.split(/_(.+)/);
  const name = STAGE_NAMES[head];
  if (!name) return stage;
  return head === "present" && rest ? `${name} ${rest}` : name;
}

/** `himyc doctor` in the browser: local checks only, none uses model quota. */
export function DoctorPage({ api }: { api: ApiDataSource }) {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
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

  return (
    <>
      <TopBar />
      <main className={styles.page}>
        <p className={styles.kicker}>Doctor</p>
        <h1 className={styles.title}>Is everything connected?</h1>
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
              {report.checks.map((c) => (
                <li key={c.id} data-ok={c.ok}>
                  <span className={styles.mark} aria-hidden>
                    {c.ok ? "✓" : "✗"}
                  </span>
                  <span className={styles.label}>{c.label}</span>
                  <span className={styles.detail}>
                    {c.detail}
                    {c.fix ? <span className={styles.fix}>{c.fix}</span> : null}
                  </span>
                </li>
              ))}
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
                <table className={styles.calls}>
                  <thead>
                    <tr>
                      <th scope="col">Step</th>
                      <th scope="col">Model</th>
                      <th scope="col">Started after</th>
                      <th scope="col">Took</th>
                      <th scope="col">Outcome</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.recentCalls.map((c) => (
                      <tr key={c.file} data-outcome={c.outcome}>
                        <td>{stageName(c.stage)}</td>
                        {/* "Sonnet 5.5" never splits across lines in a narrow table */}
                        <td>{callModel(c).replace(/^(\S+) (\d)/, "$1\u00a0$2")}</td>
                        <td>{c.startedAfterMs !== undefined ? secs(c.startedAfterMs) : "never"}</td>
                        <td>{secs(c.durationMs)}</td>
                        <td>
                          {c.outcome === "unfinished" ? "running or stopped" : c.outcome}
                          {c.detail ? <span className={styles.fix}>{c.detail}</span> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className={styles.note}>No calls yet.</p>
              )}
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
