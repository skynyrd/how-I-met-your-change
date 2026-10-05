import {
  checkExportName,
  EXPORT_NAME_PART_INFO,
  EXPORT_NAME_PARTS,
  EXPORT_NAME_PRESETS,
  EXPORT_NAME_SAMPLE,
  exportFileName,
  type SettingsResponse,
} from "@himyc/schema";
import { Button, Card, Code, NativeSelect, Text, TextInput, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import { type ApiDataSource, errorWithHint } from "../data/source";
import styles from "./SettingsPage.module.css";

const CUSTOM = "custom";

/** The file name an export gets for the sample pull request. */
const example = (template: string) => exportFileName(EXPORT_NAME_SAMPLE, "html", template);

/**
 * What an exported file is called: one of a few names, or a pattern of
 * {repo}, {change}, {title} and {date}. Saved as soon as a name is picked; a
 * pattern is saved with its button, after it is checked as it is typed.
 */
export function ExportNameCard({
  api,
  exportName,
  onSaved,
  onError,
}: {
  api: ApiDataSource;
  exportName: string;
  onSaved: (next: SettingsResponse, message: string) => void;
  onError: (message: string | null) => void;
}) {
  const isPreset = EXPORT_NAME_PRESETS.some((p) => p.template === exportName);
  const [custom, setCustom] = useState(!isPreset);
  const [draft, setDraft] = useState(exportName);
  const [busy, setBusy] = useState(false);
  // a saved name decides what the card shows
  useEffect(() => {
    setDraft(exportName);
    setCustom(!EXPORT_NAME_PRESETS.some((p) => p.template === exportName));
  }, [exportName]);

  const problem = custom ? checkExportName(draft) : null;
  const shown = custom ? (problem ? null : example(draft)) : example(exportName);

  const save = async (template: string) => {
    setBusy(true);
    onError(null);
    try {
      const next = await api.saveSettings({ exportName: template });
      onSaved(next, `Saved. The next export is named like ${example(next.exportName)}.`);
    } catch (e) {
      onError(errorWithHint(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card component="section" mt="lg" aria-labelledby="export-name">
      <Title order={2} size="h3" id="export-name">
        Export file names
      </Title>
      <Text size="sm" c="dimmed" mt={4}>
        What an exported file is called. The extension (.html, .md or .json) is added.
      </Text>
      <NativeSelect
        mt="md"
        label="File name"
        className={styles.nameField}
        disabled={busy}
        value={custom ? CUSTOM : exportName}
        data={[
          ...EXPORT_NAME_PRESETS.map((p) => ({
            value: p.template,
            label: `${p.label} · ${example(p.template)}`,
          })),
          { value: CUSTOM, label: "Your own pattern…" },
        ]}
        onChange={(e) => {
          const value = e.currentTarget.value;
          if (value === CUSTOM) {
            setCustom(true);
            return;
          }
          setCustom(false);
          if (value !== exportName) void save(value);
        }}
      />
      {custom ? (
        <>
          <TextInput
            mt="md"
            className={styles.nameField}
            classNames={{ input: styles.path, error: styles.error }}
            label="Pattern"
            description="Parts between curly braces, joined by letters, digits, spaces and - _ ."
            value={draft}
            onChange={(e) => setDraft(e.currentTarget.value)}
            error={draft.trim() === exportName ? undefined : problem}
            spellCheck={false}
            autoComplete="off"
            disabled={busy}
          />
          <dl className={styles.parts}>
            {EXPORT_NAME_PARTS.map((part) => (
              <div key={part}>
                <dt>
                  <Code>{`{${part}}`}</Code>
                </dt>
                <dd>
                  {EXPORT_NAME_PART_INFO[part].detail}, like{" "}
                  <Code>{EXPORT_NAME_PART_INFO[part].example}</Code>
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
      <Text size="sm" c="dimmed" mt="md">
        {shown ? (
          <>
            For the pull request &ldquo;Add checkout retries&rdquo; in acme/shop:{" "}
            <Code>{shown}</Code>
          </>
        ) : (
          "Fix the pattern to see an example."
        )}
      </Text>
      {custom ? (
        <div className={styles.actions}>
          <Button
            onClick={() => save(draft.trim())}
            disabled={!!problem || draft.trim() === exportName}
            loading={busy}
          >
            Save pattern
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
