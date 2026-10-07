// @himyc/store — local data directory, stories, stage cache, settings (Epic 02 / 13).
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import {
  ChangeStory,
  DiffBundle,
  LIBRARY_CARD_VERSION,
  type LibraryItem,
  libraryItem,
  type ModelSettings,
} from "@himyc/schema";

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
    writeJson(join(dir, "bundle.json"), bundle);
    writeJson(join(dir, "story.json"), story);
    const stamp = stampOf(join(dir, "story.json"));
    if (stamp)
      this.updateIndex(story.id, { stamp, item: this.indexEntry(story.id, story, bundle) ?? null });
    return dir;
  }

  loadStory(id: string): { story: ChangeStory; bundle: DiffBundle } | undefined {
    const dir = join(this.root, "stories", id);
    const story = readJson(join(dir, "story.json"));
    const bundle = readJson(join(dir, "bundle.json"));
    if (!story || !bundle) return undefined;
    return { story: ChangeStory.parse(story), bundle: DiffBundle.parse(bundle) };
  }

  /**
   * The library, newest first (Epic 16 D16.6). Each card comes from
   * `stories/index.json`; a story the index doesn't know yet (or that changed
   * since) is read once and added, so listing stays fast with many stories.
   */
  listStories(): LibraryItem[] {
    const dir = join(this.root, "stories");
    if (!existsSync(dir)) return [];
    const index = this.readIndex();
    const next: LibraryIndex = { version: INDEX_VERSION, items: {} };
    let changed = false;
    for (const id of readdirSync(dir)) {
      const stamp = stampOf(join(dir, id, "story.json"));
      if (!stamp) continue; // not a story (yet)
      const known = index.items[id];
      if (known && known.stamp === stamp) {
        next.items[id] = known;
        continue;
      }
      changed = true;
      // a story this version can't read is remembered too (null), so it isn't read every time
      next.items[id] = { stamp, item: this.indexEntry(id) ?? null };
    }
    if (changed || Object.keys(index.items).some((id) => !next.items[id])) this.writeIndex(next);
    return Object.values(next.items)
      .flatMap((e) => (e.item ? [e.item] : []))
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  }

  private get indexPath() {
    return join(this.root, "stories", "index.json");
  }

  private readIndex(): LibraryIndex {
    const raw = readJson<LibraryIndex>(this.indexPath);
    return raw?.version === INDEX_VERSION && raw.items
      ? raw
      : { version: INDEX_VERSION, items: {} };
  }

  /** Best effort: losing a race with another himyc process only costs a re-read later. */
  private writeIndex(index: LibraryIndex) {
    try {
      writeJson(this.indexPath, index);
    } catch {}
  }

  /** A story's card, from its files (the diff only for its file and line counts). */
  private indexEntry(
    id: string,
    story?: ChangeStory,
    bundle?: DiffBundle,
  ): LibraryItem | undefined {
    const dir = this.storyDir(id);
    const s = story ?? readJson<ChangeStory>(join(dir, "story.json"));
    if (!s?.provenance || !s.source) return undefined;
    const stats = (bundle ?? readJson<DiffBundle>(join(dir, "bundle.json")))?.inventory?.stats;
    try {
      return { ...libraryItem(s, stats), id };
    } catch {
      return undefined; // not a story this version understands
    }
  }

  private updateIndex(id: string, entry?: LibraryIndex["items"][string]) {
    const index = this.readIndex();
    if (entry) index.items[id] = entry;
    else delete index.items[id];
    this.writeIndex(index);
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
    this.updateIndex(id);
  }

  // ── settings & consent (Epic 13) ──────────────────────────────

  settings(): Settings {
    return { consents: [], ...readJson<Partial<Settings>>(join(this.root, "settings.json")) };
  }

  saveSettings(s: Settings) {
    writeJson(join(this.root, "settings.json"), s);
  }

  /** The models for every story and question; empty: the defaults. */
  modelSettings(): ModelSettings {
    return this.settings().models ?? {};
  }

  saveModelSettings(models: ModelSettings) {
    this.saveSettings({ ...this.settings(), models });
  }

  /** Explain test code in stories? Off unless chosen. */
  explainTests(): boolean {
    return this.settings().explainTests === true;
  }

  saveExplainTests(on: boolean) {
    this.saveSettings({ ...this.settings(), explainTests: on });
  }

  /** Folders whose exported pages the home page lists (Settings, `himyc settings --watch`). */
  exportFolders(): string[] {
    return this.settings().exportFolders ?? [];
  }

  saveExportFolders(folders: string[]) {
    this.saveSettings({ ...this.settings(), exportFolders: folders });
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

/** Cards built by another version of `libraryItem()` are built again. */
const INDEX_VERSION = LIBRARY_CARD_VERSION;

/** Changes whenever the file is rewritten (mtime alone can be coarse on some file systems). */
function stampOf(path: string): string | undefined {
  try {
    const s = statSync(path);
    return s.isFile() ? `${s.mtimeMs}:${s.size}` : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `stories/index.json`: one card per story, valid while its story.json is
 * unchanged (`null` for a story that couldn't be read).
 */
interface LibraryIndex {
  version: number;
  items: Record<string, { stamp: string; item: LibraryItem | null }>;
}

export interface Settings {
  consents: { repo: string; runner: string; at: string }[];
  recentRepos?: string[];
  activeProfile?: string;
  investigation?: { enabled: boolean; maxCalls: number; maxBytes: number };
  /** The models for every story and question (Settings page, `himyc settings`). */
  models?: ModelSettings;
  /** Explain test code in stories (default off). */
  explainTests?: boolean;
  /** Folders whose exported pages the home page lists (absolute paths). */
  exportFolders?: string[];
}
