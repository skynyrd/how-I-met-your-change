// @himyc/store — local data directory, stories, stage cache, settings (Epic 02 / 13).
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import { ChangeStory, DiffBundle, describeSource } from "@himyc/schema";

/** Platform data directory (XDG / macOS / Windows), overridable via HIMYC_DATA_DIR. */
export function dataDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  if (env.HIMYC_DATA_DIR) return env.HIMYC_DATA_DIR;
  const home = env.HOME ?? env.USERPROFILE ?? homedir();
  if (platform === "darwin")
    return posix.join(home, "Library", "Application Support", "how-i-met-your-change");
  if (platform === "win32")
    return win32.join(
      env.APPDATA ?? win32.join(home, "AppData", "Roaming"),
      "how-i-met-your-change",
    );
  return posix.join(
    env.XDG_DATA_HOME ?? posix.join(home, ".local", "share"),
    "how-i-met-your-change",
  );
}

/** Atomic JSON write (write-temp + rename), private permissions (Epic 13). */
export function writeJson(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  renameSync(tmp, path);
}

export function readJson<T = unknown>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return undefined;
  }
}

export class Store {
  constructor(readonly root: string = dataDir()) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    try {
      chmodSync(root, 0o700);
    } catch {}
  }

  get reposDir() {
    return join(this.root, "repos");
  }

  /** Content-addressed stage cache shared by all stories (keys are hashes). */
  stageCache() {
    const dir = join(this.root, "stages");
    return {
      get: async (key: string) => readJson(join(dir, key.slice(0, 2), `${key}.json`)),
      set: async (key: string, value: unknown) =>
        writeJson(join(dir, key.slice(0, 2), `${key}.json`), value),
    };
  }

  storyDir(id: string): string {
    return join(this.root, "stories", id);
  }

  saveStory(story: ChangeStory, bundle: DiffBundle): string {
    const dir = this.storyDir(story.id);
    writeJson(join(dir, "story.json"), story);
    writeJson(join(dir, "bundle.json"), bundle);
    return dir;
  }

  loadStory(id: string): { story: ChangeStory; bundle: DiffBundle } | undefined {
    const dir = join(this.root, "stories", id);
    const story = readJson(join(dir, "story.json"));
    const bundle = readJson(join(dir, "bundle.json"));
    if (!story || !bundle) return undefined;
    return { story: ChangeStory.parse(story), bundle: DiffBundle.parse(bundle) };
  }

  listStories(): {
    id: string;
    title: string;
    source: string;
    generatedAt: string;
    status: string;
  }[] {
    const dir = join(this.root, "stories");
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .map((id) => {
        const s = readJson<ChangeStory>(join(dir, id, "story.json"));
        return s
          ? {
              id,
              title: s.headline,
              source: describeSource(s.source),
              generatedAt: s.provenance.generatedAt,
              status: s.status,
            }
          : undefined;
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  }

  /** Questions and answers about a story (Epic 12), oldest first. */
  answers<T = unknown>(storyId: string): T[] {
    return readJson<T[]>(join(this.storyDir(storyId), "questions.json")) ?? [];
  }

  saveAnswer(storyId: string, answer: { id: string }) {
    const all = this.answers<{ id: string }>(storyId).filter((a) => a.id !== answer.id);
    writeJson(join(this.storyDir(storyId), "questions.json"), [...all, answer]);
  }

  deleteStory(id: string) {
    rmSync(join(this.root, "stories", id), { recursive: true, force: true });
  }

  // ── settings & consent (Epic 13) ──────────────────────────────

  settings(): Settings {
    return { consents: [], ...readJson<Partial<Settings>>(join(this.root, "settings.json")) };
  }

  saveSettings(s: Settings) {
    writeJson(join(this.root, "settings.json"), s);
  }

  /** Local repositories stories were made from, newest first (for the repository browser). */
  recentRepos(): string[] {
    return this.settings().recentRepos ?? [];
  }

  addRecentRepo(path: string) {
    const s = this.settings();
    s.recentRepos = [path, ...(s.recentRepos ?? []).filter((p) => p !== path)].slice(0, 12);
    this.saveSettings(s);
  }

  hasConsent(repo: string, runner: string): boolean {
    return this.settings().consents.some((c) => c.repo === repo && c.runner === runner);
  }

  recordConsent(repo: string, runner: string) {
    const s = this.settings();
    if (!s.consents.some((c) => c.repo === repo && c.runner === runner))
      s.consents.push({ repo, runner, at: new Date().toISOString() });
    this.saveSettings(s);
  }
}

export interface Settings {
  consents: { repo: string; runner: string; at: string }[];
  recentRepos?: string[];
  activeProfile?: string;
  investigation?: { enabled: boolean; maxCalls: number; maxBytes: number };
}
