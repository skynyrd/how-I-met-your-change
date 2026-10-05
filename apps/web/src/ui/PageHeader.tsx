import { Group, Stack, Text, Title } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * The top of every page (DESIGN.md "Page header"): a small label, the h1, an
 * optional one-line description, and the page's actions on the right.
 */
export function PageHeader({
  kicker,
  title,
  description,
  actions,
  titleId,
}: {
  kicker?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  titleId?: string;
}) {
  return (
    <Group justify="space-between" align="flex-end" wrap="wrap" gap="md" mb="xl">
      <Stack gap={6} style={{ minWidth: 0, flex: "1 1 24rem" }}>
        {kicker ? (
          <Text size="xs" fw={600} c="dimmed" tt="uppercase" lts="0.04em" className="page-kicker">
            {kicker}
          </Text>
        ) : null}
        <Title order={1} className="page-title" id={titleId}>
          {title}
        </Title>
        {description ? (
          <Text c="dimmed" size="md" maw="46rem">
            {description}
          </Text>
        ) : null}
      </Stack>
      {actions ? <Group gap="sm">{actions}</Group> : null}
    </Group>
  );
}
