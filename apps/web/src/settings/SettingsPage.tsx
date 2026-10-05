import type { ModelOption, ModelSettings, SettingsResponse } from "@himyc/schema";
import { Alert, Card, Code, Container, Skeleton, Switch, Text, Title } from "@mantine/core";
import { IconAlertTriangle, IconCircleCheck, IconTerminal2 } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { type ApiDataSource, errorText } from "../data/source";
import { ModelSettingsForm } from "../new/ModelPicker";
import { TopBar } from "../shell/TopBar";
import { usePageTitle } from "../ui/hooks";
import { PageHeader } from "../ui/PageHeader";
import { ExportNameCard } from "./ExportNameCard";
import styles from "./SettingsPage.module.css";
import { StoriesFolderCard } from "./StoriesFolderCard";

const SAVED = "Saved. The next story uses these models.";

/** The models every story and question uses, chosen once. Saved as soon as they change. */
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
