import { type Inline, parseInline, parseRichText } from "@himyc/schema";
import { Tooltip } from "@mantine/core";
import { IconBulb, IconEye, IconQuestionMark } from "@tabler/icons-react";
import { Fragment, type ReactNode, useState } from "react";
import { useStory } from "../story/context";
import { codeBreakParts } from "./codeBreaks";
import { EvidenceNote } from "./Evidence";
import styles from "./RichText.module.css";

/**
 * Renders the constrained RichText format as React nodes (never HTML strings,
 * Epic 13). Tokens become interactive references, concept links and evidence
 * markers. Evidence notes open below their paragraph, not in a popover.
 */
export function RichText({
  text,
  as = "div",
  className,
}: {
  text: string;
  as?: "div" | "span";
  className?: string;
}) {
  const blocks = parseRichText(text);
  if (as === "span") {
    return (
      <span className={className}>
        {blocks.map((b, i) => (b.t === "p" ? <Inlines key={i} nodes={b.c} /> : null))}
      </span>
    );
  }
  return (
    <div className={className}>
      {blocks.map((b, i) =>
        b.t === "p" ? (
          <Paragraph key={i} nodes={b.c} />
        ) : (
          <ul key={i} className={styles.list}>
            {b.items.map((item, j) => (
              <li key={j}>
                <Inlines nodes={item} />
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}

function Paragraph({ nodes }: { nodes: Inline[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <p className={styles.p}>
        <Inlines
          nodes={nodes}
          openClaim={open}
          onClaim={(id) => setOpen((o) => (o === id ? null : id))}
        />
      </p>
      {open && <EvidenceNote claimId={open} onClose={() => setOpen(null)} />}
    </>
  );
}

export function Inlines({
  nodes,
  openClaim,
  onClaim,
}: {
  nodes: Inline[];
  openClaim?: string | null;
  onClaim?: (id: string) => void;
}): ReactNode {
  // a reference or evidence marker keeps the punctuation after it on its line
  const out: ReactNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const next = nodes[i + 1];
    const el = inline(n, i, openClaim, onClaim);
    const punct =
      n.t === "token" && n.kind !== "concept" && next?.t === "text"
        ? /^[.,;:!?)\]]+/.exec(next.v)?.[0]
        : undefined;
    if (punct && next?.t === "text") {
      out.push(
        <span key={i} className={styles.glue}>
          {el}
          {punct}
        </span>,
      );
      if (next.v.length > punct.length)
        out.push(<Fragment key={`${i}+`}>{next.v.slice(punct.length)}</Fragment>);
      i++;
    } else out.push(el);
  }
  return out;
}

function inline(
  n: Inline,
  i: number,
  openClaim: string | null | undefined,
  onClaim: ((id: string) => void) | undefined,
): ReactNode {
  switch (n.t) {
    case "text":
      return <Fragment key={i}>{n.v}</Fragment>;
    case "code":
      return (
        <code key={i} className={styles.code}>
          {codeBreaks(n.v)}
        </code>
      );
    case "em":
      return (
        <em key={i}>
          <Inlines nodes={n.c} openClaim={openClaim} {...(onClaim ? { onClaim } : {})} />
        </em>
      );
    case "strong":
      return (
        <strong key={i} className={styles.strong}>
          <Inlines nodes={n.c} openClaim={openClaim} {...(onClaim ? { onClaim } : {})} />
        </strong>
      );
    case "token":
      if (n.kind === "ref") return <RefToken key={i} refId={n.id} />;
      if (n.kind === "concept") return <ConceptToken key={i} conceptId={n.id} />;
      return (
        <ClaimMarker
          key={i}
          claimId={n.id}
          open={openClaim === n.id}
          onToggle={() => onClaim?.(n.id)}
        />
      );
    default:
      return null;
  }
}

function RefToken({ refId }: { refId: string }) {
  const { model, previewRef, focusRef, openInDiff, previewedRef } = useStory();
  const r = model.resolve(refId);
  if (!r) return null;
  return (
    <button
      type="button"
      className={styles.ref}
      data-active={previewedRef === refId || undefined}
      data-context={r.isContext || undefined}
      title={`${r.path} · lines ${r.startLine}–${r.endLine}${r.isContext ? " (unchanged)" : ""} — ⌘/Ctrl-click to open in Diff`}
      onMouseEnter={() => previewRef(refId)}
      onMouseLeave={() => previewRef(null)}
      onFocus={() => previewRef(refId)}
      onBlur={() => previewRef(null)}
      onClick={(e) => (e.metaKey || e.ctrlKey ? openInDiff(refId) : focusRef(refId))}
    >
      {model.refLabel(refId)}
    </button>
  );
}

function ConceptToken({ conceptId }: { conceptId: string }) {
  const { model, goToConcept } = useStory();
  const ch = model.chapterOfConcept(conceptId);
  if (!ch) return null;
  return (
    <a
      className={styles.concept}
      href={`#${ch.id}`}
      onClick={(e) => {
        e.preventDefault();
        goToConcept(conceptId);
      }}
    >
      <span className={styles.conceptNum}>{Number(ch.numeral) || ch.numeral}</span> {ch.title}
    </a>
  );
}

/** How sure a claim is, as a small icon: seen in the sources, worked out, or not sure. */
const MARKS = {
  observed: { Icon: IconEye, tip: "Observed in the sources" },
  inferred: { Icon: IconBulb, tip: "Inferred from the code" },
  uncertain: { Icon: IconQuestionMark, tip: "Uncertain" },
} as const;

function ClaimMarker({
  claimId,
  open,
  onToggle,
}: {
  claimId: string;
  open: boolean;
  onToggle: () => void;
}) {
  const { model } = useStory();
  const claim = model.claims.get(claimId);
  if (!claim) return null;
  const level = claim.evidence.level;
  const { Icon, tip } = MARKS[level];
  return (
    <Tooltip label={`${tip} — ${open ? "hide" : "show"} the evidence`} openDelay={150}>
      <button
        type="button"
        className={styles.claim}
        data-level={level}
        aria-expanded={open}
        aria-label={`Evidence: ${level}`}
        onClick={onToggle}
      >
        <Icon size={11} stroke={2.2} aria-hidden />
      </button>
    </Tooltip>
  );
}

export { parseInline };

/**
 * Long inline code may wrap at the break points `codeBreakParts` finds
 * before the browser splits a name anywhere (the last resort that keeps a
 * phone page from widening).
 */
function codeBreaks(code: string): ReactNode {
  const parts = codeBreakParts(code);
  if (parts.length < 2) return code;
  return parts.map((p, i) => (
    <Fragment key={i}>
      {i ? <wbr /> : null}
      {p}
    </Fragment>
  ));
}
