import type { ModelOption, ModelSettings, SettingsResponse } from "@himyc/schema";
import { useEffect, useRef, useState } from "react";
import { type ApiDataSource, errorText } from "../data/source";
import { ModelSettingsForm } from "../new/ModelPicker";
import { TopBar } from "../shell/TopBar";
import { usePageTitle } from "../ui/hooks";
import styles from "./SettingsPage.module.css";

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
      const saved = await api.saveSettings(next);
      if (id !== saving.current) return;
      setSettings(saved);
      setStatus("Saved. The next story uses these models.");
    } catch (e) {
      if (id !== saving.current) return;
      setStatus("");
      setError(errorText(e));
    }
  };

  return (
    <>
      <TopBar />
      <main className="page-frame" data-width="narrow">
        <p className="page-kicker">Settings</p>
        <h1 className="page-title">Models</h1>
        <p className={styles.lede}>
          Every story and every question uses these, through your own Claude Code. Sorting and
          questions follow the analysis model unless you choose otherwise. Higher effort thinks
          longer and uses more of your plan.
        </p>
        {!api.connected ? (
          <p className={styles.error}>Open this page through the link himyc prints.</p>
        ) : null}
        {settings ? (
          <>
            <ModelSettingsForm
              models={models}
              value={settings.models}
              effective={settings.effective}
              onChange={change}
            />
            <p className={styles.status} role="status">
              {status}
            </p>
            <p className={styles.small}>
              The same settings in a terminal: <code>himyc settings</code>. A story you tell again
              with other models becomes a new story; the old one stays in your library.
            </p>
          </>
        ) : null}
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
      </main>
    </>
  );
}
