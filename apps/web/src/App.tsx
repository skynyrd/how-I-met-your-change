import { type ChangeStory, describeSource } from "@himyc/schema";
import { Button, Card, Code, Container, Group } from "@mantine/core";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BrowserRouter,
  Link,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import styles from "./App.module.css";
import { StoryModel } from "./data/model";
import {
  ApiRequestError,
  api,
  type DataSource,
  FixtureDataSource,
  type StoryPayload,
} from "./data/source";
import { DiffPage } from "./diff/DiffPage";
import { DoctorPage } from "./doctor/DoctorPage";
import { HomePage } from "./home/HomePage";
import { NewStoryPage } from "./new/NewStoryPage";
import { RunningStory } from "./run/RunningStory";
import { SettingsPage } from "./settings/SettingsPage";
import { TopBar } from "./shell/TopBar";
import { SpecimenPage } from "./specimen/SpecimenPage";
import { StoryStepper } from "./story/StoryStepper";
import { usePageTitle } from "./ui/hooks";
import { PageHeader } from "./ui/PageHeader";

const fixtures = new FixtureDataSource();

export function App() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<HomePage sources={[api, fixtures]} api={api} />} />
        <Route path="/run/:jobId" element={<RunRoute />} />
        <Route path="/doctor" element={<DoctorPage api={api} />} />
        <Route path="/settings" element={<SettingsPage api={api} />} />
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
          element={
            <Message kicker="Not found" title="Nothing here">
              This page doesn&rsquo;t exist.
            </Message>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

/**
 * A new page starts at its top. Not when the new address has a hash (the story
 * and Diff pages scroll to their anchors themselves), and not when only the
 * hash or the query changed (the library's filters live in the query).
 */
function ScrollToTop() {
  const { pathname, hash } = useLocation();
  const last = useRef(pathname);
  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    if (hash) return;
    window.scrollTo(0, 0);
  }, [pathname, hash]);
  return null;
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
      {/* a new run ("Try again") is a new page: nothing carries over */}
      <RunningStory
        key={jobId}
        api={api}
        jobId={jobId}
        {...(input ? { input } : {})}
        onDone={onDone}
      />
    </>
  );
}

/** "bolt@85b44e2": a commit named by a revision ("HEAD") shows the commit it resolved to. */
function sourceLabel(story: ChangeStory): string {
  const ref = story.source;
  const head = story.meta.headSha;
  return describeSource(
    ref.kind === "local-commit" && !/^[0-9a-f]{7,40}$/i.test(ref.rev) && head
      ? { ...ref, rev: head.length === 40 ? head : head.slice(0, 7) }
      : ref,
    { short: true },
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
  const [error, setError] = useState<Error | null>(null);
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
      .catch((e: Error) => {
        if (alive) setError(e);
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

  if (error) return <StoryError error={error} />;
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
        <div className="page-frame" data-width="narrow">
          <p className={styles.loading}>Opening the story…</p>
        </div>
      </>
    );
  return (
    <>
      <TopBar source={sourceLabel(model.story)} basePath={basePath} />
      {view === "story" ? (
        <StoryStepper model={model} basePath={basePath} storyId={prefix === "/s" ? id : null} />
      ) : (
        <DiffPage model={model} basePath={basePath} />
      )}
    </>
  );
}

/** Why a story could not be opened, and where to go instead. */
function StoryError({ error }: { error: Error }) {
  const status = error instanceof ApiRequestError ? error.status : 0;
  const code = error instanceof ApiRequestError ? error.error.code : "";
  if (code === "NO_TOKEN")
    return (
      <Message kicker="Reader link needed" title="Open stories through the link himyc prints.">
        Run <Code>pnpm himyc open</Code> to get a fresh link to your library.
      </Message>
    );
  if (status === 401)
    return (
      <Message
        kicker="Reader link expired"
        title="This page’s link is from an earlier launch of himyc."
      >
        Run <Code>pnpm himyc open</Code> for a fresh one.
      </Message>
    );
  if (status === 404 || /^No fixture/.test(error.message))
    return (
      <Message kicker="Not found" title="No story here">
        This story isn&rsquo;t in your library. It may have been deleted, or the link is mistyped.
      </Message>
    );
  const hint = error instanceof ApiRequestError ? error.error.hint : undefined;
  return (
    <Message kicker="Could not open" title="This story could not be opened">
      {hint ? `${error.message} ${hint}` : error.message}
    </Message>
  );
}

/** A page that only says something, in the shared page frame, with ways on. */
function Message({
  kicker,
  title,
  children,
}: {
  kicker: string;
  title: string;
  children: ReactNode;
}) {
  usePageTitle(kicker);
  return (
    <>
      <TopBar />
      <main>
        <Container size="lg" className={styles.message}>
          <Card className={styles.messageCard} padding="xl">
            <PageHeader kicker={kicker} title={title} />
            <p className={styles.text}>{children}</p>
            <Group gap="sm" mt="xl">
              <Button color="indigo.7" component={Link} to="/">
                ← Your stories
              </Button>
              {api.connected ? (
                <Button component={Link} to="/new" variant="default">
                  Browse a repository
                </Button>
              ) : null}
            </Group>
          </Card>
        </Container>
      </main>
    </>
  );
}
