import type { ChangeMeta, SourceRef } from "@himyc/schema";

export type Side = "old" | "new";

export interface GrepHit {
  path: string;
  line: number;
  text: string;
}

/** Lazy, read-only access to file contents at the change's base ("old") and head ("new"). */
export interface FileAccessor {
  read(path: string, side: Side): Promise<string | null>;
  list(side: Side, dir?: string): Promise<string[]>;
  grep(
    pattern: string,
    side: Side,
    opts?: { pathGlob?: string; maxHits?: number; fixed?: boolean },
  ): Promise<GrepHit[]>;
}

export interface RepoContext {
  readme?: { path: string; text: string };
  manifests: { path: string; content: string }[];
  topLevelTree: string[];
  primaryLanguages: string[];
  gitattributes?: string;
}

export interface RawChange {
  source: SourceRef;
  meta: ChangeMeta;
  unifiedDiff: string;
  files: FileAccessor;
  repoContext: RepoContext;
  warnings: { code: string; message: string }[];
}

export type ProgressEvent = {
  phase: "resolving" | "cloning" | "fetching" | "diffing" | "metadata" | "context";
  detail?: string;
};

export interface ResolveOptions {
  signal?: AbortSignal;
  onProgress?: (e: ProgressEvent) => void;
  /** Clone a repository above the clone size limit anyway. */
  allowLargeClone?: boolean;
}

export interface ChangeSource {
  resolve(ref: SourceRef, opts?: ResolveOptions): Promise<RawChange>;
}
