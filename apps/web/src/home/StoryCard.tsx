import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import type { StoryListItem } from "../data/source";
import styles from "./Library.module.css";
import {
  countParts,
  dateText,
  modelNames,
  modelsTitle,
  plainTitle,
  STATUS_TEXT,
} from "./libraryModel";

const STATUS_TITLE: Partial<Record<StoryListItem["status"], string>> = {
  partial: "Parts of this story could not be written",
  failed: "This story could not be told",
};

/**
 * "a · b · c": the dot is drawn by CSS with a comma as its alternative text,
 * so screen readers hear "a, b, c" instead of the parts run together.
 */
function Parts({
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
 * One story in the library: a flat card that is a single link to the story
 * (its name is the headline), with badges for the repository and the change.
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
  const status = waiting ? "waiting" : item.status;
  const changed = item.changedAt && !live ? dateText(item.changedAt, now) : "";
  const told = dateText(item.generatedAt, now, true);
  const dates = [
    changed ? `Changed ${changed}` : "",
    told ? `${live ? "Started" : "Told"} ${told}` : "",
  ].filter(Boolean);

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
    <li className={styles.card} data-status={status} data-kind={item.kind}>
      <div className={styles.top}>
        <span className={styles.badges}>
          {item.repo ? (
            <span className={styles.repo} title={item.repo.full}>
              <span className="visually-hidden">Repository </span>
              {repoLabel ?? item.repo.name}
            </span>
          ) : null}
          {item.sourceLabel ? (
            <span className={styles.change} title={item.source}>
              {item.sourceLabel}
            </span>
          ) : null}
        </span>
        <span
          className={styles.status}
          data-status={status}
          title={
            waiting ? "Stopped for its size before any model read it" : STATUS_TITLE[item.status]
          }
        >
          {item.status === "failed" && !waiting ? <span aria-hidden>✕ </span> : null}
          {item.needsConsent || waiting ? "Waiting for your OK" : STATUS_TEXT[item.status]}
        </span>
      </div>

      <h3 className={styles.headline} id={`${id}-title`}>
        <Link to={href} className={styles.link}>
          {plainTitle(item.title)}
        </Link>
      </h3>

      {item.note ? <p className={styles.note}>{item.note}</p> : null}

      <div className={styles.facts}>
        <Parts parts={modelNames(item)} className={styles.models} title={modelsTitle(item)} />
        {live ? (
          <p>
            {item.needsConsent
              ? "Open it to review what would be sent."
              : waiting
                ? "Open it to tell it anyway or pick a smaller range."
                : item.status === "failed"
                  ? "Open it to see why, and what you can do."
                  : "Open it to follow along."}
          </p>
        ) : (
          <Parts parts={countParts(item)} />
        )}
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
              <button
                type="button"
                className={styles.danger}
                onClick={remove}
                disabled={busy}
                aria-describedby={`${id}-title`}
              >
                {busy ? "Deleting…" : "Delete"}
              </button>
              <button
                type="button"
                ref={keep}
                className={styles.quiet}
                onClick={() => setConfirming(false)}
                disabled={busy}
              >
                Keep
              </button>
            </span>
            {error ? (
              <p className={styles.cardError} role="alert">
                {error}
              </p>
            ) : null}
          </fieldset>
        ) : (
          <div className={styles.foot}>
            <Parts parts={dates} className={styles.dates} />
            {onDelete && !item.jobId ? (
              <button
                type="button"
                ref={del}
                className={styles.delete}
                aria-describedby={`${id}-title`}
                onClick={() => {
                  asked.current = true;
                  setConfirming(true);
                }}
              >
                Delete
              </button>
            ) : onDelete && item.jobId && item.status === "failed" ? (
              // a failed run saved no story: dismissing it deletes nothing
              <button
                type="button"
                className={styles.dismiss}
                aria-describedby={`${id}-title`}
                onClick={remove}
                disabled={busy}
              >
                {busy ? "Dismissing…" : "Dismiss"}
              </button>
            ) : null}
          </div>
        )}
        {error && !confirming ? (
          <p className={styles.cardError} role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </li>
  );
}
