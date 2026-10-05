// The component system (Mantine, owner decision 2026-10-05): one theme for the
// whole app, light and dark following the theme choice (ui/hooks.ts useTheme).
import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  Card,
  type CSSVariablesResolver,
  createTheme,
  type MantineColorsTuple,
  MantineProvider,
  Menu,
  Paper,
  SegmentedControl,
  Tooltip,
} from "@mantine/core";
import type { ReactNode } from "react";
import { useResolvedScheme } from "../ui/hooks";

export const UI_FONT =
  '"Inter Variable", Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
export const MONO_FONT =
  '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';

/** Neutral dark grays (GitHub-like): text … borders … surfaces … body. */
const dark: MantineColorsTuple = [
  "#e6edf3", // 0 text
  "#c9d1d9", // 1
  "#9da7b3", // 2 dimmed
  "#8b949e", // 3
  "#30363d", // 4 borders
  "#262c36", // 5 hover
  "#161b22", // 6 cards, inputs
  "#0f1217", // 7 body
  "#0b0e12", // 8
  "#05070a", // 9
];

export const mantineTheme = createTheme({
  fontFamily: UI_FONT,
  fontFamilyMonospace: MONO_FONT,
  headings: {
    fontFamily: UI_FONT,
    fontWeight: "650",
    sizes: {
      h1: { fontSize: "1.75rem", lineHeight: "1.25" },
      h2: { fontSize: "1.25rem", lineHeight: "1.3" },
      h3: { fontSize: "1.0625rem", lineHeight: "1.35" },
      h4: { fontSize: "0.9375rem", lineHeight: "1.4" },
    },
  },
  primaryColor: "indigo",
  // filled buttons keep 4.5:1 with white text in both schemes
  primaryShade: { light: 7, dark: 7 },
  autoContrast: true,
  defaultRadius: "md",
  cursorType: "pointer",
  colors: { dark },
  fontSizes: { xs: "0.75rem", sm: "0.8125rem", md: "0.9375rem", lg: "1.0625rem", xl: "1.25rem" },
  components: {
    Card: Card.extend({ defaultProps: { withBorder: true, radius: "md", padding: "lg" } }),
    Paper: Paper.extend({ defaultProps: { radius: "md" } }),
    Badge: Badge.extend({ defaultProps: { variant: "light", radius: "sm", tt: "none" } }),
    // links sit in sentences: underlined, not told apart by color alone (axe: link-in-text-block)
    Anchor: Anchor.extend({ defaultProps: { underline: "always" } }),
    Button: Button.extend({ defaultProps: { radius: "md" } }),
    ActionIcon: ActionIcon.extend({ defaultProps: { variant: "subtle", color: "gray" } }),
    Tooltip: Tooltip.extend({ defaultProps: { withArrow: true, openDelay: 250 } }),
    SegmentedControl: SegmentedControl.extend({ defaultProps: { radius: "md" } }),
    // no presentation placeholder inside role=menu (axe: aria-required-children)
    Menu: Menu.extend({ defaultProps: { withInitialFocusPlaceholder: false } }),
  },
});

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const luminance = (c: number[]) =>
  c
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0);
const toHex = (c: number[]) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/**
 * Text for Mantine's light variant in the light scheme: shade 9, darkened until
 * it reads at 4.6:1 on the variant's background (shade 1, shade 2 on hover).
 */
export function readableOnWash(shades: readonly string[]): string {
  const wash = rgb(shades[2] ?? "#ffffff");
  const base = rgb(shades[9] ?? "#000000");
  for (let k = 1; k > 0; k -= 0.05) {
    const text = base.map((v) => Math.round(v * k));
    if ((luminance(wash) + 0.05) / (luminance(text) + 0.05) >= 4.6) return toHex(text);
  }
  return "#000000";
}

/** Mantine's surfaces in the app's palette (design/themes.ts). */
const resolver: CSSVariablesResolver = (theme) => ({
  variables: {},
  light: {
    // light badges and alerts: text keeps 4.5:1 on their tinted background
    ...Object.fromEntries(
      Object.entries(theme.colors)
        .filter(([c]) => c !== "dark")
        .map(([c, shades]) => [`--mantine-color-${c}-light-color`, readableOnWash(shades)]),
    ),
    "--mantine-color-body": "#ffffff",
    "--mantine-color-text": "#1f2328",
    "--mantine-color-dimmed": "#59636e",
    "--mantine-color-default-border": "#d1d9e0",
    // an input in error and its message: Mantine's red-6 is 3.3:1 on white
    "--mantine-color-error": "#cf222e",
  },
  dark: {
    "--mantine-color-body": "#0f1217",
    "--mantine-color-text": "#e6edf3",
    "--mantine-color-dimmed": "#9da7b3",
    "--mantine-color-default-border": "#30363d",
    "--mantine-color-error": "#ff7b72",
  },
});

/** Mantine for the live app and the offline page, in the chosen light or dark. */
export function AppProviders({ children }: { children: ReactNode }) {
  const scheme = useResolvedScheme();
  return (
    <MantineProvider theme={mantineTheme} forceColorScheme={scheme} cssVariablesResolver={resolver}>
      {children}
    </MantineProvider>
  );
}
