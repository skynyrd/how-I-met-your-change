import type {
  CommitSummary,
  DirListing,
  RepoSummary,
  SettingsResponse,
  SourceRef,
} from "@himyc/schema";
import {
  Alert,
  Anchor,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  Code,
  Container,
  Group,
  NativeSelect,
  Paper,
  Tabs,
  Text,
  TextInput,
  ThemeIcon,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconArrowUp,
  IconCheck,
  IconChevronRight,
  IconClock,
  IconFolder,
  IconGitBranch,
  IconGitCommit,
  IconSettings,
} from "@tabler/icons-react";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { type ApiDataSource, errorText, type StoryListItem } from "../data/source";
import { TopBar } from "../shell/TopBar";
import { PageHeader } from "../ui/PageHeader";
import { baseName, crumbs, defaultRange, rel, toldCommits } from "./browse";
import { modelsSummary } from "./ModelPicker";
import styles from "./NewStory.module.css";

type Tab = "commits" | "branches" | "range";
type Selection =
  | { kind: "commit"; sha: string; short: string; subject: string }
  | { kind: "branch"; name: string; base: string }
  | { kind: "range"; base: string; head: string; mergeBase: boolean };

/** Whether the range's two ends name two different commits. */
type RangeCheck = { state: "checking" } | { state: "ok" } | { state: "bad"; reason: string };

const TABS: [Tab, string][] = [
  ["commits", "A commit"],
  ["branches", "A branch"],
  ["range", "A range"],
];

/** Start a story by browsing a local repository: pick a commit, a branch or a range. */
export function NewStoryPage({ api }: { api: ApiDataSource }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const startPath = params.get("path") ?? undefined;
  const [listing, setListing] = useState<DirListing | null>(null);
  const [pathInput, setPathInput] = useState("");
  const [repo, setRepo] = useState<RepoSummary | null>(null);
  const [tab, setTab] = useState<Tab>("commits");
  const [branchRef, setBranchRef] = useState<string>("HEAD");
  const [commits, setCommits] = useState<CommitSummary[]>([]);
  const [more, setMore] = useState(true);
  // one selection per tab: switching tabs never carries a pick over
  const [picked, setPicked] = useState<{ commits?: Selection; branches?: Selection }>({});
  const [range, setRange] = useState({ base: "", head: "", mergeBase: true });
  const [rangeCheck, setRangeCheck] = useState<RangeCheck>({ state: "checking" });
  // the models come from Settings: one choice for every story
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [investigation, setInvestigation] = useState(true);
  const [told, setTold] = useState<StoryListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const goRef = useRef<HTMLDivElement>(null);
  const [goInView, setGoInView] = useState(true);

  useEffect(() => {
    document.title = "New story — How I Met Your Change";
  }, []);

  const chooseRepo = useCallback(
    (path: string) => {
      setError(null);
      setPicked({});
      api
        .repo(path)
        .then((r) => {
          setRepo(r);
          setBranchRef(r.branch ?? "HEAD");
          setRange(defaultRange(r));
        })
        .catch((e: unknown) => setError(errorText(e)));
    },
    [api],
  );

  const open = useCallback(
    (path?: string, enterRepo = false) => {
      setError(null);
      api
        .browse(path)
        .then((l) => {
          setListing(l);
          setPathInput(l.path);
          if (enterRepo && l.isRepo) chooseRepo(l.path);
        })
        .catch((e: unknown) => setError(errorText(e)));
    },
    [api, chooseRepo],
  );
  // `/new?path=…`: open there (a repository opens straight at its history)
  useEffect(() => {
    if (api.connected) open(startPath, !!startPath);
  }, [api, open, startPath]);

  useEffect(() => {
    if (!api.connected) return;
    api.settings().then(setSettings, () => setSettings(null));
  }, [api]);

  useEffect(() => {
    if (!repo) return;
    let alive = true;
    api.list().then(
      (items) => alive && setTold(items),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [api, repo]);
  const toldBySha = useMemo(() => (repo ? toldCommits(told, repo.root) : new Map()), [told, repo]);

  useEffect(() => {
    if (!repo) return;
    setCommits([]);
    setMore(true);
    api
      .log(repo.root, branchRef)
      .then((c) => {
        setCommits(c);
        setMore(c.length >= 40);
      })
      .catch((e: unknown) => setError(errorText(e)));
  }, [api, repo, branchRef]);

  // the range is read live from its two fields; it is checked as it is typed
  useEffect(() => {
    if (!repo) return;
    const base = range.base.trim();
    const head = range.head.trim();
    if (!base || !head) {
      setRangeCheck({ state: "bad", reason: "Fill in both ends of the range." });
      return;
    }
    if (base === head) {
      setRangeCheck({
        state: "bad",
        reason: `From and to are both “${base}”: pick two different points.`,
      });
      return;
    }
    setRangeCheck({ state: "checking" });
    let alive = true;
    const t = setTimeout(() => {
      Promise.all([api.rev(repo.root, base), api.rev(repo.root, head)]).then(
        ([b, h]) => {
          if (!alive) return;
          setRangeCheck(
            b.sha === h.sha
              ? {
                  state: "bad",
                  reason: `“${base}” and “${head}” are the same commit (${b.short}): nothing changed between them.`,
                }
              : { state: "ok" },
          );
        },
        (e: unknown) => alive && setRangeCheck({ state: "bad", reason: errorText(e) }),
      );
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [api, repo, range.base, range.head]);

  const loadMore = () => {
    if (!repo) return;
    api
      .log(repo.root, branchRef, commits.length)
      .then((c) => {
        setCommits((prev) => [...prev, ...c]);
        setMore(c.length >= 40);
      })
      .catch((e: unknown) => setError(errorText(e)));
  };

  const selection: Selection | undefined =
    tab === "range"
      ? range.base.trim() && range.head.trim()
        ? {
            kind: "range",
            base: range.base.trim(),
            head: range.head.trim(),
            mergeBase: range.mergeBase,
          }
        : undefined
      : picked[tab];

  const chosen = ((): { ref: SourceRef; label: string } | null => {
    if (!repo || !selection) return null;
    if (selection.kind === "commit")
      return {
        ref: { kind: "local-commit", repoPath: repo.root, rev: selection.sha },
        label: `${repo.name}@${selection.short} · ${selection.subject}`,
      };
    if (selection.kind === "branch")
      return {
        ref: {
          kind: "local-range",
          repoPath: repo.root,
          base: selection.base,
          head: selection.name,
          mergeBase: true,
        },
        label: `${repo.name} ${selection.base}...${selection.name}`,
      };
    return {
      ref: {
        kind: "local-range",
        repoPath: repo.root,
        base: selection.base,
        head: selection.head,
        mergeBase: selection.mergeBase,
      },
      label: `${repo.name} ${selection.base}${selection.mergeBase ? "..." : ".."}${selection.head}`,
    };
  })();
  /** Why "Tell the story" can't be pressed yet, if it can't. */
  const blocked =
    chosen && tab === "range"
      ? rangeCheck.state === "bad"
        ? rangeCheck.reason
        : rangeCheck.state === "checking"
          ? "Checking the range…"
          : null
      : null;

  // the slim bar shows while the step-3 button is out of view
  const hasChoice = !!chosen;
  useEffect(() => {
    const el = goRef.current;
    if (!hasChoice || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setGoInView(!!e?.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, [hasChoice]);

  const start = async () => {
    if (!chosen || blocked) return;
    setBusy(true);
    setError(null);
    try {
      const jobId = await api.create({
        input: chosen.label,
        source: chosen.ref,
        investigation,
      });
      navigate(`/run/${jobId}`, { state: { input: chosen.label } });
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const goPath = (e: FormEvent) => {
    e.preventDefault();
    open(pathInput, true);
  };

  const pick = (t: "commits" | "branches", s: Selection) => setPicked((p) => ({ ...p, [t]: s }));

  const modelsText = settings ? modelsSummary(settings.effective) : "";

  const showBar = hasChoice && !goInView;
  const unpick = () => {
    setRepo(null);
    setPicked({});
    if (!listing) open(startPath);
  };

  return (
    <>
      <TopBar />
      <main className={styles.page} data-bar={showBar || undefined}>
        <Container size="lg" className={styles.container}>
          <PageHeader
            kicker="New story"
            title="Which change should we read?"
            description="Pick a repository, then a commit, a branch or a range. The story is told by your own Claude Code."
          />
          {!api.connected ? (
            <Alert color="gray" mb="lg" title="Not connected">
              Open this page through the link himyc prints.
            </Alert>
          ) : null}
          {error ? (
            <Alert
              color="red"
              mb="lg"
              icon={<IconAlertTriangle size={18} stroke={1.8} />}
              className={styles.alert}
            >
              {error}
            </Alert>
          ) : null}

          <div className={styles.columns}>
            {/* 1 · repository */}
            <Card component="section" aria-labelledby="step-repo" className={styles.repoCard}>
              <StepTitle n={1} id="step-repo">
                Repository
              </StepTitle>
              {repo ? (
                <>
                  <Paper className={styles.chosenRepo} p="sm">
                    <ThemeIcon variant="light" size={36} radius="md">
                      <IconGitBranch size={18} stroke={1.8} />
                    </ThemeIcon>
                    <div className={styles.chosenText}>
                      <Text fw={600} className={styles.ellipsis}>
                        {repo.name}
                      </Text>
                      <span className={styles.rowPath} title={repo.root}>
                        <bdo dir="ltr">{repo.root}</bdo>
                      </span>
                      {repo.branch ? (
                        <Badge color="gray" variant="light" mt={6} className={styles.branchBadge}>
                          on {repo.branch}
                        </Badge>
                      ) : null}
                    </div>
                    <Button variant="default" size="xs" onClick={unpick} className={styles.change}>
                      Change
                    </Button>
                  </Paper>
                  <RecentList
                    recent={(listing?.recent ?? []).filter((r) => r !== repo.root)}
                    onPick={chooseRepo}
                    title="Other recent repositories"
                  />
                </>
              ) : (
                <>
                  <form className={styles.pathForm} onSubmit={goPath}>
                    <TextInput
                      id="repo-path"
                      label="Folder"
                      className={styles.pathInput}
                      classNames={{ input: styles.mono }}
                      value={pathInput}
                      onChange={(e) => setPathInput(e.currentTarget.value)}
                      spellCheck={false}
                      autoComplete="off"
                    />
                    <Button type="submit" variant="default">
                      Open
                    </Button>
                  </form>
                  <RecentList recent={listing?.recent ?? []} onPick={chooseRepo} title="Recent" />
                  {listing ? (
                    <div className={styles.browser}>
                      <nav aria-label="Path">
                        <Breadcrumbs
                          separator={<IconChevronRight size={12} stroke={2} aria-hidden />}
                          separatorMargin={2}
                          className={styles.crumbs}
                        >
                          {crumbs(listing.path).map((c, i, all) =>
                            i === all.length - 1 ? (
                              <span
                                key={c.path}
                                className={styles.crumbHere}
                                aria-current="location"
                              >
                                {c.name}
                              </span>
                            ) : (
                              <button
                                key={c.path}
                                type="button"
                                className={styles.crumb}
                                onClick={() => open(c.path)}
                              >
                                {c.name}
                              </button>
                            ),
                          )}
                        </Breadcrumbs>
                      </nav>
                      {listing.isRepo ? (
                        <Alert
                          color="indigo"
                          variant="light"
                          p="xs"
                          className={styles.thisRepo}
                          role="note"
                          icon={<IconGitBranch size={16} stroke={1.8} />}
                        >
                          <span>This folder is a git repository.</span>
                          <Button
                            color="indigo.7"
                            size="compact-sm"
                            onClick={() => chooseRepo(listing.path)}
                          >
                            Use it
                          </Button>
                        </Alert>
                      ) : null}
                      <ul className={styles.list} aria-label="Folders">
                        {listing.parent ? (
                          <li>
                            <button
                              type="button"
                              className={styles.row}
                              onClick={() => open(listing.parent!)}
                            >
                              <IconArrowUp
                                size={16}
                                stroke={1.8}
                                className={styles.rowIcon}
                                aria-hidden
                              />
                              <span className={styles.rowName}>
                                ..<span className="visually-hidden"> (parent folder)</span>
                              </span>
                            </button>
                          </li>
                        ) : null}
                        {listing.entries.map((d) => (
                          <li key={d.path} data-repo={d.isRepo || undefined}>
                            <button
                              type="button"
                              className={styles.row}
                              onClick={() => (d.isRepo ? chooseRepo(d.path) : open(d.path))}
                            >
                              {d.isRepo ? (
                                <IconGitBranch
                                  size={16}
                                  stroke={1.8}
                                  className={styles.rowIconRepo}
                                  aria-hidden
                                />
                              ) : (
                                <IconFolder
                                  size={16}
                                  stroke={1.8}
                                  className={styles.rowIcon}
                                  aria-hidden
                                />
                              )}
                              <span className={styles.rowName}>{d.name}</span>
                              {d.isRepo ? (
                                <Badge size="xs" variant="light" className={styles.rowBadge}>
                                  git
                                </Badge>
                              ) : (
                                <IconChevronRight
                                  size={14}
                                  stroke={1.8}
                                  className={styles.rowChevron}
                                  aria-hidden
                                />
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                      {listing.entries.length ? null : (
                        <Text size="sm" c="dimmed" className={styles.empty}>
                          No folders here. Hidden folders (their names start with a dot) and{" "}
                          <Code>node_modules</Code> aren&rsquo;t listed; type a path above to open
                          one.
                        </Text>
                      )}
                    </div>
                  ) : null}
                </>
              )}
            </Card>

            {/* 2 · the change */}
            <Card component="section" aria-labelledby="step-change" className={styles.changeCard}>
              <StepTitle n={2} id="step-change">
                Change
              </StepTitle>
              {repo ? (
                <Tabs
                  value={tab}
                  onChange={(v) => v && setTab(v as Tab)}
                  keepMounted={false}
                  className={styles.tabs}
                >
                  <Tabs.List aria-label="Kind of change">
                    {TABS.map(([t, label]) => (
                      <Tabs.Tab key={t} value={t}>
                        {label}
                      </Tabs.Tab>
                    ))}
                  </Tabs.List>

                  <Tabs.Panel value="commits" pt="md">
                    <Group justify="space-between" align="center" mb="sm" gap="sm">
                      <Text size="sm" c="dimmed">
                        Newest first
                      </Text>
                      <NativeSelect
                        size="xs"
                        label="History of"
                        className={styles.history}
                        value={branchRef}
                        onChange={(e) => setBranchRef(e.currentTarget.value)}
                        data={["HEAD", ...repo.branches.map((b) => b.name)]}
                      />
                    </Group>
                    <ul className={styles.list} aria-label="Commits">
                      {commits.map((c) => {
                        const story = toldBySha.get(c.sha.slice(0, 7));
                        const on =
                          picked.commits?.kind === "commit" && picked.commits.sha === c.sha;
                        return (
                          <li
                            key={c.sha}
                            className={styles.item}
                            data-told={story ? true : undefined}
                          >
                            <button
                              type="button"
                              className={styles.row}
                              aria-pressed={on}
                              onClick={() =>
                                pick("commits", {
                                  kind: "commit",
                                  sha: c.sha,
                                  short: c.short,
                                  subject: c.subject,
                                })
                              }
                            >
                              <code className={styles.sha}>{c.short}</code>
                              <span className={styles.rowMain}>
                                <span className={styles.subject}>{c.subject}</span>
                                <span className={styles.meta}>
                                  {c.author} · {rel(c.date)}
                                  {c.parents > 1 ? " · merge" : ""}
                                </span>
                              </span>
                              {on ? (
                                <IconCheck
                                  size={16}
                                  stroke={2.2}
                                  className={styles.check}
                                  aria-hidden
                                />
                              ) : null}
                            </button>
                            {story ? (
                              <Anchor
                                component={Link}
                                to={`/s/${encodeURIComponent(story.id)}`}
                                className={styles.told}
                                aria-label={`Told already: open the story of ${c.short}`}
                              >
                                Told · Open story →
                              </Anchor>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                    {more && commits.length ? (
                      <Button variant="subtle" color="gray" mt="sm" onClick={loadMore}>
                        Older commits
                      </Button>
                    ) : null}
                  </Tabs.Panel>

                  <Tabs.Panel value="branches" pt="md">
                    {repo.branches.some((b) => b.name !== repo.defaultBranch) ? (
                      <ul className={styles.list} aria-label="Branches">
                        {repo.branches
                          .filter((b) => b.name !== repo.defaultBranch)
                          .map((b) => {
                            const on =
                              picked.branches?.kind === "branch" && picked.branches.name === b.name;
                            return (
                              <li key={b.name} className={styles.item}>
                                <button
                                  type="button"
                                  className={styles.row}
                                  aria-pressed={on}
                                  disabled={!repo.defaultBranch}
                                  onClick={() =>
                                    pick("branches", {
                                      kind: "branch",
                                      name: b.name,
                                      base: repo.defaultBranch!,
                                    })
                                  }
                                >
                                  <IconGitBranch
                                    size={16}
                                    stroke={1.8}
                                    className={styles.rowIcon}
                                    aria-hidden
                                  />
                                  <span className={styles.rowMain}>
                                    <code className={styles.branchName}>{b.name}</code>
                                    <span className={styles.subject}>{b.subject}</span>
                                    <span className={styles.meta}>
                                      everything since it left{" "}
                                      {repo.defaultBranch ?? "the default branch"} · {rel(b.date)}
                                    </span>
                                  </span>
                                  {on ? (
                                    <IconCheck
                                      size={16}
                                      stroke={2.2}
                                      className={styles.check}
                                      aria-hidden
                                    />
                                  ) : null}
                                </button>
                              </li>
                            );
                          })}
                      </ul>
                    ) : (
                      <Text size="sm" c="dimmed" className={styles.empty}>
                        No other branches. Pick a commit, or compare two points as a range.
                      </Text>
                    )}
                  </Tabs.Panel>

                  <Tabs.Panel value="range" pt="md">
                    <div className={styles.rangeForm}>
                      <TextInput
                        label="From"
                        classNames={{ input: styles.mono }}
                        value={range.base}
                        onChange={(e) => setRange({ ...range, base: e.currentTarget.value })}
                        spellCheck={false}
                        autoComplete="off"
                        aria-describedby={chosen ? "go-reason" : undefined}
                      />
                      <TextInput
                        label="To"
                        classNames={{ input: styles.mono }}
                        value={range.head}
                        onChange={(e) => setRange({ ...range, head: e.currentTarget.value })}
                        spellCheck={false}
                        autoComplete="off"
                        aria-describedby={chosen ? "go-reason" : undefined}
                      />
                    </div>
                    <Checkbox
                      mt="md"
                      checked={range.mergeBase}
                      onChange={(e) => setRange({ ...range, mergeBase: e.currentTarget.checked })}
                      label="From their merge base, like a pull request"
                    />
                  </Tabs.Panel>
                </Tabs>
              ) : (
                <div className={styles.placeholder}>
                  <ThemeIcon variant="light" color="gray" size={40} radius="md">
                    <IconGitCommit size={20} stroke={1.8} />
                  </ThemeIcon>
                  <Text fw={600}>No repository yet</Text>
                  <Text size="sm" c="dimmed" maw="26rem">
                    Open a repository first to see its commits, its branches, or to compare two
                    points as a range.
                  </Text>
                </div>
              )}
            </Card>
          </div>

          {/* 3 · models and start */}
          {chosen ? (
            <Card component="section" aria-labelledby="step-go" className={styles.goCard}>
              <StepTitle n={3} id="step-go">
                Tell the story
              </StepTitle>
              <div className={styles.goBody}>
                <div className={styles.goFacts}>
                  <Code className={styles.pick}>{chosen.label}</Code>
                  {settings ? (
                    <Text size="sm" c="dimmed" className={styles.modelsLine}>
                      <span>{modelsText}</span>{" "}
                      <Anchor component={Link} to="/settings" size="sm" underline="always">
                        Change in Settings
                      </Anchor>
                    </Text>
                  ) : null}
                  <Checkbox
                    checked={investigation}
                    onChange={(e) => setInvestigation(e.currentTarget.checked)}
                    label="Let Claude read other files in the repository for context (read-only)"
                  />
                </div>
                <div className={styles.go} ref={goRef}>
                  <Button
                    color="indigo.7"
                    size="md"
                    onClick={start}
                    disabled={!!blocked}
                    loading={busy}
                    aria-describedby={blocked ? "go-reason" : undefined}
                  >
                    Tell the story →
                  </Button>
                  {/* why it can't be told yet, next to the button (and read out as it changes) */}
                  <span id="go-reason" className={styles.reason} aria-live="polite">
                    {blocked ?? ""}
                  </span>
                </div>
              </div>
            </Card>
          ) : null}
        </Container>
      </main>

      {showBar && chosen ? (
        <aside className={styles.bar} aria-label="The change you picked">
          <Paper shadow="lg" withBorder className={styles.barInner}>
            <IconGitCommit size={18} stroke={1.8} className={styles.barIcon} aria-hidden />
            <div className={styles.barWhat}>
              <code className={styles.barLabel} title={chosen.label}>
                {chosen.label}
              </code>
              <span className={styles.barModels}>{blocked ?? modelsText}</span>
            </div>
            <div className={styles.barActions}>
              <Button
                component={Link}
                to="/settings"
                variant="subtle"
                color="gray"
                leftSection={<IconSettings size={16} stroke={1.8} />}
              >
                Settings
              </Button>
              <Button
                color="indigo.7"
                onClick={start}
                disabled={!!blocked}
                loading={busy}
                title={blocked ?? undefined}
              >
                Tell the story →
              </Button>
            </div>
          </Paper>
        </aside>
      ) : null}
    </>
  );
}

/** A card's title with its step number: "1 Repository". */
function StepTitle({ n, id, children }: { n: number; id: string; children: ReactNode }) {
  return (
    <h2 id={id} className={styles.stepTitle}>
      <span className={styles.num} aria-hidden>
        {n}
      </span>
      {children}
    </h2>
  );
}

/** Recently used repositories: one click opens one at its history. */
function RecentList({
  recent,
  onPick,
  title,
}: {
  recent: string[];
  onPick: (path: string) => void;
  title: string;
}) {
  if (!recent.length) return null;
  return (
    <div className={styles.recent}>
      <Text size="xs" fw={600} c="dimmed" className={styles.listTitle}>
        <IconClock size={14} stroke={1.8} aria-hidden /> {title}
      </Text>
      <ul className={styles.list} aria-label={title}>
        {recent.map((r) => (
          <li key={r}>
            <button type="button" className={styles.row} onClick={() => onPick(r)} title={r}>
              <IconGitBranch size={16} stroke={1.8} className={styles.rowIconRepo} aria-hidden />
              <span className={styles.rowMain}>
                <span className={styles.rowName}>{baseName(r)}</span>
                <span className={styles.rowPath}>
                  <bdo dir="ltr">{r}</bdo>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
