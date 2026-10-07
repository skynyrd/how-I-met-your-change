import type { DirEntry, DirListing } from "@himyc/schema";
import { Badge, Breadcrumbs, Code, Text } from "@mantine/core";
import { IconArrowUp, IconChevronRight, IconFolder, IconGitBranch } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { crumbs } from "./browse";
import styles from "./FolderBrowser.module.css";

/**
 * One folder's subfolders, to walk through: its path as breadcrumbs, `..`,
 * then the folders (names only; hidden ones and node_modules aren't listed).
 * Shared by the New story page (repositories) and Settings (folders to watch).
 */
export function FolderBrowser({
  listing,
  onOpen,
  onEntry = (d) => onOpen(d.path),
  repos = false,
  notice,
  emptyHint,
}: {
  listing: DirListing;
  /** Opens a folder: a breadcrumb, `..`, or a row. */
  onOpen: (path: string) => void;
  /** What a row does (default: open the folder). */
  onEntry?: (entry: DirEntry) => void;
  /** Marks git repositories with their own icon and a badge. */
  repos?: boolean;
  /** Shown between the path and the folders. */
  notice?: ReactNode;
  /** Said after "No folders here" (how to reach a hidden one). */
  emptyHint?: string;
}) {
  return (
    <>
      <nav aria-label="Path">
        <Breadcrumbs
          separator={<IconChevronRight size={12} stroke={2} aria-hidden />}
          separatorMargin={2}
          className={styles.crumbs}
        >
          {crumbs(listing.path).map((c, i, all) =>
            i === all.length - 1 ? (
              <span key={c.path} className={styles.crumbHere} aria-current="location">
                {c.name}
              </span>
            ) : (
              <button
                key={c.path}
                type="button"
                className={styles.crumb}
                onClick={() => onOpen(c.path)}
              >
                {c.name}
              </button>
            ),
          )}
        </Breadcrumbs>
      </nav>
      {notice}
      <ul className={styles.list} aria-label="Folders">
        {listing.parent ? (
          <li>
            <button type="button" className={styles.row} onClick={() => onOpen(listing.parent!)}>
              <IconArrowUp size={16} stroke={1.8} className={styles.rowIcon} aria-hidden />
              <span className={styles.rowName}>
                ..<span className="visually-hidden"> (parent folder)</span>
              </span>
            </button>
          </li>
        ) : null}
        {listing.entries.map((d) => {
          const repo = repos && d.isRepo;
          return (
            <li key={d.path} data-repo={repo || undefined}>
              <button type="button" className={styles.row} onClick={() => onEntry(d)}>
                {repo ? (
                  <IconGitBranch
                    size={16}
                    stroke={1.8}
                    className={styles.rowIconRepo}
                    aria-hidden
                  />
                ) : (
                  <IconFolder size={16} stroke={1.8} className={styles.rowIcon} aria-hidden />
                )}
                <span className={styles.rowName}>{d.name}</span>
                {repo ? (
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
          );
        })}
      </ul>
      {listing.entries.length ? null : (
        <Text size="sm" c="dimmed" className={styles.empty}>
          No folders here. Hidden folders (their names start with a dot) and{" "}
          <Code>node_modules</Code> aren&rsquo;t listed{emptyHint ? `; ${emptyHint}` : ""}.
        </Text>
      )}
    </>
  );
}
