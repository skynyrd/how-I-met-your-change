import {
  type Answer,
  AnswerEvent,
  type ApiError,
  ChangeStory,
  type CommitSummary,
  type CreateStoryRequest,
  DiffBundle,
  type DirListing,
  type DoctorReport,
  type EgressPreview,
  EXPORT_DATA_ID,
  EXPORT_GZIP_TYPE,
  ExportEnvelope,
  type ExportPageList,
  JobEvent,
  type JobInfo,
  type LibraryItem,
  type LocatedChange,
  libraryItem,
  type ModelOption,
  type ModelSettings,
  type QuestionRequest,
  type RepoSummary,
  type SettingsResponse,
  type SourceRef,
} from "@himyc/schema";

export interface StoryPayload {
  story: ChangeStory;
  bundle: DiffBundle;
}

/**
 * A library card. Engine stories and reference stories share the engine's
 * `LibraryItem` shape (both come from `libraryItem()` in @himyc/schema).
 */
export interface StoryListItem extends LibraryItem {
  kind: "fixture" | "story";
  /** What a reference story is there to show. */
  note?: string;
}

/**
 * The UI never calls fetch directly (Epic 02 / Epic 16): stories come from a
 * DataSource — fixtures in development, the local engine API, or (later)
 * data embedded in an exported HTML file.
 */
export interface DataSource {
  list(): Promise<StoryListItem[]>;
  /** A story, or the job still generating it. */
  get(id: string): Promise<StoryPayload | { pendingJob: string }>;
}

/** `GET /api/jobs/:id`: one run, as the run page needs it. */
export interface JobDetail {
  id: string;
  input: string;
  status: JobInfo["status"];
  storyId?: string;
  createdAt: string;
  /** The change as asked for, then as resolved. */
  source?: SourceRef;
  /** "bolt@85b44e2" and its subject, once the change is read. */
  change?: { label: string; subject?: string };
  models?: NonNullable<EgressPreview["models"]>;
  /** Started from the browser, so "Try again" can start it again. */
  retryable?: boolean;
}

export interface ClaudeStatus {
  state: "ok" | "unknown" | "failed" | "expired";
  detail: string;
}

/** What the home page says about a link from an earlier launch (each launch has its own token). */
export const STALE_LINK =
  "This page’s link is from an earlier launch of himyc. Run pnpm himyc open for a fresh one.";

/**
 * An error in the reader's words: a stale link (401) says how to get a fresh
 * one instead of "Missing or wrong access token"; anything else keeps its message.
 */
export function errorText(e: unknown): string {
  if (e instanceof ApiRequestError && e.status === 401 && e.error.code !== "NO_TOKEN")
    return STALE_LINK;
  return e instanceof Error ? e.message : String(e);
}

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly error: ApiError,
  ) {
    super(error.message);
  }
}

const fixtureFiles = import.meta.glob<{ default: unknown }>(
  "../../../../packages/fixtures/data/*.json",
);

export class FixtureDataSource implements DataSource {
  async list(): Promise<StoryListItem[]> {
    const loader = Object.entries(fixtureFiles).find(([p]) => p.endsWith("/index.json"))?.[1];
    if (!loader) return [];
    const index = (await loader()).default as {
      name: string;
      description: string;
      headline: string;
    }[];
    return Promise.all(
      index.map(async (i): Promise<StoryListItem> => {
        const { story, bundle } = await this.get(i.name);
        return {
          ...libraryItem(story, bundle.inventory.stats),
          id: i.name,
          kind: "fixture",
          note: i.description,
        };
      }),
    );
  }

  async get(id: string): Promise<StoryPayload> {
    const loader = Object.entries(fixtureFiles).find(([p]) => p.endsWith(`/${id}.json`))?.[1];
    if (!loader) throw new Error(`No fixture named “${id}”`);
    const raw = (await loader()).default as { story: unknown; bundle: unknown };
    return { story: ChangeStory.parse(raw.story), bundle: DiffBundle.parse(raw.bundle) };
  }
}

/** The local engine (Epic 02 server). The per-launch token arrives in the URL fragment. */
export class ApiDataSource implements DataSource {
  constructor(
    private readonly base = "",
    private readonly token = readToken(),
  ) {}

  /** True when this page was opened by `himyc` (it carries the launch token). */
  get connected(): boolean {
    return !!this.token;
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(`${this.base}${path}`, {
      ...init,
      headers: {
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as ApiError | null;
      throw new ApiRequestError(res.status, body ?? { code: "HTTP", message: `${res.status}` });
    }
    return res;
  }

  async list(): Promise<StoryListItem[]> {
    if (!this.token) return [];
    const items = (await (await this.request("/api/stories")).json()) as LibraryItem[];
    return items.map((s) => ({ ...s, kind: "story" }));
  }

  /** Removes a story (and its saved questions) from the library. */
  async deleteStory(id: string): Promise<void> {
    await this.request(`/api/stories/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  async get(id: string): Promise<StoryPayload | { pendingJob: string }> {
    if (!this.token)
      throw new ApiRequestError(401, {
        code: "NO_TOKEN",
        message: "Open stories through the link himyc prints.",
        hint: "Run `himyc open` to get a fresh link to your library.",
      });
    const res = await this.request(`/api/stories/${encodeURIComponent(id)}`);
    const raw = (await res.json()) as { story?: unknown; bundle?: unknown; jobId?: string };
    if (res.status === 202 && raw.jobId) return { pendingJob: raw.jobId };
    return { story: ChangeStory.parse(raw.story), bundle: DiffBundle.parse(raw.bundle) };
  }

  /** Local checks only (`claude --version`, `claude auth status`, git): no model quota. */
  async doctor(): Promise<DoctorReport> {
    return (await (await this.request("/api/doctor")).json()) as DoctorReport;
  }

  async providerStatus(): Promise<{ ok: boolean; detail: string }> {
    const [p] = (await (await this.request("/api/providers")).json()) as {
      label: string;
      status: { available: boolean; authenticated: boolean | "unknown"; detail: string };
    }[];
    if (!p) return { ok: false, detail: "No model runner configured" };
    return {
      ok: p.status.available && p.status.authenticated !== false,
      detail: p.status.detail,
    };
  }

  async models(): Promise<ModelOption[]> {
    return (await (await this.request("/api/models")).json()) as ModelOption[];
  }

  /** The models every story and question uses (the Settings page). */
  async settings(): Promise<SettingsResponse> {
    return (await (await this.request("/api/settings")).json()) as SettingsResponse;
  }

  async saveSettings(
    change:
      | ModelSettings
      | { models?: ModelSettings; explainTests?: boolean; exportFolders?: string[] },
  ): Promise<SettingsResponse> {
    // a bare ModelSettings (the models form) or a partial change
    const body =
      "models" in change || "explainTests" in change || "exportFolders" in change
        ? change
        : { models: change };
    return (await (
      await this.request("/api/settings", { method: "PUT", body: JSON.stringify(body) })
    ).json()) as SettingsResponse;
  }

  /** Offline pages in the folders the user watches (Epic 16 D16.7). */
  async pages(): Promise<ExportPageList> {
    if (!this.token) return { folders: [], pages: [] };
    return (await (await this.request("/api/pages")).json()) as ExportPageList;
  }

  /** Opens an exported page in the default browser, as a double-click on the file would. */
  async openPage(id: string): Promise<void> {
    await this.request(`/api/pages/${encodeURIComponent(id)}/open`, { method: "POST" });
  }

  async browse(path?: string): Promise<DirListing> {
    const q = path ? `?path=${encodeURIComponent(path)}` : "";
    return (await (await this.request(`/api/browse${q}`)).json()) as DirListing;
  }

  async repo(path: string): Promise<RepoSummary> {
    return (await (
      await this.request(`/api/repo?path=${encodeURIComponent(path)}`)
    ).json()) as RepoSummary;
  }

  /** The commit a revision names in a repository; fails in plain words when it names none. */
  async rev(path: string, ref: string): Promise<{ sha: string; short: string }> {
    const q = new URLSearchParams({ path, ref });
    return (await (await this.request(`/api/repo/rev?${q}`)).json()) as {
      sha: string;
      short: string;
    };
  }

  async log(path: string, ref = "HEAD", skip = 0): Promise<CommitSummary[]> {
    const q = new URLSearchParams({ path, ref, skip: String(skip), limit: "40" });
    return (await (await this.request(`/api/repo/log?${q}`)).json()) as CommitSummary[];
  }

  async create(req: CreateStoryRequest): Promise<string> {
    const res = await this.request("/api/stories", { method: "POST", body: JSON.stringify(req) });
    return ((await res.json()) as { jobId: string }).jobId;
  }

  /** What the engine knows about a run: when it started, the change it reads, its models. */
  async job(jobId: string): Promise<JobDetail> {
    return (await (await this.request(`/api/jobs/${jobId}`)).json()) as JobDetail;
  }

  /**
   * Starts a browser-started run again (consent is remembered, finished stages
   * come from the cache); `allowLarge` tells a change above the size limit anyway.
   */
  async retry(
    jobId: string,
    opts: { allowLarge?: boolean; cloneLarge?: boolean } = {},
  ): Promise<string> {
    const res = await this.request(`/api/jobs/${jobId}/retry`, {
      method: "POST",
      body: JSON.stringify(opts),
    });
    return ((await res.json()) as { jobId: string }).jobId;
  }

  /** Looks for a GitHub change in a repository on this computer, by its commit ids. */
  async locate(source: SourceRef, folder: string): Promise<LocatedChange> {
    const res = await this.request("/api/locate", {
      method: "POST",
      body: JSON.stringify({ source, folder }),
    });
    return (await res.json()) as LocatedChange;
  }

  /** Forgets a failed run, so its card leaves the library. */
  async dismissJob(jobId: string): Promise<void> {
    await this.request(`/api/jobs/${jobId}`, { method: "DELETE" });
  }

  /**
   * Claude Code as the top bar shows it: ready, not confirmed (a neutral
   * unknown), failing, or no answer at all because this page's link is stale.
   */
  async claudeStatus(): Promise<ClaudeStatus> {
    try {
      const [p] = (await (await this.request("/api/providers")).json()) as {
        status: { available: boolean; authenticated: boolean | "unknown"; detail: string };
      }[];
      if (!p) return { state: "failed", detail: "No model runner configured" };
      const { available, authenticated, detail } = p.status;
      return {
        state:
          !available || authenticated === false
            ? "failed"
            : authenticated === true
              ? "ok"
              : "unknown",
        detail,
      };
    } catch (e) {
      if (e instanceof ApiRequestError && e.status !== 401) throw e;
      return {
        state: "expired",
        detail:
          "This page's link is from an earlier launch of himyc, or himyc has stopped. Run `pnpm himyc open` for a fresh link.",
      };
    }
  }

  async consent(jobId: string, accept: boolean): Promise<void> {
    await this.request(`/api/jobs/${jobId}/consent`, {
      method: "POST",
      body: JSON.stringify({ accept }),
    });
  }

  async cancel(jobId: string): Promise<void> {
    await this.request(`/api/jobs/${jobId}/cancel`, { method: "POST" });
  }

  /**
   * Follows a job's server-sent events. Uses fetch (not EventSource) so the
   * token travels in a header, never in a URL.
   */
  follow(jobId: string, onEvent: (e: JobEvent) => void, signal: AbortSignal): Promise<void> {
    return this.sse(`/api/jobs/${jobId}/events`, JobEvent, onEvent, signal);
  }

  async ask(
    storyId: string,
    req: QuestionRequest,
  ): Promise<{ answerId: string; threadId: string }> {
    const res = await this.request(`/api/stories/${encodeURIComponent(storyId)}/questions`, {
      method: "POST",
      body: JSON.stringify(req),
    });
    return (await res.json()) as { answerId: string; threadId: string };
  }

  async answers(storyId: string): Promise<Answer[]> {
    return (await (
      await this.request(`/api/stories/${encodeURIComponent(storyId)}/questions`)
    ).json()) as Answer[];
  }

  followAnswer(answerId: string, onEvent: (e: AnswerEvent) => void, signal: AbortSignal) {
    return this.sse(`/api/answers/${answerId}/events`, AnswerEvent, onEvent, signal);
  }

  /** A story rendered by the engine for download (Epic 16): Markdown or JSON. */
  async exportFile(storyId: string, format: "md" | "json", opts: { qa: boolean }): Promise<Blob> {
    const q = new URLSearchParams({ format, qa: opts.qa ? "1" : "0" });
    const res = await this.request(`/api/stories/${encodeURIComponent(storyId)}/export?${q}`);
    return res.blob();
  }

  private async sse<T>(
    path: string,
    schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } },
    onEvent: (e: T) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const res = await fetch(`${this.base}${path}`, {
      headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
      signal,
    });
    if (!res.ok || !res.body)
      throw new ApiRequestError(res.status, {
        code: "HTTP",
        message: "The stream could not be followed.",
      });
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += value;
      let i = buf.indexOf("\n\n");
      while (i !== -1) {
        const data = buf
          .slice(0, i)
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trim())
          .join("\n");
        buf = buf.slice(i + 2);
        if (data) {
          const parsed = schema.safeParse(JSON.parse(data));
          if (parsed.success) onEvent(parsed.data);
        }
        i = buf.indexOf("\n\n");
      }
    }
  }
}

function readToken(): string | undefined {
  const m = /token=([\w-]+)/.exec(globalThis.location?.hash ?? "");
  try {
    if (m) {
      // keep it for reloads of this tab only; drop it from the address bar
      sessionStorage.setItem("himyc-token", m[1]!);
      history.replaceState(null, "", location.pathname + location.search);
      return m[1];
    }
    return sessionStorage.getItem("himyc-token") ?? undefined;
  } catch {
    return m?.[1];
  }
}

/** The page's connection to the local engine (one per tab). */
export const api = new ApiDataSource();

// ── static (embedded) data: the exported offline page (Epic 16) ──────────

let offline: ExportEnvelope | null = null;

/** True inside an exported offline page: read-only, no engine. */
export function isOfflinePage(): boolean {
  return offline !== null;
}

/** When this offline page was exported; null in the live reader. */
export function offlineExportedAt(): string | null {
  return offline?.exportedAt ?? null;
}

/** Saved questions about one step in an offline page; null in the live reader. */
export function savedAnswers(stepId: string): Answer[] | null {
  return offline ? offline.answers.filter((a) => a.stepId === stepId) : null;
}

/** The story embedded in an offline page (D16.1): no network, nothing else to list. */
export class StaticDataSource implements DataSource {
  private constructor(readonly envelope: ExportEnvelope) {}

  /** Reads and checks the story data embedded in the page. */
  static async fromDocument(doc: Document = document): Promise<StaticDataSource> {
    const el = doc.getElementById(EXPORT_DATA_ID);
    const text = el?.textContent?.trim();
    if (!el || !text || text === "null") throw new Error("This page has no story in it.");
    let raw: unknown;
    try {
      raw = await decodeExportData(el.getAttribute("type") ?? "", text);
    } catch {
      throw new Error("The story in this file could not be read; the file may be damaged.");
    }
    const parsed = ExportEnvelope.safeParse(raw);
    if (!parsed.success)
      throw new Error(
        "The story in this file is damaged, or was exported by an incompatible version.",
      );
    offline = parsed.data;
    return new StaticDataSource(parsed.data);
  }

  get storyId(): string {
    return this.envelope.story.id;
  }

  async list(): Promise<StoryListItem[]> {
    const { story, bundle } = this.envelope;
    return [{ ...libraryItem(story, bundle.inventory.stats), kind: "story" }];
  }

  async get(id: string): Promise<StoryPayload> {
    if (id !== this.storyId) throw new Error("This file holds a different story.");
    return { story: this.envelope.story, bundle: this.envelope.bundle };
  }
}

/** The embedded data: JSON, or gzipped JSON in base64 for big stories. */
export async function decodeExportData(type: string, text: string): Promise<unknown> {
  if (type !== EXPORT_GZIP_TYPE) return JSON.parse(text);
  const bin = atob(text);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}
