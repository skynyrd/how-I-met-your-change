// Entry of the offline page (Epic 16): built by vite.export.config.ts into one
// self-contained HTML template. `./jitless` must stay the first import.
import "./jitless";
import "@mantine/core/styles.css";
import "../design/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installPrecomputedTokens } from "../code/highlight";
import { StaticDataSource } from "../data/source";
import { AppProviders } from "../design/mantine";
import { installThemes, themesWithFontsOf } from "../design/themes";
import { installPrecomputedLayouts } from "../diagram/layout";
import { applyTheme, configureTheme, savedTheme } from "../ui/hooks";
import { StaticApp, Unreadable } from "./StaticApp";

installThemes();
// highlighting and layouts come only from the file, even when there are none
installPrecomputedTokens({});
installPrecomputedLayouts([]);
const root = createRoot(document.getElementById("root")!);

StaticDataSource.fromDocument().then(
  (source) => {
    const { story, theme, tokens, layouts } = source.envelope;
    installPrecomputedTokens(tokens ?? {});
    installPrecomputedLayouts(layouts ?? []);
    // Only the exported theme's fonts are in the file: offer the themes set in
    // them. The reader's choice is kept per story (every file:// page shares
    // one storage); without one, the page opens in the theme it was exported in.
    configureTheme({
      key: `himyc-theme:${story.id}`,
      initial: theme ?? "system",
      offer: themesWithFontsOf(theme ?? "light"),
    });
    applyTheme(savedTheme());
    root.render(
      <StrictMode>
        <AppProviders>
          <StaticApp source={source} />
        </AppProviders>
      </StrictMode>,
    );
  },
  (e: Error) =>
    root.render(
      <AppProviders>
        <Unreadable message={e.message} />
      </AppProviders>,
    ),
);
