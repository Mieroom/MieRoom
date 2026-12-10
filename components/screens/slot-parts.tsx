import { Badge, type BadgeKind } from "@/components/ui/parts";
import { slotStatusLabel, type SlotStatus } from "@/lib/domain/room-status";

// S04 の時限表と、S06 の枠の一覧で使う、枠の状態の表示 (どちらからも使うので、別のファイルにしている)。

const STATUS_KIND: Record<SlotStatus["kind"], BadgeKind> = {
  free: "available",
  pending: "warning",
  reserved: "busy",
  lesson: "neutral",
  blocked: "error",
};

export function SlotBadge({ status }: { status: SlotStatus }) {
  return (
    <Badge kind={STATUS_KIND[status.kind]}>{slotStatusLabel(status)}</Badge>
  );
}

/**
 * A slot's status in a narrow cell or card: a lesson shows a short 授業 badge with the
 * class name on its own line below, so a long class name wraps instead of widening the
 * column (S04 時限表) or overflowing the card. Other statuses are the plain badge.
 */
export function SlotStatusDetail({
  status,
  align = "start",
}: {
  status: SlotStatus;
  align?: "start" | "end";
}) {
  if (status.kind !== "lesson") return <SlotBadge status={status} />;
  return (
    <span
      className={`flex min-w-0 flex-col gap-0.5 ${align === "end" ? "items-end text-right" : "items-start"}`}
    >
      <Badge kind={STATUS_KIND.lesson}>授業</Badge>
      <span className="whitespace-normal text-[11px] leading-snug text-muted">
        {status.className}
      </span>
    </span>
  );
}
