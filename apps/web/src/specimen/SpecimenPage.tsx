import { useEffect, useMemo, useState } from "react";
import { CodeExcerpt } from "../code/CodeExcerpt";
import { StoryModel } from "../data/model";
import { FixtureDataSource, type StoryListItem, type StoryPayload } from "../data/source";
import { Diagram, Morph } from "../diagram/Diagram";
import { DiffFile } from "../diff/DiffFile";
import libraryStyles from "../home/Library.module.css";
import { StoryCard } from "../home/StoryCard";
import { EvidenceNote } from "../richtext/Evidence";
import { RichText } from "../richtext/RichText";
import { TopBar } from "../shell/TopBar";
import { StoryContext } from "../story/context";
import { decideLayouts } from "../story/reader/layout";
import { SplitDiff } from "../story/SplitDiff";
import { buildSteps } from "../story/walkthrough";
import { usePageTitle } from "../ui/hooks";
import styles from "./SpecimenPage.module.css";

/** A library card as the home page shows one (fixed data, so the specimen never changes). */
const CARD: StoryListItem = {
  id: "specimen",
  kind: "story",
  title: "Charging a customer at most once, even when the network times out",
  source: "/Users/me/code/shop@5975565",
  generatedAt: "2026-10-04T09:12:00Z",
  changedAt: "2026-10-03T16:40:00Z",
  status: "complete",
  repo: { name: "shop", full: "/Users/me/code/shop", kind: "local" },
  sourceKind: "commit",
  sourceLabel: "commit 5975565",
  models: [
    { model: "opus", servedModel: "claude-opus-5-5", label: "Opus 5.5", stages: 5 },
    { model: "haiku", servedModel: "claude-haiku-4-5", label: "Haiku 4.5", stages: 2 },
  ],
  files: 11,
  additions: 232,
  deletions: 212,
  steps: 7,
};
const NOW = new Date("2026-10-04T12:00:00Z");
const noop = () => {};

const TOKENS = [
  "--paper",
  "--paper-2",
  "--ink",
  "--ink-2",
  "--ink-3",
  "--rule",
  "--mark",
  "--mark-ink",
  "--mark-wash",
  "--before",
  "--diff-add",
  "--diff-del",
];

/** The living specimen of the design language (Epic 08). */
export function SpecimenPage() {
  usePageTitle("Specimen");
  const [payload, setPayload] = useState<StoryPayload | null>(null);
  const [show, setShow] = useState<"before" | "after">("before");
  useEffect(() => {
    new FixtureDataSource().get("retry-idempotency").then(setPayload);
  }, []);
  const model = useMemo(
    () => (payload ? new StoryModel(payload.story, payload.bundle) : null),
    [payload],
  );
  // the core change's first diff block, with its first note open under its line
  const walk = useMemo(() => {
    if (!model) return null;
    const step = buildSteps(model).find((x) => x.concept?.id === "C3" && x.blocks.length);
    const block = step?.blocks[0];
    if (!step || !block) return null;
    const layout = decideLayouts([block], { split: 48, unified: 100 }, "auto").get(block.key)!;
    return { step, block, layout, notes: step.notes.filter((n) => n.blockKey === block.key) };
  }, [model]);
  if (!model) return <TopBar />;
  const ctx = {
    model,
    previewRef: () => {},
    focusRef: () => {},
    openInDiff: () => {},
    goToConcept: () => {},
    previewedRef: null,
  };
  const s = model.story;
  const c3 = model.concepts.get("C3")!;
  const problemBlock = s.problem?.body.find((b) => b.type === "diagram");
  const problemDiagram = problemBlock?.type === "diagram" ? problemBlock.diagram : undefined;
  return (
    <StoryContext.Provider value={ctx}>
      <TopBar />
      <main className="page-frame" data-width="narrow">
        <p className="page-kicker">Specimen</p>
        <h1 className="page-title">The Annotated Edition</h1>
        <p className={styles.lede}>
          Every primitive of the reader, in the current theme. Switch themes in the top bar.
        </p>

        <Section title="Color">
          <div className={styles.swatches}>
            {TOKENS.map((t) => (
              <div key={t} className={styles.swatch}>
                <span style={{ background: `var(${t})` }} />
                <code>{t}</code>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Type">
          <p className={styles.numeral}>03</p>
          <p className={styles.kicker}>The core change</p>
          <h2 className={styles.h2}>Charging at most once</h2>
          <RichText
            text="`charge()` checks for an existing payment first, and sends the key to Stripe."
            className={styles.thesis}
          />
          <div className={styles.prose}>
            <RichText text={c3.body[0]!.type === "prose" ? c3.body[0]!.text : ""} />
          </div>
        </Section>

        <Section title="Evidence">
          <div className={styles.prose}>
            <RichText text={s.problem!.body[0]!.type === "prose" ? s.problem!.body[0]!.text : ""} />
            <EvidenceNote claimId="P1" onClose={() => {}} />
            <EvidenceNote claimId="P3" onClose={() => {}} />
          </div>
        </Section>

        <Section title="Code exhibit — emphasis, dimming, annotations">
          <CodeExcerpt
            model={model}
            resolved={model.resolve("R8")!}
            annotations={c3.presentation.annotations ?? []}
            onOpenDiff={() => {}}
          />
          <CodeExcerpt model={model} resolved={model.resolve("R9")!} />
          <CodeExcerpt model={model} resolved={model.resolve("R1")!} />
        </Section>

        <Section title="Diagram — a sequence across applications, failing messages marked">
          <Diagram spec={problemDiagram ?? s.synthesis!.flow} />
        </Section>

        <Section title="Diagram — a flow, each application a region around its parts">
          <Diagram spec={s.synthesis!.flow} />
        </Section>

        <Section title="Before → after">
          <Morph value={s.solution!.beforeAfter!} show={show} onShow={setShow} />
        </Section>

        {walk ? (
          <Section title="Diff block — numbered notes, the open one a row under its line">
            <SplitDiff
              block={walk.block}
              notes={walk.notes}
              active={walk.notes[0]?.n ?? null}
              total={walk.step.notes.length}
              layout={walk.layout}
              group={{ first: true, gap: null }}
              mounted
              force
              estimate={0}
              focusToken={0}
              onSelect={noop}
              onClose={noop}
            />
          </Section>
        ) : null}

        <Section title="Library card — repository and change badges">
          <ul className={libraryStyles.grid}>
            <StoryCard item={CARD} href="/specimen" now={NOW} />
          </ul>
        </Section>

        <Section title="Diff (the Diff page)">
          <DiffFile
            model={model}
            fileId={model.bundle.inventory.files.find((f) => f.path.endsWith("service.ts"))!.id}
            compact
          />
        </Section>
      </main>
    </StoryContext.Provider>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>{title}</h2>
      {children}
    </section>
  );
}
