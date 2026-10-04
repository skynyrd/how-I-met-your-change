import {
  type ChangeStory,
  changeRevs,
  describeSource,
  type ExportEnvelope,
  modelLabel,
} from "@himyc/schema";
import { useEffect, useMemo } from "react";
import { MemoryRouter, Navigate, Route, Routes } from "react-router";
import { StoryModel } from "../data/model";
import type { StaticDataSource } from "../data/source";
import { DiffPage } from "../diff/DiffPage";
import { TopBar } from "../shell/TopBar";
import { fmtDate } from "../story/parts";
import { StoryStepper } from "../story/StoryStepper";
import styles from "./StaticApp.module.css";

/**
 * The exported offline page (Epic 16, D16.1): the same story and diff views
 * as the live reader, from the data embedded in the file. In-memory routing
 * (a file:// address has no routes); no library, no questions, no engine.
 */
export function StaticApp({ source }: { source: StaticDataSource }) {
  const { story, bundle } = source.envelope;
  const model = useMemo(() => new StoryModel(story, bundle), [story, bundle]);
  const base = `/s/${encodeURIComponent(story.id)}`;
  useEffect(() => {
    document.title = `${story.meta.title} — How I Met Your Change`;
  }, [story]);
  const top = <TopBar source={sourceLabel(story)} basePath={base} />;
  return (
    <MemoryRouter initialEntries={[base]}>
      <Routes>
        <Route
          path="/s/:id"
          element={
            <>
              {top}
              <StoryStepper model={model} basePath={base} storyId={null} />
              <OfflineNote envelope={source.envelope} />
            </>
          }
        />
        <Route
          path="/s/:id/diff"
          element={
            <>
              {top}
              <DiffPage model={model} basePath={base} />
              <OfflineNote envelope={source.envelope} />
            </>
          }
        />
        <Route path="*" element={<Navigate to={base} replace />} />
      </Routes>
    </MemoryRouter>
  );
}

/** "bovi@39fb74b": a file read next week names the commit, not what HEAD was. */
function sourceLabel(story: ChangeStory): string {
  const short = describeSource(story.source, { short: true });
  return story.source.kind === "local-commit"
    ? `${short.replace(/@[^@]*$/, "")}@${changeRevs(story.source, story.meta).head}`
    : short;
}

/** Which models wrote the story, by readable name ("Opus 5.5 and Haiku 4.5"). */
export function storyModels(story: ChangeStory): string {
  const names = [
    ...new Set(
      story.provenance.stages
        .filter((s) => s.runner !== "human")
        .map((s) => modelLabel(s.servedModel ?? s.model)),
    ),
  ];
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join("");
}

function OfflineNote({ envelope }: { envelope: ExportEnvelope }) {
  const models = storyModels(envelope.story);
  return (
    <aside className={styles.note} aria-label="About this file">
      <p>
        An offline copy, exported {fmtDate(envelope.exportedAt)} from How I Met Your Change
        {models ? ` · story written by ${models}` : ""}. It is read-only: questions can only be
        asked in the app. Anyone with this file can read the code in it.
      </p>
    </aside>
  );
}

/** Shown instead of the story when the embedded data can't be read. */
export function Unreadable({ message }: { message: string }) {
  return (
    <div className={styles.unreadable} role="alert">
      <h1>This story could not be opened</h1>
      <p>{message}</p>
    </div>
  );
}
