import {
  type ChangeStory,
  changeRevs,
  describeSource,
  type ExportEnvelope,
  storyModelsText,
} from "@himyc/schema";
import { ThemeIcon } from "@mantine/core";
import { IconFileAlert, IconWorldOff } from "@tabler/icons-react";
import { useEffect, useMemo, useRef } from "react";
import { MemoryRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import { StoryModel } from "../data/model";
import type { StaticDataSource } from "../data/source";
import { DiffPage } from "../diff/DiffPage";
import { TopBar } from "../shell/TopBar";
import { fmtDate } from "../story/parts";
import { StoryStepper } from "../story/StoryStepper";
import styles from "./StaticApp.module.css";

/** The address of Diff mode in an offline page (the story writes its own `#<step>/<note>`). */
const DIFF_HASH = "#diff";
const isDiffHash = (hash: string) => hash === DIFF_HASH || hash.startsWith(`${DIFF_HASH}/`);

/**
 * The exported offline page (Epic 16, D16.1): the same story and diff views
 * as the live reader, from the data embedded in the file. In-memory routing
 * (a file:// address has no routes); no library, no questions, no engine.
 * Diff mode is a browser history entry, so Back returns to the story.
 */
export function StaticApp({ source }: { source: StaticDataSource }) {
  const { story, bundle } = source.envelope;
  const model = useMemo(() => new StoryModel(story, bundle), [story, bundle]);
  const base = `/s/${encodeURIComponent(story.id)}`;
  useEffect(() => {
    document.title = `${story.meta.title} — How I Met Your Change`;
  }, [story]);
  const top = <TopBar source={sourceLabel(story)} basePath={base} />;
  const opensInDiff = typeof location !== "undefined" && isDiffHash(location.hash);
  return (
    <MemoryRouter initialEntries={[opensInDiff ? `${base}/diff` : base]}>
      <History base={base} />
      <Routes>
        <Route
          path="/s/:id"
          element={
            <>
              {top}
              <StoryRoute model={model} base={base} />
            </>
          }
        />
        <Route
          path="/s/:id/diff"
          element={
            <>
              {top}
              <DiffPage
                model={model}
                basePath={base}
                footer={<OfflineNote envelope={source.envelope} />}
              />
            </>
          }
        />
        <Route path="*" element={<Navigate to={base} replace />} />
      </Routes>
    </MemoryRouter>
  );
}

/** The story's place in the address before Diff mode was entered. */
let storyHash = "";

/**
 * Keeps the browser's history in step with the in-memory routes: entering
 * Diff mode pushes `#diff`; Back and Forward move between the story (at the
 * step it was on) and Diff mode.
 */
function History({ base }: { base: string }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const inDiff = pathname.endsWith("/diff");
  const popping = useRef(false);

  useEffect(() => {
    if (popping.current) {
      popping.current = false;
      return;
    }
    if (inDiff && !isDiffHash(location.hash)) {
      storyHash = location.hash;
      history.pushState(null, "", DIFF_HASH);
    }
  }, [inDiff]);

  useEffect(() => {
    const onPop = () => {
      const toDiff = isDiffHash(location.hash);
      if (toDiff === inDiff) return;
      popping.current = true;
      navigate(toDiff ? `${base}/diff` : base);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, [inDiff, navigate, base]);
  return null;
}

/**
 * The story, opened at the step the address names. Coming back from Diff
 * mode by a link (not Back), the address still says `#diff`: put the story's
 * place back first, since the stepper reads it as it starts.
 */
function StoryRoute({ model, base }: { model: StoryModel; base: string }) {
  const { hash } = useLocation();
  if (isDiffHash(location.hash) || (hash && hash !== location.hash))
    history.replaceState(null, "", hash || storyHash || location.pathname + location.search);
  return <StoryStepper model={model} basePath={base} storyId={null} />;
}

/** "bovi@39fb74b": a file read next week names the commit, not what HEAD was. */
function sourceLabel(story: ChangeStory): string {
  const short = describeSource(story.source, { short: true });
  return story.source.kind === "local-commit"
    ? `${short.replace(/@[^@]*$/, "")}@${changeRevs(story.source, story.meta).head}`
    : short;
}

/**
 * Which models wrote the story, the writing models first, like the reader's
 * own line: "Opus 5.5, changes sorted by Haiku 4.5".
 */
export function storyModels(story: ChangeStory): string {
  return storyModelsText(story.provenance.stages);
}

/** At the end of Diff mode (the story says it in the Offline copy note instead). */
function OfflineNote({ envelope }: { envelope: ExportEnvelope }) {
  const models = storyModels(envelope.story);
  return (
    <aside className={styles.note} aria-label="About this file">
      <IconWorldOff size={18} stroke={1.8} className={styles.noteIcon} aria-hidden />
      <p>
        An offline copy, exported {fmtDate(envelope.exportedAt)} from How I Met Your Change
        {models ? ` · written by ${models}` : ""}. It is read-only: questions can only be asked in
        the app. Anyone with this file can read the code in it.
      </p>
    </aside>
  );
}

/** Shown instead of the story when the embedded data can't be read. */
export function Unreadable({ message }: { message: string }) {
  return (
    <div className={styles.unreadable} role="alert">
      <ThemeIcon size={44} radius="md" variant="light" color="red">
        <IconFileAlert size={24} stroke={1.8} aria-hidden />
      </ThemeIcon>
      <h1>This story could not be opened</h1>
      <p>{message}</p>
    </div>
  );
}
