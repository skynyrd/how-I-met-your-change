// @himyc/store — local data directory, stories, stage cache, settings (Epic 02 / 13).
import {
  accessSync,
  chmodSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from "node:path";
import {
  ChangeStory,
  checkExportName,
  DEFAULT_EXPORT_NAME,
  DiffBundle,
  EngineError,
  LIBRARY_CARD_VERSION,
  type LibraryItem,
  libraryItem,
  type ModelSettings,
  type StoriesFolder,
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

  /** The folder stories are saved in when Settings choose none. */
  get defaultStoriesDir() {
    return join(this.root, "stories");
  }

  /** Where stories are saved: the folder chosen in Settings, else `<data dir>/stories`. */
  get storiesDir(): string {
    const chosen = this.settings().storiesDir;
    return chosen && isAbsolute(chosen) ? chosen : this.defaultStoriesDir;
  }

  storyDir(id: string): string {
    return join(this.storiesDir, id);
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
    const dir = this.storyDir(id);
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
    const dir = this.storiesDir;
    let ids: string[];
    try {
      ids = readdirSync(dir);
    } catch {
      return []; // no folder yet, or one that has gone
    }
    const index = this.readIndex();
    const next: LibraryIndex = { version: INDEX_VERSION, items: {} };
    let changed = false;
    for (const id of ids) {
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
    return join(this.storiesDir, "index.json");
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
    const dir = this.storyDir(id);
    // only ever a story's own folder: the stories folder can be one the person chose
    if (isFile(join(dir, "story.json"))) rmSync(dir, { recursive: true, force: true });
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

  /** The file name template of an export (Settings); today's names unless one is chosen. */
  exportName(): string {
    const chosen = this.settings().exportName;
    return chosen && !checkExportName(chosen) ? chosen : DEFAULT_EXPORT_NAME;
  }

  /** `null`, or the default itself, goes back to the default. Throws when the template can't be used. */
  saveExportName(template: string | null) {
    const s = this.settings();
    const chosen = template?.trim();
    if (chosen === undefined || chosen === DEFAULT_EXPORT_NAME) delete s.exportName;
    else {
      const problem = checkExportName(chosen);
      if (problem) throw new EngineError("INPUT_INVALID", problem);
      s.exportName = chosen;
    }
    this.saveSettings(s);
  }

  // ── where stories are kept ────────────────────────────────────

  /** What Settings show: the folder in use, and whether it can be used now. */
  storiesFolder(): StoriesFolder {
    const path = this.storiesDir;
    const chosen = path !== this.defaultStoriesDir;
    return {
      path,
      defaultPath: this.defaultStoriesDir,
      chosen,
      usable: !chosen || isWritableFolder(path),
      stories: countStories(path),
    };
  }

  /**
   * Proves the stories folder can be written to (and makes it), so a story
   * isn't told for minutes and then lost. Throws STORE_UNAVAILABLE.
   */
  ensureStoriesDir() {
    ensureFolder(this.storiesDir);
  }

  /**
   * Saves stories in this folder from now on (`null`: the default one again).
   * The folder is made when it isn't there. With `move` (the default), the
   * stories saved so far go along; a story the new folder already has stays
   * where it was (`left`). Throws an EngineError that says what is wrong.
   */
  useStoriesDir(
    folder: string | null,
    opts: { move?: boolean } = {},
  ): { moved: number; left: number } {
    const from = this.storiesDir;
    const to = folder === null ? this.defaultStoriesDir : resolveFolder(folder);
    if (isInside(to, from) || isInside(from, to))
      throw new EngineError(
        "INPUT_INVALID",
        isInside(to, from)
          ? `${to} is inside the folder in use (${from})`
          : `${to} holds the folder in use (${from})`,
        { hint: "Choose a folder beside the current one." },
      );
    ensureFolder(to);
    const same = real(from) === real(to);
    const result = same || opts.move === false ? { moved: 0, left: 0 } : moveStories(from, to);
    const s = this.settings();
    if (to === this.defaultStoriesDir) delete s.storiesDir;
    else s.storiesDir = to;
    this.saveSettings(s);
    return result;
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

/** A folder as typed: `~` is the home folder, and it has to be a full path. */
export function resolveFolder(input: string, home: string = homedir()): string {
  const typed = input.trim();
  const path = typed.replace(/^~(?=$|[\\/])/, home);
  if (!path) throw new EngineError("INPUT_INVALID", "Write the path of a folder");
  if (!isAbsolute(path))
    throw new EngineError("INPUT_INVALID", `“${typed}” is not a full path`, {
      hint: "Start with / or ~ (on Windows, with a drive such as C:\\).",
    });
  return resolve(path);
}

/** Is `child` a folder below `parent` (not the same one)? */
function isInside(child: string, parent: string): boolean {
  const path = relative(parent, child);
  return path !== "" && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/** The folder behind symbolic links and letter case, when it exists. */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

/** Why a file system call failed, for someone who isn't reading error codes. */
function why(e: unknown): string {
  switch ((e as NodeJS.ErrnoException).code) {
    case "EACCES":
    case "EPERM":
      return "You have no permission to write there.";
    case "ENOENT":
      return "A folder on the way is missing and can't be made.";
    case "ENOTDIR":
      return "A part of that path is a file, not a folder.";
    case "EROFS":
      return "That disk is read-only.";
    case "ENOSPC":
      return "That disk is full.";
    default:
      return (e as Error).message;
  }
}

/** Makes the folder when needed, then proves a file can be written in it. */
function ensureFolder(dir: string) {
  try {
    if (statSync(dir, { throwIfNoEntry: false })?.isFile())
      throw new EngineError("INPUT_INVALID", `${dir} is a file, not a folder`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const probe = join(dir, `.himyc-write-test-${process.pid}`);
    writeFileSync(probe, "");
    rmSync(probe, { force: true });
  } catch (e) {
    if (e instanceof EngineError) throw e;
    throw new EngineError("STORE_UNAVAILABLE", `himyc can't save stories in ${dir}`, {
      hint: why(e),
      cause: e,
    });
  }
}

function isWritableFolder(dir: string): boolean {
  try {
    if (!statSync(dir).isDirectory()) return false;
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Is there a file at this path? Never throws: a folder that has gone holds no story. */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

const isStoryDir = (dir: string, id: string) => isFile(join(dir, id, "story.json"));

function countStories(dir: string): number {
  try {
    return readdirSync(dir).filter((id) => isStoryDir(dir, id)).length;
  } catch {
    return 0;
  }
}

/** A folder moves by rename; to another disk it is copied, then removed. */
function moveDir(from: string, to: string) {
  try {
    renameSync(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    try {
      cpSync(from, to, { recursive: true, errorOnExist: true });
    } catch (copyError) {
      rmSync(to, { recursive: true, force: true }); // never leave half a story
      throw copyError;
    }
    rmSync(from, { recursive: true, force: true });
  }
}

/**
 * Moves every story of one folder to another. A story the other folder has
 * already stays (`left`): nothing is overwritten.
 */
function moveStories(from: string, to: string): { moved: number; left: number } {
  let moved = 0;
  let left = 0;
  let ids: string[];
  try {
    ids = readdirSync(from);
  } catch {
    return { moved, left }; // no folder yet, or one that has gone: nothing to take along
  }
  for (const id of ids) {
    if (!isStoryDir(from, id)) continue;
    if (existsSync(join(to, id))) {
      left++;
      continue;
    }
    try {
      moveDir(join(from, id), join(to, id));
    } catch (e) {
      throw new EngineError(
        "STORE_UNAVAILABLE",
        `Moved ${moved} ${moved === 1 ? "story" : "stories"}, then stopped at ${id}`,
        {
          hint: `${why(e)} Choose the folder again to move the rest.`,
          cause: e,
          details: { moved },
        },
      );
    }
    moved++;
  }
  // the old folder's index only knew the stories that left
  if (!left) rmSync(join(from, "index.json"), { force: true });
  return { moved, left };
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
  /** Where stories are saved (absolute); unset: `<data dir>/stories`. */
  storiesDir?: string;
  /** The file name template of an export (`exportFileName`); unset: the default. */
  exportName?: string;
}
