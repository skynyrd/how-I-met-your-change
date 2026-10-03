import { useEffect, useState } from "react";
import { CodeExcerpt } from "../code/CodeExcerpt";
import { Diagram, Morph } from "../diagram/Diagram";
import { useStory } from "./context";
import type { Frame } from "./frames";
import styles from "./Stage.module.css";

/** The sticky "stage" beside the prose: code, diagrams, before/after (Epic 09). */
export function StageFrame({ frame, frameKey }: { frame: Frame; frameKey: string }) {
  const { model, openInDiff, previewedRef, goToConcept } = useStory();
  const [show, setShow] = useState<"before" | "after">(
    frame.kind === "morph" ? frame.show : "after",
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the step changes, not on every render of the same frame
  useEffect(() => {
    if (frame.kind === "morph") setShow(frame.show);
  }, [frameKey]);

  switch (frame.kind) {
    case "code": {
      const refs = frame.refs.map((r) => model.resolve(r)).filter((r) => !!r);
      return (
        <div className={styles.frame} key={frameKey}>
          {refs.map((r) => (
            <CodeExcerpt
              key={r.ref.id}
              model={model}
              resolved={r}
              annotations={frame.annotations ?? []}
              active={previewedRef === r.ref.id}
              onOpenDiff={() => openInDiff(r.ref.id)}
            />
          ))}
        </div>
      );
    }
    case "pair": {
      const before = model.resolve(frame.before);
      const after = model.resolve(frame.after);
      return (
        <div className={styles.pair} key={frameKey}>
          {before ? (
            <CodeExcerpt
              model={model}
              resolved={before}
              onOpenDiff={() => openInDiff(frame.before)}
            />
          ) : null}
          {after ? (
            <CodeExcerpt
              model={model}
              resolved={after}
              onOpenDiff={() => openInDiff(frame.after)}
            />
          ) : null}
        </div>
      );
    }
    case "diagram":
      return (
        <div className={styles.frame} key={frameKey}>
          <Diagram spec={frame.diagram} onNode={goToConcept} />
        </div>
      );
    case "morph":
      return (
        <div className={styles.frame} key={frameKey}>
          <Morph value={frame.value} show={show} onShow={setShow} onNode={goToConcept} />
        </div>
      );
    default:
      return null;
  }
}
