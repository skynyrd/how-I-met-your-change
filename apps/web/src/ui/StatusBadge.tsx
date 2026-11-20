import { Badge } from "@mantine/core";

const LOOK: Record<string, { color: string; label: string }> = {
  complete: { color: "teal", label: "Complete" },
  partial: { color: "yellow", label: "Partial" },
  failed: { color: "red", label: "Failed" },
  running: { color: "indigo", label: "Being told" },
  waiting: { color: "yellow", label: "Waiting for your OK" },
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const look = LOOK[status] ?? { color: "gray", label: status };
  return (
    <Badge color={look.color} variant="light" size="sm">
      {label ?? look.label}
    </Badge>
  );
}
