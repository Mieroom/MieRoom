import type { SlotNo } from "./periods";

// 枠の状態 (外部設計書 R4-1). No I/O here.

export type SlotStatus =
  | { kind: "free" }
  | { kind: "pending" }
  | { kind: "reserved" }
  | { kind: "lesson"; className: string }
  | { kind: "blocked" };

export type RoomKind = "HOMEROOM" | "FREE";

export type RoomRow = {
  id: string;
  name: string;
  building: string | null;
  kind: RoomKind;
  note: string | null;
  slots: Record<SlotNo, SlotStatus>;
};

export const ALL_FREE: Record<SlotNo, SlotStatus> = {
  1: { kind: "free" },
  2: { kind: "free" },
  3: { kind: "free" },
  4: { kind: "free" },
  5: { kind: "free" },
  6: { kind: "free" },
  7: { kind: "free" },
  8: { kind: "free" },
};

export function slotStatusLabel(status: SlotStatus): string {
  switch (status.kind) {
    case "free":
      return "空き";
    case "pending":
      return "仮予約あり";
    case "reserved":
      return "予約済み";
    case "lesson":
      return `授業(${status.className})`;
    case "blocked":
      return "使用止め";
  }
}
