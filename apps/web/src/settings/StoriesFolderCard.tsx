import type { SettingsResponse, StoriesFolder } from "@himyc/schema";
import { Alert, Button, Card, Checkbox, Text, TextInput, Title } from "@mantine/core";
import { IconAlertTriangle, IconFolder } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { type ApiDataSource, errorWithHint } from "../data/source";
import { FolderPicker } from "./FolderPicker";
import styles from "./SettingsPage.module.css";

const stories = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "story" : "stories"}`;

/** What a change of folder did, for the status line. */
function savedText(next: SettingsResponse, before: StoriesFolder, move: boolean): string {
  const said = ["Saved."];
  const { moved = 0, left = 0 } = next.moved ?? {};
  if (moved) said.push(`${stories(moved)} moved.`);
  if (left)
    said.push(
      `${stories(left)} stayed in the old folder, because the new one ${left === 1 ? "has it" : "has them"} already.`,
    );
  if (!move && before.stories && before.path !== next.storiesFolder.path)
    said.push(
      `${before.stories === 1 ? "1 story stays" : `${stories(before.stories)} stay`} in the old folder and ${before.stories === 1 ? "is" : "are"} no longer in your library.`,
    );
  said.push("New stories are saved in the folder.");
  return said.join(" ");
}

/** Where stories are saved: a folder to type or browse for, and what happens to the stories saved so far. */
export function StoriesFolderCard({
  api,
  folder,
  onSaved,
  onError,
}: {
  api: ApiDataSource;
  folder: StoriesFolder;
  onSaved: (next: SettingsResponse, message: string) => void;
  onError: (message: string | null) => void;
}) {
  const [draft, setDraft] = useState(folder.path);
  const [move, setMove] = useState(true);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  // after a save the field shows the folder now in use
  useEffect(() => setDraft(folder.path), [folder.path]);
  const typed = draft.trim();
  const changed = typed !== folder.path;

  const save = async (storiesDir: string | null, moveStories: boolean) => {
    setBusy(true);
    onError(null);
    try {
      const next = await api.saveSettings({ storiesDir, moveStories });
      setMove(true); // the next change of folder starts from the usual answer
      onSaved(next, savedText(next, folder, moveStories));
    } catch (e) {
      onError(errorWithHint(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card component="section" mt="lg" aria-labelledby="stories-folder">
      <Title order={2} size="h3" id="stories-folder">
        Where stories are saved
      </Title>
      <Text size="sm" c="dimmed" mt={4}>
        Each story is a folder with the story, the diff it was told from and your saved questions.
        They hold code from the changes: when a folder syncs to a cloud service, the code goes with
        it.
      </Text>
      {folder.usable ? null : (
        <Alert
          color="yellow"
          icon={<IconAlertTriangle size={18} stroke={1.8} />}
          title="This folder can't be used now"
          mt="md"
        >
          It is missing or can&rsquo;t be written to. New stories can&rsquo;t be saved until it is
          back, or until you choose another folder.
        </Alert>
      )}
      <div className={styles.folderRow}>
        <TextInput
          className={styles.folderField}
          classNames={{ input: styles.path }}
          label="Folder"
          description={
            folder.chosen
              ? `${stories(folder.stories)} here. The default is ${folder.defaultPath}`
              : `The default folder. ${stories(folder.stories)} here.`
          }
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          spellCheck={false}
          autoComplete="off"
          disabled={busy}
        />
        <Button
          variant="default"
          leftSection={<IconFolder size={16} stroke={1.8} aria-hidden />}
          onClick={() => setPicking(true)}
          disabled={busy}
        >
          Browse…
        </Button>
      </div>
      {changed && folder.stories > 0 ? (
        <Checkbox
          mt="md"
          checked={move}
          onChange={(e) => setMove(e.currentTarget.checked)}
          label={`Move the ${stories(folder.stories)} saved now to the new folder`}
          description="Not moved: they stay in the old folder and are no longer in your library."
        />
      ) : null}
      <div className={styles.actions}>
        <Button onClick={() => save(typed, move)} disabled={!changed || !typed} loading={busy}>
          Save folder
        </Button>
        {folder.chosen ? (
          <Button variant="subtle" onClick={() => save(null, true)} disabled={busy}>
            Use the default folder
          </Button>
        ) : null}
      </div>
      {picking ? (
        <FolderPicker
          api={api}
          start={draft}
          onClose={() => setPicking(false)}
          onChoose={(path) => {
            setDraft(path);
            setPicking(false);
          }}
        />
      ) : null}
    </Card>
  );
}
