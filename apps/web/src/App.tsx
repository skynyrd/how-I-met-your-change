import { describeSource } from "@himyc/schema";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { BrowserRouter, Route, Routes, useParams } from "react-router";
import styles from "./App.module.css";
import { StoryModel } from "./data/model";
import {
  ApiDataSource,
  type DataSource,
  FixtureDataSource,
  type StoryPayload,
} from "./data/source";
import { DiffPage } from "./diff/DiffPage";
import { HomePage } from "./home/HomePage";
import { TopBar } from "./shell/TopBar";
import { SpecimenPage } from "./specimen/SpecimenPage";
import { StoryPage } from "./story/StoryPage";

const fixtures = new FixtureDataSource();
const api = new ApiDataSource();

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage sources={[api, fixtures]} />} />
        <Route path="/specimen" element={<SpecimenPage />} />
        <Route
          path="/fixture/:id"
          element={<StoryRoute source={fixtures} prefix="/fixture" view="story" />}
        />
        <Route
          path="/fixture/:id/diff"
          element={<StoryRoute source={fixtures} prefix="/fixture" view="diff" />}
        />
        <Route path="/s/:id" element={<StoryRoute source={api} prefix="/s" view="story" />} />
        <Route path="/s/:id/diff" element={<StoryRoute source={api} prefix="/s" view="diff" />} />
        <Route
          path="*"
          element={<Message title="Nothing here">This page doesn't exist.</Message>}
        />
      </Routes>
    </BrowserRouter>
  );
}

function StoryRoute({
  source,
  prefix,
  view,
}: {
  source: DataSource;
  prefix: string;
  view: "story" | "diff";
}) {
  const { id = "" } = useParams();
  const [payload, setPayload] = useState<StoryPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setPayload(null);
    setError(null);
    source
      .get(id)
      .then((p) => alive && setPayload(p))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [source, id]);
  const model = useMemo(
    () => (payload ? new StoryModel(payload.story, payload.bundle) : null),
    [payload],
  );
  const basePath = `${prefix}/${encodeURIComponent(id)}`;
  useEffect(() => {
    if (model) document.title = `${model.story.meta.title} — How I Met Your Change`;
  }, [model]);

  if (error) return <Message title="This story could not be opened">{error}</Message>;
  if (!model)
    return (
      <>
        <TopBar />
        <p className={styles.loading}>Opening the story…</p>
      </>
    );
  return (
    <>
      <TopBar source={describeSource(model.story.source)} basePath={basePath} />
      {view === "story" ? (
        <StoryPage model={model} basePath={basePath} />
      ) : (
        <DiffPage model={model} basePath={basePath} />
      )}
    </>
  );
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <TopBar />
      <div className={styles.message}>
        <h1>{title}</h1>
        <p>{children}</p>
      </div>
    </>
  );
}
