// Offline pages in watched folders (Epic 16 D16.7): the home page lists the
// pages himyc exported that sit in folders the user chose, and opens one in
// the default browser as a double-click would. Each page keeps its own
// reader, so pages from any version open. Only the folders the user added are
// read, and only the `.html` files directly in them. A page is opened by the
// id it was listed with, never by a path from a request.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import {
  EngineError,
  EXPORT_GENERATOR_META,
  type ExportPage,
  type ExportPageList,
  exportPageCard,
  LIBRARY_CARD_VERSION,
  type LibraryItem,
  readExportData,
  type WatchedFolder,
} from "@himyc/schema";
import { readJson, writeJson } from "@himyc/store";
import { absolute } from "./browse";

const unzip = promisify(gunzip);

/** At most this many folders are watched. */
export const MAX_WATCHED_FOLDERS = 20;
/** Bigger files are not read (a 255-change story exports to a few MB). */
const MAX_PAGE_BYTES = 64 * 1024 * 1024;
/** The generator line sits in the first few hundred bytes of every page. */
const HEAD_BYTES = 4096;
const PAGE_FILE = /^[^.].*\.html?$/i;
/** Cards come from libraryItem(): a new card version reads the pages again. */
const INDEX_VERSION = LIBRARY_CARD_VERSION;

type Card = { exportedAt?: string; story: LibraryItem };

/**
 * `pages-index.json`: one card per .html file in the watched folders, valid
 * while the file's mtime+size are unchanged (`null`: not a page from himyc),
 * so each file is read once.
 */
interface PagesIndex {
  version: number;
  items: Record<string, { stamp: string; card: Card | null }>;
}

/** The id a page is listed and opened with. */
export const pageId = (path: string) =>
  createHash("sha256").update(path).digest("hex").slice(0, 16);

async function fileOf(path: string) {
  try {
    const s = await stat(path);
    if (!s.isFile() || s.size > MAX_PAGE_BYTES) return undefined;
    return { stamp: `${s.mtimeMs}:${s.size}`, size: s.size, modifiedAt: s.mtime.toISOString() };
  } catch {
    return undefined;
  }
}

/** The card of a page himyc exported; null for any other file. */
async function readCard(path: string): Promise<Card | null> {
  try {
    const fh = await open(path, "r");
    try {
      const { buffer, bytesRead } = await fh.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
      if (!buffer.subarray(0, bytesRead).toString("utf8").includes(EXPORT_GENERATOR_META))
        return null;
    } finally {
      await fh.close();
    }
    const data = readExportData(await readFile(path, "utf8"));
    if (!data) return null;
    const json =
      data.encoding === "json"
        ? data.data
        : (await unzip(Buffer.from(data.data, "base64"))).toString("utf8");
    return exportPageCard(JSON.parse(json));
  } catch {
    return null;
  }
}

/** Opens a file with the system's default app, like a double-click (no shell). */
export function openWithSystem(path: string): Promise<void> {
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [path]]
      : process.platform === "win32"
        ? ["explorer.exe", [path]]
        : ["xdg-open", [path]];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args as string[], { stdio: "ignore", detached: true });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

/**
 * The folders to save: the ones kept as they were (even while one is gone),
 * and new ones, which must be folders. `~` is the home folder.
 */
export function checkFolders(saved: string[], wanted: string[]): string[] {
  const next: string[] = [];
  for (const raw of wanted) {
    if (!raw.trim()) throw new EngineError("INPUT_INVALID", "Type the path of a folder");
    const kept = saved.includes(raw);
    const path = kept ? raw : absolute(raw.trim());
    if (!kept) {
      let folder = false;
      try {
        folder = statSync(path).isDirectory();
      } catch {}
      if (!folder)
        throw new EngineError("INPUT_INVALID", `No folder at ${path}`, {
          hint: "Type the full path of a folder, such as ~/Downloads.",
        });
    }
    if (!next.includes(path)) next.push(path);
  }
  if (next.length > MAX_WATCHED_FOLDERS)
    throw new EngineError("INPUT_INVALID", `At most ${MAX_WATCHED_FOLDERS} folders are watched`, {
      hint: "Remove a folder first.",
    });
  return next;
}

export class ExportPages {
  private readonly indexPath: string;
  /** Where each id of the last listing points. */
  private paths = new Map<string, string>();

  constructor(
    dataDir: string,
    private readonly opener: (path: string) => Promise<void> = openWithSystem,
  ) {
    this.indexPath = join(dataDir, "pages-index.json");
  }

  /** The pages in the watched folders, newest first. */
  async list(folders: string[]): Promise<ExportPageList> {
    const index = this.readIndex();
    const next: PagesIndex = { version: INDEX_VERSION, items: {} };
    let changed = false;
    const watched: WatchedFolder[] = [];
    const pages: ExportPage[] = [];
    for (const folder of folders) {
      const name = basename(folder) || folder;
      let names: string[];
      try {
        names = await readdir(folder);
      } catch {
        watched.push({ path: folder, name, readable: false });
        continue;
      }
      watched.push({ path: folder, name, readable: true });
      for (const fileName of names) {
        if (!PAGE_FILE.test(fileName)) continue;
        const path = join(folder, fileName);
        const file = await fileOf(path);
        if (!file) continue;
        let entry = index.items[path];
        if (entry?.stamp !== file.stamp) {
          entry = { stamp: file.stamp, card: await readCard(path) };
          changed = true;
        }
        next.items[path] = entry;
        if (entry.card)
          pages.push({
            id: pageId(path),
            fileName,
            folder,
            size: file.size,
            modifiedAt: file.modifiedAt,
            ...entry.card,
          });
      }
    }
    if (changed || Object.keys(index.items).some((p) => !next.items[p]))
      writeJson(this.indexPath, next);
    this.paths = new Map(pages.map((p) => [p.id, join(p.folder, p.fileName)]));
    const when = (p: ExportPage) => p.exportedAt ?? p.modifiedAt;
    pages.sort((a, b) => when(b).localeCompare(when(a)));
    const downloads = join(homedir(), "Downloads");
    return {
      folders: watched,
      pages,
      ...(!folders.length && existsSync(downloads) ? { suggested: downloads } : {}),
    };
  }

  /**
   * Opens a listed page in the default browser. False when it is gone, its
   * folder is no longer watched, or the file is no longer a page from himyc.
   */
  async open(id: string, folders: string[]): Promise<boolean> {
    if (!this.paths.has(id)) await this.list(folders);
    const path = this.paths.get(id);
    if (!path || !folders.includes(dirname(path))) return false;
    // the file may have changed since it was listed
    const file = await fileOf(path);
    if (!file) return false;
    if (this.readIndex().items[path]?.stamp !== file.stamp && !(await readCard(path))) return false;
    await this.opener(path);
    return true;
  }

  private readIndex(): PagesIndex {
    const raw = readJson<PagesIndex>(this.indexPath);
    return raw?.version === INDEX_VERSION && raw.items
      ? raw
      : { version: INDEX_VERSION, items: {} };
  }
}
