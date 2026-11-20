import type { DirListing, ModelOption, ModelSettings, SettingsResponse } from "@himyc/schema";
import {
  ActionIcon,
  Alert,
  Button,
  Card,
  Code,
  Container,
  Group,
  Modal,
  Skeleton,
  Switch,
  Text,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconCircleCheck,
  IconFolder,
  IconFolderOpen,
  IconTerminal2,
  IconX,
} from "@tabler/icons-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { type ApiDataSource, errorText } from "../data/source";
import { FolderBrowser } from "../new/FolderBrowser";
import { ModelSettingsForm } from "../new/ModelPicker";
import { TopBar } from "../shell/TopBar";
import { usePageTitle } from "../ui/hooks";
import { PageHeader } from "../ui/PageHeader";
import { ExportNameCard } from "./ExportNameCard";
import styles from "./SettingsPage.module.css";
import { StoriesFolderCard } from "./StoriesFolderCard";

const SAVED = "Saved. The next story uses these models.";

/** Saved as soon as they change. */
export function SettingsPage({ api }: { api: ApiDataSource }) {
  usePageTitle("Settings");
  const [models, setModels] = useState<ModelOption[]>([]);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [status, setStatus] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(0);

  useEffect(() => {
    if (!api.connected) return;
    api.models().then(setModels, () => setModels([]));
    api.settings().then(setSettings, (e: unknown) => setError(errorText(e)));
  }, [api]);

  const change = async (next: ModelSettings) => {
    if (!settings) return;
    const id = ++saving.current;
    setSettings({ ...settings, models: next });
    setStatus("Saving…");
    setError(null);
    try {
      const saved = await api.saveSettings({ models: next });
      if (id !== saving.current) return;
      setSettings((cur) => (cur ? { ...cur, ...saved } : saved));
      setStatus(SAVED);
    } catch (e) {
      if (id !== saving.current) return;
      setStatus("");
      setError(errorText(e));
    }
  };

  /** A change the cards made: show it, and say so. */
  const saved = ({ moved: _moved, ...next }: SettingsResponse, message: string) => {
    setSettings((cur) => (cur ? { ...cur, ...next } : { ...next }));
    setError(null);
    setStatus(message);
  };

  return (
    <>
      <TopBar />
      <main>
        <Container size="lg" className={styles.container}>
          <PageHeader
            kicker="Settings"
            title="Models and stories"
            description="Every story and every question uses these, through your own Claude Code. Sorting and questions follow the analysis model unless you choose otherwise. Higher effort thinks longer and uses more of your plan."
          />
          {!api.connected ? (
            <Alert color="gray" title="Not connected" mb="lg">
              Open this page through the link himyc prints.
            </Alert>
          ) : null}
          {error ? (
            <Alert color="red" icon={<IconAlertTriangle size={18} stroke={1.8} />} mb="lg">
              {error}
            </Alert>
          ) : null}
          {settings ? (
            <>
              <div className={styles.statusRow}>
                <p
                  className={styles.status}
                  role="status"
                  data-saved={status.startsWith("Saved") || undefined}
                >
                  {status.startsWith("Saved") ? (
                    <IconCircleCheck size={16} stroke={1.8} aria-hidden className={styles.ok} />
                  ) : null}
                  {status}
                </p>
              </div>
              <ModelSettingsForm
                models={models}
                value={settings.models}
                effective={settings.effective}
                onChange={change}
              />
              <Card component="section" mt="lg" aria-labelledby="story-settings">
                <Title order={2} size="h3" id="story-settings">
                  What a story explains
                </Title>
                <Switch
                  mt="md"
                  label="Explain the tests"
                  description="Off: test files are set aside under Other changes, never sent to the model and never annotated. Their diff stays one click away."
                  checked={settings.explainTests}
                  onChange={async (e) => {
                    const explainTests = e.currentTarget.checked;
                    setSettings({ ...settings, explainTests });
                    setError(null);
                    try {
                      const next = await api.saveSettings({ explainTests });
                      setSettings((cur) => (cur ? { ...cur, ...next } : next));
                      setStatus("Saved. The next story uses this.");
                    } catch (err) {
                      setError(errorText(err));
                    }
                  }}
                />
              </Card>
              {settings.storiesFolder ? (
                <StoriesFolderCard
                  api={api}
                  folder={settings.storiesFolder}
                  onSaved={saved}
                  onError={setError}
                />
              ) : null}
              {settings.exportName ? (
                <ExportNameCard
                  api={api}
                  exportName={settings.exportName}
                  onSaved={saved}
                  onError={setError}
                />
              ) : null}
              <WatchedFolders
                api={api}
                folders={settings.exportFolders}
                onSave={async (exportFolders) => {
                  setError(null);
                  try {
                    setSettings(await api.saveSettings({ exportFolders }));
                    setStatus("Saved. The home page lists the pages in these folders.");
                    return null;
                  } catch (err) {
                    return errorText(err);
                  }
                }}
              />
              <div className={styles.hint}>
                <IconTerminal2 size={18} stroke={1.8} aria-hidden className={styles.hintIcon} />
                <Text size="sm" c="dimmed">
                  The same settings in a terminal: <Code>himyc settings</Code>. A story you tell
                  again with other models becomes a new story; the old one stays in your library.
                </Text>
              </div>
            </>
          ) : api.connected && !error ? (
            <div className={styles.groups} aria-hidden>
              {[0, 1, 2].map((n) => (
                <Skeleton key={n} height={104} radius="md" />
              ))}
            </div>
          ) : null}
        </Container>
      </main>
    </>
  );
}

const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

function WatchedFolders({
  api,
  folders,
  onSave,
}: {
  api: ApiDataSource;
  folders: string[];
  /** Resolves to the error to show, or null. */
  onSave: (folders: string[]) => Promise<string | null>;
}) {
  const [path, setPath] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const save = async (next: string[]) => {
    setBusy(true);
    const failed = await onSave(next);
    setBusy(false);
    setError(failed);
    return !failed;
  };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const value = path.trim();
    if (value && (await save([...folders, value]))) setPath("");
  };
  return (
    <Card component="section" mt="lg" aria-labelledby="pages-settings">
      <Title order={2} size="h3" id="pages-settings">
        Exported pages
      </Title>
      <Text size="sm" c="dimmed" mt={4} maw="44rem">
        The home page lists the offline pages in these folders (the ones you export and the ones
        people send you) and opens them in your browser. Only the <Code>.html</Code> files directly
        in a folder are read.
      </Text>
      {folders.length ? (
        <ul className={styles.folders} aria-label="Watched folders">
          {folders.map((f) => (
            <li key={f} className={styles.folder}>
              <IconFolder size={18} stroke={1.8} aria-hidden className={styles.folderIcon} />
              <span className={styles.folderText}>
                <span className={styles.folderName}>{nameOf(f)}</span>
                <span className={styles.folderPath} title={f}>
                  {f}
                </span>
              </span>
              <Tooltip label="Stop watching">
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  aria-label={`Stop watching ${f}`}
                  disabled={busy}
                  onClick={() => save(folders.filter((x) => x !== f))}
                >
                  <IconX size={18} stroke={1.8} />
                </ActionIcon>
              </Tooltip>
            </li>
          ))}
        </ul>
      ) : null}
      <form className={styles.addFolder} onSubmit={add} noValidate>
        <TextInput
          className={styles.folderInput}
          classNames={{ input: styles.folderInputBox }}
          label="Watch a folder"
          placeholder="~/Downloads"
          value={path}
          onChange={(e) => {
            setPath(e.currentTarget.value);
            if (error) setError(null);
          }}
          error={!!error}
          aria-describedby={error ? "watch-error" : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <Group gap="sm" wrap="nowrap" className={styles.watch}>
          <Button type="submit" variant="default" loading={busy} disabled={!path.trim()}>
            Watch
          </Button>
          <Button
            variant="default"
            leftSection={<IconFolderOpen size={16} stroke={1.8} />}
            onClick={() => setBrowsing(true)}
          >
            Browse…
          </Button>
        </Group>
      </form>
      {error ? (
        <p id="watch-error" className={styles.folderError} role="alert">
          {error}
        </p>
      ) : null}
      <FolderPicker
        api={api}
        opened={browsing}
        onClose={() => setBrowsing(false)}
        watched={folders}
        onPick={(folder) => onSave([...folders, folder])}
      />
    </Card>
  );
}

function FolderPicker({
  api,
  opened,
  onClose,
  watched,
  onPick,
}: {
  api: ApiDataSource;
  opened: boolean;
  onClose: () => void;
  watched: string[];
  /** Resolves to the error to show, or null. */
  onPick: (folder: string) => Promise<string | null>;
}) {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = useCallback(
    (path?: string) => {
      setError(null);
      api.browse(path).then(setListing, (e: unknown) => setError(errorText(e)));
    },
    [api],
  );
  // first open starts in Downloads (where browsers save exports), else the home folder
  useEffect(() => {
    if (!opened || listing) return;
    api.browse().then(
      (home) => {
        const downloads = home.entries.find((e) => e.name === "Downloads");
        if (downloads) go(downloads.path);
        else setListing(home);
      },
      (e: unknown) => setError(errorText(e)),
    );
  }, [opened, listing, api, go]);

  const here = listing?.path;
  const watching = !!here && watched.includes(here);
  const pick = async () => {
    if (!here) return;
    setBusy(true);
    const failed = await onPick(here);
    setBusy(false);
    if (failed) setError(failed);
    else onClose();
  };
  return (
    <Modal opened={opened} onClose={onClose} title="Choose a folder to watch" size="lg">
      <Text size="sm" c="dimmed" mb="md">
        Open the folder that holds the pages, then watch it. Your browser saves the pages you export
        in your downloads folder.
      </Text>
      {error ? (
        <Alert color="red" icon={<IconAlertTriangle size={18} stroke={1.8} />} mb="md">
          {error}
        </Alert>
      ) : null}
      {listing ? (
        <FolderBrowser listing={listing} onOpen={go} />
      ) : (
        <Skeleton height={240} radius="md" />
      )}
      <Group justify="flex-end" gap="sm" mt="lg">
        <Button variant="default" onClick={onClose}>
          Cancel
        </Button>
        <Button color="indigo.7" onClick={pick} loading={busy} disabled={!here || watching}>
          {here ? (watching ? `${nameOf(here)} is watched` : `Watch ${nameOf(here)}`) : "Watch"}
        </Button>
      </Group>
    </Modal>
  );
}
