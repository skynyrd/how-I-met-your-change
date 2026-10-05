import { ActionIcon, Menu, Tooltip } from "@mantine/core";
import { IconCheck, IconDeviceDesktop, IconMoon, IconSun } from "@tabler/icons-react";
import { THEMES } from "../design/themes";
import { offeredThemes, useTheme } from "../ui/hooks";

const ICONS: Record<string, typeof IconSun> = {
  system: IconDeviceDesktop,
  light: IconSun,
  dark: IconMoon,
};

/** Light, dark, or the system's: one menu in the header. */
export function ThemeMenu() {
  const [theme, setTheme] = useTheme();
  const offer = offeredThemes();
  const entries = [{ id: "system", name: "System" }, ...THEMES].filter(
    (t) => !offer || offer.includes(t.id),
  );
  if (entries.length < 2) return null;
  const current = entries.find((t) => t.id === theme) ?? entries[0]!;
  const Icon = ICONS[current.id] ?? IconSun;
  return (
    <Menu position="bottom-end" width={170} shadow="md" withinPortal>
      <Menu.Target>
        <Tooltip label="Theme">
          <ActionIcon size="lg" aria-label={`Theme · ${current.name}`}>
            <Icon size={18} stroke={1.8} />
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown>
        {entries.map((t) => {
          const ItemIcon = ICONS[t.id] ?? IconSun;
          const chosen = t.id === current.id;
          return (
            <Menu.Item
              key={t.id}
              aria-current={chosen ? "true" : undefined}
              leftSection={<ItemIcon size={16} stroke={1.8} />}
              rightSection={chosen ? <IconCheck size={14} aria-hidden /> : null}
              onClick={() => setTheme(t.id)}
            >
              {t.name}
            </Menu.Item>
          );
        })}
      </Menu.Dropdown>
    </Menu>
  );
}
