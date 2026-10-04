import { useEffect, useMemo, useState } from "react";
import { CodeExcerpt } from "../code/CodeExcerpt";
import { StoryModel } from "../data/model";
import { FixtureDataSource, type StoryPayload } from "../data/source";
import { Diagram, Morph } from "../diagram/Diagram";
import { DiffFile } from "../diff/DiffFile";
import { EvidenceNote } from "../richtext/Evidence";
import { RichText } from "../richtext/RichText";
import { TopBar } from "../shell/TopBar";
import { StoryContext } from "../story/context";
import styles from "./SpecimenPage.module.css";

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
  const [payload, setPayload] = useState<StoryPayload | null>(null);
  const [show, setShow] = useState<"before" | "after">("before");
  useEffect(() => {
    new FixtureDataSource().get("retry-idempotency").then(setPayload);
  }, []);
  const model = useMemo(
    () => (payload ? new StoryModel(payload.story, payload.bundle) : null),
    [payload],
  );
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
          <p className={styles.thesis}>
            `charge()` checks for an existing payment first, and sends the key to Stripe.
          </p>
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

        <Section title="Diagram — problem flow with a failing edge">
          <Diagram spec={problemDiagram ?? s.synthesis!.flow} />
        </Section>

        <Section title="Before → after">
          <Morph value={s.solution!.beforeAfter!} show={show} onShow={setShow} />
        </Section>

        <Section title="Diff (Diff mode)">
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
