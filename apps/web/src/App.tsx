import { describeSource } from "@himyc/schema";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { BrowserRouter, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import styles from "./App.module.css";
import { StoryModel } from "./data/model";
import { api, type DataSource, FixtureDataSource, type StoryPayload } from "./data/source";
import { DiffPage } from "./diff/DiffPage";
import { DoctorPage } from "./doctor/DoctorPage";
import { HomePage } from "./home/HomePage";
import { NewStoryPage } from "./new/NewStoryPage";
import { RunningStory } from "./run/RunningStory";
import { TopBar } from "./shell/TopBar";
import { SpecimenPage } from "./specimen/SpecimenPage";
import { StoryStepper } from "./story/StoryStepper";

const fixtures = new FixtureDataSource();

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage sources={[api, fixtures]} api={api} />} />
        <Route path="/run/:jobId" element={<RunRoute />} />
        <Route path="/doctor" element={<DoctorPage api={api} />} />
        <Route path="/new" element={<NewStoryPage api={api} />} />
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

function RunRoute() {
  const { jobId = "" } = useParams();
  const navigate = useNavigate();
  const input = (useLocation().state as { input?: string } | null)?.input;
  const onDone = useCallback(
    (storyId: string) => navigate(`/s/${storyId}`, { replace: true }),
    [navigate],
  );
  return (
    <>
      <TopBar />
      <RunningStory api={api} jobId={jobId} {...(input ? { input } : {})} onDone={onDone} />
    </>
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
  const [pendingJob, setPendingJob] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-fetches after a running story finishes
  useEffect(() => {
    let alive = true;
    setPayload(null);
    setPendingJob(null);
    setError(null);
    source
      .get(id)
      .then((p) => {
        if (!alive) return;
        if ("pendingJob" in p) setPendingJob(p.pendingJob);
        else setPayload(p);
      })
      .catch((e: Error & { error?: { hint?: string } }) => {
        if (alive) setError(e.error?.hint ? `${e.message} ${e.error.hint}` : e.message);
      });
    return () => {
      alive = false;
    };
  }, [source, id, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const model = useMemo(
    () => (payload ? new StoryModel(payload.story, payload.bundle) : null),
    [payload],
  );
  const basePath = `${prefix}/${encodeURIComponent(id)}`;
  useEffect(() => {
    if (model) document.title = `${model.story.meta.title} — How I Met Your Change`;
  }, [model]);

  if (error) return <Message title="This story could not be opened">{error}</Message>;
  if (pendingJob)
    return (
      <>
        <TopBar />
        <RunningStory api={api} jobId={pendingJob} onDone={reload} />
      </>
    );
  if (!model)
    return (
      <>
        <TopBar />
        <p className={styles.loading}>Opening the story…</p>
      </>
    );
  return (
    <>
      <TopBar source={describeSource(model.story.source, { short: true })} basePath={basePath} />
      {view === "story" ? (
        <StoryStepper model={model} basePath={basePath} storyId={prefix === "/s" ? id : null} />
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
