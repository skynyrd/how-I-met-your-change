import { describeCall, type ModelCall, modelLabel } from "@himyc/schema";
import type { JobDetail } from "../data/source";
import styles from "./ModelsPanel.module.css";

/** A call as last reported, and when this page heard of it (to keep its clock moving). */
export type SeenCall = ModelCall & { seenAt: number };

type Plan = NonNullable<JobDetail["models"]>;

const DOING: Record<NonNullable<ModelCall["activity"]>, string> = {
  queued: "waiting for a free slot",
  launching: "starting Claude Code",
  started: "started",
  thinking: "thinking",
  writing: "writing",
  "using-tool": "reading the repository",
  silent: "quiet",
};

const secs = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
};

/** "Haiku 4.5": the answering model, else the alias named as the plan names it. */
function label(c: ModelCall, plan: Plan | undefined): string {
  const l = modelLabel(c.servedModel ?? c.model);
  return plan?.find((p) => p.label === l || p.label.startsWith(`${l} `))?.label ?? l;
}

const effortText = (effort: string | undefined) =>
  effort ? `${effort} effort` : "Claude Code's default effort";

/**
 * Which models this run uses: the ones chosen for it, the calls answering
 * right now (model, effort, what it is doing, for how long), and every call
 * that has finished.
 */
export function ModelsPanel({
  plan,
  calls,
  now,
  over,
}: {
  plan: Plan | undefined;
  calls: SeenCall[];
  now: number;
  /** The run has ended: nothing is answering any more. */
  over: boolean;
}) {
  const running = over ? [] : calls.filter((c) => c.state === "running");
  const ended = calls.filter((c) => over || c.state !== "running");
  const main = plan?.find((p) => p.role === "analysis and writing");
  const capped = main?.effort === "xhigh" || main?.effort === "max";
  return (
    <aside className={styles.panel} aria-labelledby="models-title">
      <h2 id="models-title" className={styles.title}>
        Models
      </h2>

      {plan?.length ? (
        <section className={styles.section} aria-labelledby="models-plan">
          <h3 id="models-plan" className={styles.label}>
            Chosen for this story
          </h3>
          <dl className={styles.plan}>
            {plan.map((p) => (
              <div key={p.role}>
                <dt>{p.role === "sorting" ? "Sorting the changes" : "Analysis and writing"}</dt>
                <dd>
                  <strong>{p.label}</strong> · {effortText(p.effort)}
                </dd>
              </div>
            ))}
          </dl>
          {capped ? (
            <p className={styles.note}>
              Narrow calls think less: the synthesis and notes for skipped blocks at high effort at
              most, shortening long texts at low.
            </p>
          ) : null}
        </section>
      ) : null}

      {over ? null : (
        <section className={styles.section} aria-labelledby="models-now">
          <h3 id="models-now" className={styles.label}>
            Working now
          </h3>
          {running.length ? (
            <ul className={styles.calls} aria-live="polite">
              {running.map((c) => (
                <li key={c.call} data-state="running" data-activity={c.activity}>
                  <span className={styles.model}>
                    {label(c, plan)}
                    <span className={styles.effort}> · {effortText(c.effort)}</span>
                  </span>
                  <span className={styles.what}>{describeCall(c.call)}</span>
                  <span className={styles.meta}>
                    {c.activity ? DOING[c.activity] : "working"} ·{" "}
                    {secs(c.elapsedMs + (now - c.seenAt))}
                    {c.retries
                      ? ` · the API is busy, retried ${c.retries} time${c.retries === 1 ? "" : "s"}`
                      : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.idle}>No model is answering right now.</p>
          )}
        </section>
      )}

      {ended.length ? (
        <section className={styles.section} aria-labelledby="models-done">
          <h3 id="models-done" className={styles.label}>
            Calls so far · {ended.length}
          </h3>
          <ol className={styles.calls}>
            {ended.map((c) => (
              <li key={c.call} data-state={c.state}>
                <span className={styles.what}>{describeCall(c.call)}</span>
                <span className={styles.meta}>
                  {label(c, plan)}
                  {c.effort ? ` · ${c.effort}` : ""} ·{" "}
                  {c.state === "cached"
                    ? "from the stage cache"
                    : c.state === "failed"
                      ? `failed after ${secs(c.elapsedMs)}`
                      : c.state === "stopped" || c.state === "running"
                        ? `stopped after ${secs(c.elapsedMs + (c.state === "running" ? now - c.seenAt : 0))}`
                        : secs(c.elapsedMs)}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </aside>
  );
}
