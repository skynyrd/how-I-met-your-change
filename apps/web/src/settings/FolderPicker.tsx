import type { DirListing } from "@himyc/schema";
import { Alert, Breadcrumbs, Button, Group, Modal, Text } from "@mantine/core";
import { IconArrowUp, IconChevronRight, IconFolder } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { type ApiDataSource, errorText } from "../data/source";
import { crumbs } from "../new/browse";
import styles from "./FolderPicker.module.css";

/**
 * Choose a folder on this computer. A web page can't ask the system for a
 * folder's path, so the engine lists folders (the call the repository browser
 * uses) and the picker walks them.
 */
export function FolderPicker({
  api,
  start,
  onChoose,
  onClose,
}: {
  api: ApiDataSource;
  /** The folder to open first (what the field holds); the home folder when it isn't one. */
  start: string;
  onChoose: (path: string) => void;
  onClose: () => void;
}) {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [first] = useState(start);

  const open = (path?: string) => {
    setError(null);
    api.browse(path).then(setListing, (e: unknown) => setError(errorText(e)));
  };

  // the field's folder may not exist yet (it is made when saved): start at home then
  useEffect(() => {
    let alive = true;
    api
      .browse(first.trim() || undefined)
      .catch(() => api.browse())
      .then(
        (l) => alive && setListing(l),
        (e: unknown) => alive && setError(errorText(e)),
      );
    return () => {
      alive = false;
    };
  }, [api, first]);

  return (
    <Modal
      opened
      onClose={onClose}
      title="Choose a folder"
      size="lg"
      centered
      closeButtonProps={{ "aria-label": "Close" }}
    >
      {error ? (
        <Alert color="red" mb="sm">
          {error}
        </Alert>
      ) : null}
      {listing ? (
        <>
          <nav aria-label="Folder path">
            <Breadcrumbs separator="›" separatorMargin={4} className={styles.crumbs}>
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
                    onClick={() => open(c.path)}
                  >
                    {c.name}
                  </button>
                ),
              )}
            </Breadcrumbs>
          </nav>
          <ul className={styles.list} aria-label="Folders">
            {listing.parent ? (
              <li>
                <button type="button" className={styles.row} onClick={() => open(listing.parent!)}>
                  <IconArrowUp size={16} stroke={1.8} aria-hidden className={styles.icon} />
                  <span className={styles.name}>
                    ..<span className="visually-hidden"> (parent folder)</span>
                  </span>
                </button>
              </li>
            ) : null}
            {listing.entries.map((d) => (
              <li key={d.path}>
                <button type="button" className={styles.row} onClick={() => open(d.path)}>
                  <IconFolder size={16} stroke={1.8} aria-hidden className={styles.icon} />
                  <span className={styles.name}>{d.name}</span>
                  <IconChevronRight size={14} stroke={1.8} aria-hidden className={styles.chevron} />
                </button>
              </li>
            ))}
          </ul>
          {listing.entries.length ? null : (
            <Text size="sm" c="dimmed" className={styles.empty}>
              No folders here. Folders whose names start with a dot aren&rsquo;t listed.
            </Text>
          )}
          <Text size="xs" c="dimmed" mt="sm">
            For a new folder, choose where it goes, then add its name to the path in the field. It
            is made when you save.
          </Text>
          <Group justify="flex-end" mt="md" gap="sm">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => onChoose(listing.path)}>Choose this folder</Button>
          </Group>
        </>
      ) : error ? null : (
        <Text size="sm" c="dimmed">
          Looking at your folders…
        </Text>
      )}
    </Modal>
  );
}
