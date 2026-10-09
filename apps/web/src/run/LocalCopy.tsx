import type { DirListing, LocatedChange, SourceRef } from "@himyc/schema";
import { Alert, Button, Group, Modal, Skeleton, Stack, Text } from "@mantine/core";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useCallback, useEffect, useState } from "react";
import { type ApiDataSource, errorText } from "../data/source";
import { FolderBrowser } from "../new/FolderBrowser";
import styles from "./LocalCopy.module.css";

/** "1.4 GB" from the KB GitHub reports. */
export const sizeText = (kb: number) =>
  kb >= 1024 * 1024 ? `${(kb / 1024 / 1024).toFixed(1)} GB` : `${Math.round(kb / 1024)} MB`;

/**
 * A repository is too big to clone: the user clones it anyway, or points to a
 * copy on this computer. Pointing takes two steps: the folder, then the change
 * found in it by its commit ids, to confirm before a story starts.
 */
export function BigRepoDialog({
  api,
  opened,
  onClose,
  source,
  label,
  repo,
  sizeKb,
  busy,
  onClone,
  onStarted,
}: {
  api: ApiDataSource;
  opened: boolean;
  onClose: () => void;
  /** The GitHub change that was asked for. */
  source: SourceRef | undefined;
  label: string;
  repo: string;
  sizeKb: number | undefined;
  busy: boolean;
  onClone: () => void;
  /** A run for the confirmed change has started. */
  onStarted: (jobId: string) => void;
}) {
  const [step, setStep] = useState<"choose" | "folder" | "confirm">("choose");
  const [listing, setListing] = useState<DirListing | null>(null);
  const [found, setFound] = useState<LocatedChange | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const go = useCallback(
    (path?: string) => {
      setError(null);
      api.browse(path).then(setListing, (e: unknown) => setError(errorText(e)));
    },
    [api],
  );
  useEffect(() => {
    if (step === "folder" && !listing) go();
  }, [step, listing, go]);
  // closed and opened again: start from the question
  useEffect(() => {
    if (!opened) {
      setStep("choose");
      setError(null);
      setFound(null);
    }
  }, [opened]);

  const look = async () => {
    if (!listing || !source) return;
    setWorking(true);
    setError(null);
    try {
      setFound(await api.locate(source, listing.path));
      setStep("confirm");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setWorking(false);
    }
  };
  const start = async () => {
    if (!found) return;
    setWorking(true);
    setError(null);
    try {
      onStarted(await api.create({ input: label, source: found.source }));
    } catch (e) {
      setError(errorText(e));
      setWorking(false);
    }
  };

  const failure = error ? (
    <Alert color="red" icon={<IconAlertTriangle size={18} stroke={1.8} />} mb="md" role="alert">
      {error}
    </Alert>
  ) : null;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      title={
        step === "choose"
          ? "This repository is big"
          : step === "folder"
            ? "Choose your copy of the repository"
            : "Is this the change?"
      }
    >
      {step === "choose" ? (
        <Stack gap="md">
          <Text size="sm">
            <strong>{repo}</strong>
            {sizeKb ? ` is ${sizeText(sizeKb)} on GitHub` : " is very large"}. Do you still want to
            clone it, or point to the change in a copy you already have on this computer?
          </Text>
          <Text size="sm" c="dimmed">
            Cloning can take a long time and a lot of disk space. A copy on this computer is only
            read; nothing in it is changed.
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={onClone} disabled={busy}>
              {busy ? "Starting…" : "Clone it anyway"}
            </Button>
            <Button color="indigo.7" onClick={() => setStep("folder")}>
              Use a copy on this computer
            </Button>
          </Group>
        </Stack>
      ) : null}

      {step === "folder" ? (
        <>
          <Text size="sm" c="dimmed" mb="md">
            Open the folder where you cloned {repo}. The change is found by its commit ids.
          </Text>
          {failure}
          {listing ? (
            <FolderBrowser listing={listing} onOpen={go} repos />
          ) : (
            <Skeleton height={240} radius="md" />
          )}
          <Group justify="flex-end" gap="sm" mt="lg">
            <Button variant="default" onClick={() => setStep("choose")}>
              Back
            </Button>
            <Button color="indigo.7" onClick={look} loading={working} disabled={!listing}>
              Look for the change here
            </Button>
          </Group>
        </>
      ) : null}

      {step === "confirm" && found ? (
        <Stack gap="md">
          {failure}
          <Text size="sm">
            Found <strong>{found.title}</strong> in <code>{found.repoPath}</code>.
          </Text>
          <ul className={styles.commits} aria-label="Commits">
            {found.commits.map((c) => (
              <li key={c.sha}>
                <code>{c.sha.slice(0, 7)}</code> {c.subject}
                <span className={styles.by}> · {c.author}</span>
              </li>
            ))}
          </ul>
          {found.commitCount > found.commits.length ? (
            <Text size="xs" c="dimmed">
              and {found.commitCount - found.commits.length} earlier{" "}
              {found.commitCount - found.commits.length === 1 ? "commit" : "commits"}
            </Text>
          ) : null}
          <Text size="sm">Would you like to get a story from this change?</Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={() => setStep("folder")} disabled={working}>
              Pick another folder
            </Button>
            <Button color="indigo.7" onClick={start} loading={working}>
              Get the story
            </Button>
          </Group>
        </Stack>
      ) : null}
    </Modal>
  );
}
