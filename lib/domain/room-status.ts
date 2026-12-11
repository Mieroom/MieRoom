import type { SlotNo } from "./periods";

// 枠の状態 (外部設計書 R4-1). No I/O here.

export type SlotStatus =
  | { kind: "free" }
  | { kind: "pending" }
  | { kind: "reserved" }
  | { kind: "lesson"; className: string }
  | { kind: "blocked" };

/** A slot that can be reserved: everything except 授業 and 使用止め (R4-1; 仮予約あり and 予約済み still take an application). S04 の「チェックを出す枠」も、これと同じ. */
export const isSelectable = (status: SlotStatus): boolean =>
  status.kind !== "lesson" && status.kind !== "blocked";

/**
 * S04 の表で、枠の下にチェックを出すか。S06 で選べる枠(isSelectable)のうち、学生には、予約済みを出さない
 * (承認済みの枠への申請は、まず通らない)。先生・時間割管理者(canProxy)は、合同で使うなど意図して重ねることがあるので、出す。
 * 学生が URL で直接 S06 を開けば、予約済みの枠も選べる(サーバーの規則 R4-5 は変えない)。
 */
export const isPickable = (status: SlotStatus, canProxy: boolean): boolean =>
  isSelectable(status) && (canProxy || status.kind !== "reserved");

/**
 * S04 でチェックして来たとき (S06・S12): the checked slots stay checked, those that can be reserved only
 * (授業・使用止めの枠は、URL で指定されても選ばない). Each slot once, in order. Otherwise nothing is checked.
 */
export function initialSlots(
  statuses: Record<SlotNo, SlotStatus> | null,
  slotNos: readonly SlotNo[],
): SlotNo[] {
  if (statuses === null) return [];
  return [...new Set(slotNos)]
    .filter((slotNo) => isSelectable(statuses[slotNo]))
    .sort((a, b) => a - b);
}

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
