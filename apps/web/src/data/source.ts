import { ChangeStory, DiffBundle } from "@himyc/schema";

export interface StoryPayload {
  story: ChangeStory;
  bundle: DiffBundle;
}

export interface StoryListItem {
  id: string;
  title: string;
  subtitle: string;
  kind: "fixture" | "story";
}

/**
 * The UI never calls fetch directly (Epic 02 / Epic 16): stories come from a
 * DataSource — fixtures in development, the local engine API, or (later)
 * data embedded in an exported HTML file.
 */
export interface DataSource {
  list(): Promise<StoryListItem[]>;
  get(id: string): Promise<StoryPayload>;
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
    return index.map((i) => ({
      id: i.name,
      title: i.headline,
      subtitle: i.description,
      kind: "fixture",
    }));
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

  private async json<T>(path: string): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text().catch(() => "")}`);
    return (await res.json()) as T;
  }

  async list(): Promise<StoryListItem[]> {
    const items = await this.json<{ id: string; title: string; source: string }[]>("/api/stories");
    return items.map((s) => ({ id: s.id, title: s.title, subtitle: s.source, kind: "story" }));
  }

  async get(id: string): Promise<StoryPayload> {
    const raw = await this.json<{ story: unknown; bundle: unknown }>(
      `/api/stories/${encodeURIComponent(id)}`,
    );
    return { story: ChangeStory.parse(raw.story), bundle: DiffBundle.parse(raw.bundle) };
  }
}

function readToken(): string | undefined {
  const m = /token=([\w-]+)/.exec(globalThis.location?.hash ?? "");
  if (m) {
    sessionStorage.setItem("himyc-token", m[1]!);
    history.replaceState(null, "", location.pathname + location.search);
    return m[1];
  }
  try {
    return sessionStorage.getItem("himyc-token") ?? undefined;
  } catch {
    return undefined;
  }
}
