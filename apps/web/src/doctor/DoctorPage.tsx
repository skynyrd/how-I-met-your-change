import type { DoctorReport } from "@himyc/schema";
import {
  Alert,
  Badge,
  Button,
  Card,
  Code,
  Container,
  Group,
  Skeleton,
  Table,
  Text,
  ThemeIcon,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconCheck,
  IconFolder,
  IconInfoCircle,
  IconQuestionMark,
  IconRefresh,
  IconX,
} from "@tabler/icons-react";
import { useCallback, useEffect, useState } from "react";
import type { ApiDataSource } from "../data/source";
import { callModel } from "../new/modelNames";
import { TopBar } from "../shell/TopBar";
import { usePageTitle } from "../ui/hooks";
import { PageHeader } from "../ui/PageHeader";
import styles from "./DoctorPage.module.css";
import { stageName } from "./stageName";

const secs = (ms?: number) =>
  ms === undefined ? "—" : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;

/** Recent calls shown before "Show all". */
const FIRST_CALLS = 12;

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
      <main>
        <Container size="lg" className={styles.container}>
          <PageHeader
            kicker="Doctor"
            title="Is everything connected?"
            description={
              <>
                These checks run <Code>claude --version</Code> and <Code>claude auth status</Code>{" "}
                on your machine. They never call a model, so they don&rsquo;t use your plan&rsquo;s
                quota.
              </>
            }
            actions={
              api.connected ? (
                <Button
                  variant="default"
                  onClick={check}
                  loading={checking}
                  leftSection={<IconRefresh size={16} stroke={1.8} />}
                >
                  Check again
                </Button>
              ) : null
            }
          />
          {!api.connected ? (
            <Alert color="gray" title="Not connected" mb="lg">
              Open this page through the link himyc prints.
            </Alert>
          ) : null}
          {error ? (
            <Alert color="red" icon={<IconAlertTriangle size={18} stroke={1.8} />} mb="lg">
              {error}
            </Alert>
          ) : null}
          {!report && api.connected && !error ? (
            <div className={styles.checks} aria-hidden>
              {[0, 1, 2].map((n) => (
                <Skeleton key={n} height={92} radius="md" />
              ))}
            </div>
          ) : null}
          {report ? (
            <>
              <ul className={styles.checks} aria-label="Checks">
                {report.checks.map((c) => {
                  // Claude Code answered but didn't confirm a login: neither ✓ nor ✗
                  const unknown = c.id === "claude" && report.claude.authenticated === "unknown";
                  const state = unknown ? "unknown" : c.ok ? "ok" : "failed";
                  return (
                    <Card component="li" key={c.id} data-state={state} className={styles.check}>
                      <ThemeIcon
                        variant="light"
                        size={32}
                        radius="xl"
                        color={unknown ? "yellow" : c.ok ? "teal" : "red"}
                        aria-hidden
                      >
                        {unknown ? (
                          <IconQuestionMark size={18} stroke={2} />
                        ) : c.ok ? (
                          <IconCheck size={18} stroke={2} />
                        ) : (
                          <IconX size={18} stroke={2} />
                        )}
                      </ThemeIcon>
                      <div className={styles.checkText}>
                        <p className={styles.label}>
                          {c.label}
                          <span className="visually-hidden">
                            {unknown ? ": not confirmed" : c.ok ? ": fine" : ": needs attention"}
                          </span>
                        </p>
                        <p className={styles.detail}>{c.detail}</p>
                        {c.fix ? <p className={styles.fix}>{c.fix}</p> : null}
                        {unknown ? (
                          <p className={styles.fix}>
                            If stories fail to start, run <Code>claude auth login</Code>.
                          </p>
                        ) : null}
                      </div>
                    </Card>
                  );
                })}
              </ul>

              <div className={styles.facts}>
                {report.claude.billingNote ? (
                  <div className={styles.fact}>
                    <IconInfoCircle
                      size={16}
                      stroke={1.8}
                      aria-hidden
                      className={styles.factIcon}
                    />
                    <Text size="sm">{report.claude.billingNote}</Text>
                  </div>
                ) : null}
                <div className={styles.fact}>
                  <IconFolder size={16} stroke={1.8} aria-hidden className={styles.factIcon} />
                  <Text size="sm">
                    Data directory <Code className={styles.path}>{report.dataDir}</Code>
                  </Text>
                </div>
                {report.storiesDir ? (
                  <div className={styles.fact}>
                    <IconFolder size={16} stroke={1.8} aria-hidden className={styles.factIcon} />
                    <Text size="sm">
                      Stories folder <Code className={styles.path}>{report.storiesDir}</Code>
                    </Text>
                  </div>
                ) : null}
              </div>

              <section className={styles.section} aria-labelledby="calls">
                <Group justify="space-between" align="baseline" mb="sm" gap="xs">
                  <h2 id="calls" className={styles.sectionTitle}>
                    Recent Claude Code calls
                  </h2>
                  {report.recentCalls.length ? (
                    <Text size="sm" c="dimmed">
                      {report.recentCalls.length > FIRST_CALLS && !allCalls
                        ? `The latest ${FIRST_CALLS} of ${report.recentCalls.length}`
                        : `${report.recentCalls.length} ${report.recentCalls.length === 1 ? "call" : "calls"}`}
                    </Text>
                  ) : null}
                </Group>
                {report.recentCalls.length ? (
                  <Card padding={0} className={styles.tableCard}>
                    <section
                      className={styles.scroll}
                      aria-label="Recent calls, as a table"
                      // biome-ignore lint/a11y/noNoninteractiveTabindex: a table that scrolls sideways on a phone must be reachable by keyboard (axe scrollable-region-focusable)
                      tabIndex={0}
                    >
                      <Table
                        striped
                        highlightOnHover
                        verticalSpacing="xs"
                        horizontalSpacing="md"
                        className={styles.calls}
                      >
                        <Table.Thead>
                          <Table.Tr>
                            <Table.Th scope="col">Step</Table.Th>
                            <Table.Th scope="col">When</Table.Th>
                            <Table.Th scope="col">Model</Table.Th>
                            <Table.Th scope="col">Started after</Table.Th>
                            <Table.Th scope="col">Took</Table.Th>
                            <Table.Th scope="col">Outcome</Table.Th>
                          </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {calls.map((c) => {
                            const outcome = stoppedByYou(c) ? ("stopped" as const) : c.outcome;
                            return (
                              <Table.Tr key={c.file} data-outcome={outcome}>
                                <Table.Td title={stageName(c.stage).title}>
                                  {stageName(c.stage).name}
                                </Table.Td>
                                {/* "12 min ago" stays on one line */}
                                <Table.Td title={fullTime(c.startedAt)} className={styles.nowrap}>
                                  {ago(c.startedAt, now)}
                                </Table.Td>
                                {/* "Sonnet 5.5" never splits across lines in a narrow table */}
                                <Table.Td className={styles.nowrap}>{callModel(c)}</Table.Td>
                                <Table.Td className={styles.num}>
                                  {c.startedAfterMs !== undefined
                                    ? secs(c.startedAfterMs)
                                    : "never"}
                                </Table.Td>
                                <Table.Td className={styles.num}>{secs(c.durationMs)}</Table.Td>
                                <Table.Td>
                                  <Badge size="sm" color={OUTCOME[outcome].color} variant="light">
                                    {OUTCOME[outcome].label}
                                  </Badge>
                                  {outcome !== "stopped" && c.detail ? (
                                    <span className={styles.callDetail}>{c.detail}</span>
                                  ) : null}
                                </Table.Td>
                              </Table.Tr>
                            );
                          })}
                        </Table.Tbody>
                      </Table>
                    </section>
                  </Card>
                ) : (
                  <Card className={styles.noCalls}>
                    <Text size="sm" c="dimmed">
                      No calls yet.
                    </Text>
                  </Card>
                )}
                {report.recentCalls.length > FIRST_CALLS ? (
                  <Button
                    variant="default"
                    size="sm"
                    mt="sm"
                    aria-expanded={allCalls}
                    onClick={() => setAllCalls((a) => !a)}
                  >
                    {allCalls
                      ? `Show the latest ${FIRST_CALLS}`
                      : `Show all (${report.recentCalls.length})`}
                  </Button>
                ) : null}
                <Text size="sm" c="dimmed" mt="md">
                  One log per call in <Code className={styles.path}>{report.logDir}</Code> —
                  timings, event types and errors; never your code or Claude&rsquo;s answers.
                </Text>
              </section>
            </>
          ) : null}
        </Container>
      </main>
    </>
  );
}

const OUTCOME: Record<"ok" | "error" | "stopped" | "unfinished", { label: string; color: string }> =
  {
    ok: { label: "ok", color: "teal" },
    error: { label: "error", color: "red" },
    stopped: { label: "stopped", color: "gray" },
    unfinished: { label: "running or stopped", color: "yellow" },
  };
