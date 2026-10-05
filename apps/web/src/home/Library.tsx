import {
  Anchor,
  Badge,
  Button,
  Group,
  NativeSelect,
  SegmentedControl,
  Text,
  TextInput,
} from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import { useId, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { StoryListItem } from "../data/source";
import { EmptyState } from "../ui/EmptyState";
import styles from "./Library.module.css";
import {
  filterStories,
  plainTitle,
  reposOf,
  STATUS_GROUPS,
  type StatusGroup,
  statusGroup,
} from "./libraryModel";
import { StoryCard } from "./StoryCard";

/** With more stories than this, the library offers filters. */
const FILTER_FROM = 5;

export const hrefOf = (item: StoryListItem) =>
  item.jobId
    ? `/run/${item.jobId}`
    : `${item.kind === "fixture" ? "/fixture" : "/s"}/${encodeURIComponent(item.id)}`;

const isStatus = (s: string | null): s is StatusGroup => STATUS_GROUPS.some((g) => g.value === s);

/** "Your stories": a grid of story cards, filterable by headline, repository and status. */
export function Library({
  items,
  onDelete,
}: {
  items: StoryListItem[];
  onDelete?: (item: StoryListItem) => Promise<void>;
}) {
  const [params, setParams] = useSearchParams();
  const repos = useMemo(() => reposOf(items), [items]);
  // filters (kept in the address, so going back keeps them) apply while they are shown
  const filterable = items.length >= FILTER_FROM;
  const wanted = filterable ? params.get("repo") : null;
  const repo = repos.some((r) => r.key === wanted) ? wanted! : "";
  const wantedStatus = filterable ? params.get("status") : null;
  const status = isStatus(wantedStatus) ? wantedStatus : "";
  // two repositories of the same name are told apart on their cards too
  const labelOf = useMemo(() => new Map(repos.map((r) => [r.full, r.name])), [repos]);
  const q = filterable ? (params.get("q") ?? "") : "";
  const shown = useMemo(() => filterStories(items, { repo, q, status }), [items, repo, q, status]);
  const counts = useMemo(() => {
    const c: Record<StatusGroup, number> = { told: 0, progress: 0, failed: 0 };
    for (const i of items) c[statusGroup(i)]++;
    return c;
  }, [items]);
  const [said, setSaid] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const now = useMemo(() => new Date(), []);
  const qId = useId();

  const set = (key: "repo" | "q" | "status", value: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );

  const remove = onDelete
    ? async (item: StoryListItem) => {
        await onDelete(item);
        // a failed run saved no story: it is dismissed, nothing is deleted
        setSaid(`${item.jobId ? "Dismissed" : "Deleted"} “${plainTitle(item.title)}”.`);
        heading.current?.focus();
      }
    : undefined;

  return (
    <section className={styles.section} aria-labelledby="library">
      <div className={styles.head}>
        <h2 id="library" className={styles.title} ref={heading} tabIndex={-1}>
          Your stories{" "}
          <Badge component="span" color="gray" variant="light" size="md" className={styles.count}>
            {items.length}
          </Badge>
        </h2>
      </div>
      {filterable ? (
        <search className={styles.filters} aria-label="Filter your stories">
          <TextInput
            id={qId}
            type="search"
            className={styles.search}
            label="Filter headlines"
            labelProps={{ className: "visually-hidden" }}
            placeholder="Filter headlines…"
            leftSection={<IconSearch size={16} stroke={1.8} aria-hidden />}
            value={q}
            onChange={(e) => set("q", e.currentTarget.value)}
            autoComplete="off"
            spellCheck={false}
          />
          {repos.length > 1 ? (
            <NativeSelect
              className={styles.repo}
              label="Repository"
              labelProps={{ className: "visually-hidden" }}
              value={repo}
              onChange={(e) => set("repo", e.currentTarget.value)}
              data={[
                { value: "", label: `All repositories (${items.length})` },
                ...repos.map((r) => ({ value: r.key, label: `${r.name} (${r.count})` })),
              ]}
            />
          ) : null}
          <SegmentedControl
            className={styles.statusFilter}
            aria-label="Status"
            value={status || "all"}
            onChange={(v) => set("status", v === "all" ? "" : v)}
            data={[
              { value: "all", label: "All" },
              ...STATUS_GROUPS.map((g) => ({
                value: g.value,
                label: g.label,
                disabled: !counts[g.value] && status !== g.value,
              })),
            ]}
          />
        </search>
      ) : null}
      <p className={styles.live} role="status">
        {said ||
          (filterable && shown.length !== items.length
            ? `Showing ${shown.length} of ${items.length}`
            : "")}
      </p>
      {shown.length ? (
        <ul className={styles.grid}>
          {shown.map((i) => (
            <StoryCard
              key={`${i.id}:${i.jobId ?? ""}`}
              item={i}
              href={hrefOf(i)}
              now={now}
              repoLabel={i.repo ? labelOf.get(i.repo.full) : undefined}
              {...(remove ? { onDelete: remove } : {})}
            />
          ))}
        </ul>
      ) : (
        <div className={styles.noMatch}>
          <EmptyState
            icon={<IconSearch size={22} stroke={1.8} />}
            title={
              <>
                No stories match{q ? ` “${q}”` : ""}
                {repo ? ` in ${repo}` : ""}
                {status ? ` (${STATUS_GROUPS.find((g) => g.value === status)?.label})` : ""}
              </>
            }
            action={
              <Button
                variant="default"
                onClick={() => {
                  setParams(new URLSearchParams(), { replace: true, preventScrollReset: true });
                  // the button goes away with the empty state: keep focus on the list's heading
                  heading.current?.focus();
                }}
              >
                Show all stories
              </Button>
            }
          />
        </div>
      )}
    </section>
  );
}

/** Reference stories: the same cards, set apart and quieter. */
export function ReferenceStories({ items }: { items: StoryListItem[] }) {
  const now = useMemo(() => new Date(), []);
  return (
    <section className={styles.section} data-variant="reference" aria-labelledby="examples">
      <div className={styles.head}>
        <h2 id="examples" className={styles.title}>
          Reference stories{" "}
          <Badge component="span" color="gray" variant="light" size="md" className={styles.count}>
            {items.length}
          </Badge>
        </h2>
        <Group gap="xs" wrap="wrap">
          <Text size="sm" c="dimmed">
            Hand-written examples used to design and test the reader.
          </Text>
          <Anchor component={Link} to="/specimen" size="sm">
            Design specimen
          </Anchor>
        </Group>
      </div>
      <ul className={styles.grid}>
        {items.map((i) => (
          <StoryCard key={i.id} item={i} href={hrefOf(i)} now={now} />
        ))}
      </ul>
    </section>
  );
}
