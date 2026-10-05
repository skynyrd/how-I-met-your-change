import { Stack, Text, ThemeIcon, Title } from "@mantine/core";
import type { ReactNode } from "react";

/** Nothing to show yet, said calmly, with the way forward (DESIGN.md "Empty states"). */
export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Stack align="center" gap="sm" py={48} px="md" ta="center">
      {icon ? (
        <ThemeIcon size={44} radius="md" variant="light" color="gray">
          {icon}
        </ThemeIcon>
      ) : null}
      <Title order={3}>{title}</Title>
      {children ? (
        <Text c="dimmed" maw="32rem">
          {children}
        </Text>
      ) : null}
      {action}
    </Stack>
  );
}
