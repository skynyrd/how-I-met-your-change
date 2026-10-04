// Entry of the offline page (Epic 16): built by vite.export.config.ts into one
// self-contained HTML template. `./jitless` must stay the first import.
import "./jitless";
import "../design/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installPrecomputedTokens } from "../code/highlight";
import { StaticDataSource } from "../data/source";
import { installThemes } from "../design/themes";
import { installPrecomputedLayouts } from "../diagram/layout";
import { StaticApp, Unreadable } from "./StaticApp";

installThemes();
// highlighting and layouts come only from the file, even when there are none
installPrecomputedTokens({});
installPrecomputedLayouts([]);
const root = createRoot(document.getElementById("root")!);

StaticDataSource.fromDocument().then(
  (source) => {
    const { theme, tokens, layouts } = source.envelope;
    installPrecomputedTokens(tokens ?? {});
    installPrecomputedLayouts(layouts ?? []);
    if (theme) {
      // the theme menu reads the saved choice; the file opens in the exported theme
      document.documentElement.setAttribute("data-theme", theme);
      try {
        localStorage.setItem("himyc-theme", theme);
      } catch {}
    }
    root.render(
      <StrictMode>
        <StaticApp source={source} />
      </StrictMode>,
    );
  },
  (e: Error) => root.render(<Unreadable message={e.message} />),
);
