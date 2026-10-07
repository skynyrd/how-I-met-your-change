import { ActionIcon, Badge, Button, Card, Progress, Text, Tooltip } from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import type { StoryListItem } from "../data/source";
import { StatusBadge } from "../ui/StatusBadge";
import styles from "./Library.module.css";
import { countParts, dateText, modelNames, modelsTitle, plainTitle } from "./libraryModel";

const STATUS_TITLE: Partial<Record<StoryListItem["status"], string>> = {
  partial: "Parts of this story could not be written",
  failed: "This story could not be told",
};

/**
 * "a · b · c": the dot is drawn by CSS with a comma as its alternative text,
 * so screen readers hear "a, b, c" instead of the parts run together.
 */
export function Parts({
  parts,
  className,
  title,
}: {
  parts: string[];
  className?: string;
  title?: string;
}) {
  if (!parts.length) return null;
  return (
    <p className={className} title={title}>
      {parts.map((p, i) => (
        <Fragment key={p}>
          {i ? <span className={styles.sep} /> : null}
          <span>{p}</span>
        </Fragment>
      ))}
    </p>
  );
}

/**
 * One story in the library: a card that is a single link to the story (its
 * name is the headline), with badges for the repository and the change.
 */
export function StoryCard({
  item,
  href,
  now,
  onDelete,
  repoLabel,
}: {
  item: StoryListItem;
  href: string;
  now: Date;
  onDelete?: (item: StoryListItem) => Promise<void>;
  /** The repository's name as the library tells it apart ("work/catalog-api"). */
  repoLabel?: string | undefined;
}) {
  const id = useId();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const del = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (confirming) keep.current?.focus();
    else if (asked.current) del.current?.focus();
  }, [confirming]);

  // a run of this session (being told, or failed before a story was saved)
  const live = !!item.jobId;
  // stopped for its size before any model read it: a decision to make, not a fault
  const waiting = item.status === "failed" && !!item.waitingForSize;
  const status = waiting || item.needsConsent ? "waiting" : item.status;
  const telling = item.status === "running" && !item.needsConsent;
  const changed = item.changedAt && !live ? dateText(item.changedAt, now) : "";
  const told = dateText(item.generatedAt, now, true);
  const dates = [
    changed ? `Changed ${changed}` : "",
    told ? `${live ? "Started" : "Told"} ${told}` : "",
  ].filter(Boolean);
  const models = modelNames(item);

  const remove = async () => {
    if (!onDelete) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(item);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Card
      component="li"
      className={styles.card}
      data-status={status}
      data-kind={item.kind}
      padding="lg"
    >
      <div className={styles.top}>
        <span className={styles.badges}>
          {item.repo ? (
            <Badge
              color="gray"
              variant="light"
              className={styles.badge}
              title={item.repo.full}
              classNames={{ label: styles.badgeLabel }}
            >
              <span className="visually-hidden">Repository </span>
              {repoLabel ?? item.repo.name}
            </Badge>
          ) : null}
          {item.sourceLabel ? (
            <Badge
              color="gray"
              variant="default"
              className={`${styles.badge} ${styles.change}`}
              title={item.source}
              classNames={{ label: styles.badgeLabel }}
            >
              {item.sourceLabel}
            </Badge>
          ) : null}
        </span>
        <span
          className={styles.status}
          title={
            waiting ? "Stopped for its size before any model read it" : STATUS_TITLE[item.status]
          }
        >
          <StatusBadge status={status} />
        </span>
      </div>

      <h3 className={styles.headline} id={`${id}-title`}>
        <Link to={href} className={styles.link}>
          {plainTitle(item.title)}
        </Link>
      </h3>

      {item.note ? (
        <Text size="sm" c="dimmed" className={styles.note}>
          {item.note}
        </Text>
      ) : null}

      {live ? (
        <div className={styles.running}>
          {telling ? (
            <Progress.Root size="sm" aria-hidden className={styles.progress}>
              <Progress.Section value={100} striped animated withAria={false} />
            </Progress.Root>
          ) : null}
          <p className={styles.counts}>
            {item.needsConsent
              ? "Open it to review what would be sent."
              : waiting
                ? "Open it to tell it anyway or pick a smaller range."
                : item.status === "failed"
                  ? "Open it to see why, and what you can do."
                  : "Open it to follow along."}
          </p>
        </div>
      ) : (
        <Parts parts={countParts(item)} className={styles.counts} />
      )}

      <div className={styles.foot}>
        {confirming ? (
          <fieldset
            className={styles.confirm}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !busy) {
                e.stopPropagation();
                setConfirming(false);
              }
            }}
          >
            <legend>Delete this story and its saved questions?</legend>
            <span className={styles.confirmActions}>
              <Button
                size="xs"
                color="red.9"
                onClick={remove}
                loading={busy}
                aria-describedby={`${id}-title`}
              >
                Delete
              </Button>
              <Button
                size="xs"
                variant="default"
                ref={keep}
                onClick={() => setConfirming(false)}
                disabled={busy}
              >
                Keep
              </Button>
            </span>
          </fieldset>
        ) : (
          <>
            <div className={styles.meta}>
              <Parts parts={dates} className={styles.dates} />
              <Parts parts={models} className={styles.models} title={modelsTitle(item)} />
            </div>
            {onDelete && !item.jobId ? (
              <Tooltip label="Delete this story">
                <ActionIcon
                  ref={del}
                  className={styles.delete}
                  aria-label="Delete"
                  aria-describedby={`${id}-title`}
                  onClick={() => {
                    asked.current = true;
                    setConfirming(true);
                  }}
                >
                  <IconTrash size={18} stroke={1.8} />
                </ActionIcon>
              </Tooltip>
            ) : onDelete && item.jobId && item.status === "failed" ? (
              // a failed run saved no story: dismissing it deletes nothing
              <Button
                size="xs"
                variant="default"
                className={styles.action}
                aria-describedby={`${id}-title`}
                onClick={remove}
                loading={busy}
              >
                Dismiss
              </Button>
            ) : null}
          </>
        )}
      </div>
      {error ? (
        <p className={styles.cardError} role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
