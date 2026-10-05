import "@mantine/core/styles.css";
import "./design/fonts";
import "./design/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AppProviders } from "./design/mantine";
import { installThemes } from "./design/themes";
import { applyTheme, savedTheme } from "./ui/hooks";

installThemes();
applyTheme(savedTheme());

// the reader decides where a page lands (App's ScrollToTop, the library's own
// restore, the story's anchors); the browser's guess would fight them
try {
  history.scrollRestoration = "manual";
} catch {}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProviders>
      <App />
    </AppProviders>
  </StrictMode>,
);
