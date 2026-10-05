import { describeCall, type ModelCall, modelLabel } from "@himyc/schema";
import { Card, Loader, Text, Title } from "@mantine/core";
import { IconBolt, IconCheck, IconMinus, IconX } from "@tabler/icons-react";
import type { ReactNode } from "react";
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
      <Title order={2} id="models-title" className={styles.title}>
        Models
      </Title>

      {plan?.length ? (
        <Card component="section" padding="md" aria-labelledby="models-plan">
          <Title order={3} id="models-plan" className={styles.label}>
            Chosen for this story
          </Title>
          <dl className={styles.plan}>
            {plan.map((p) => (
              <div key={p.role}>
                <dt>{p.role === "sorting" ? "Sorting the changes" : "Analysis and writing"}</dt>
                <dd>
                  <strong>{p.label}</strong>
                  <span className={styles.effort}> · {effortText(p.effort)}</span>
                </dd>
              </div>
            ))}
          </dl>
          {capped ? (
            <Text size="xs" c="dimmed" mt="sm" lh={1.5}>
              Narrow calls think less: the synthesis and notes for skipped blocks at high effort at
              most, shortening long texts at low.
            </Text>
          ) : null}
        </Card>
      ) : null}

      {over ? null : (
        <Card component="section" padding="md" aria-labelledby="models-now">
          <Title order={3} id="models-now" className={styles.label}>
            Working now
          </Title>
          {running.length ? (
            <ul className={styles.calls} aria-live="polite">
              {running.map((c) => (
                <li key={c.call} data-state="running" data-activity={c.activity}>
                  <span className={styles.icon} aria-hidden>
                    <Loader
                      size={12}
                      color={
                        c.activity === "silent"
                          ? "var(--mantine-color-yellow-filled)"
                          : "var(--mantine-primary-color-filled)"
                      }
                    />
                  </span>
                  <span className={styles.call}>
                    <span className={styles.what}>{describeCall(c.call)}</span>
                    <span className={styles.meta}>
                      {label(c, plan)} · {effortText(c.effort)}
                    </span>
                    <span className={styles.meta} data-doing>
                      {c.activity ? DOING[c.activity] : "working"} ·{" "}
                      {secs(c.elapsedMs + (now - c.seenAt))}
                      {c.retries
                        ? ` · the API is busy, retried ${c.retries} time${c.retries === 1 ? "" : "s"}`
                        : ""}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Text size="sm" c="dimmed">
              No model is answering right now.
            </Text>
          )}
        </Card>
      )}

      {ended.length ? (
        <Card component="section" padding="md" aria-labelledby="models-done">
          <Title order={3} id="models-done" className={styles.label}>
            Calls so far · {ended.length}
          </Title>
          <ol className={`${styles.calls} ${styles.ended}`}>
            {ended.map((c) => (
              <li key={c.call} data-state={c.state}>
                <span className={styles.icon} aria-hidden>
                  {ICON[c.state]}
                </span>
                <span className={styles.call}>
                  <span className={styles.what}>{describeCall(c.call)}</span>
                  <span className={styles.meta}>
                    {label(c, plan)}
                    {c.effort ? ` · ${c.effort}` : ""}
                    {c.state === "cached"
                      ? " · from the stage cache"
                      : c.state === "failed"
                        ? ` · failed after ${secs(c.elapsedMs)}`
                        : c.state === "stopped" || c.state === "running"
                          ? ` · stopped after ${secs(c.elapsedMs + (c.state === "running" ? now - c.seenAt : 0))}`
                          : ""}
                  </span>
                </span>
                <span className={styles.time}>{c.state === "done" ? secs(c.elapsedMs) : ""}</span>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
    </aside>
  );
}

const ICON: Record<ModelCall["state"], ReactNode> = {
  done: <IconCheck size={14} stroke={2.2} />,
  failed: <IconX size={14} stroke={2.2} />,
  stopped: <IconMinus size={14} stroke={2.2} />,
  running: <IconMinus size={14} stroke={2.2} />,
  cached: <IconBolt size={14} stroke={2} />,
};
