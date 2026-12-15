import { addDays } from "./school-date";
import { ALL_FREE, type SlotStatus } from "./room-status";
import type { SlotNo } from "./periods";

// 予約の画面 (S06・S12) が使う、教室ごと・日付ごとの枠の状態 (2026-12-11)。「空き」でない枠だけを持つ(小さくするため。
// 持っていない枠は「空き」)。I/O はしない。

/** 空きでない枠だけ。 */
export type SparseStatuses = Partial<Record<SlotNo, SlotStatus>>;

/** 教室の ID → 日付 → 空きでない枠。 */
export type RoomWindows = Record<string, Record<string, SparseStatuses>>;

/** 全部の枠の状態から、空きでない枠だけを取り出す。 */
export function sparseStatuses(
  full: Record<SlotNo, SlotStatus>,
): SparseStatuses {
  const result: SparseStatuses = {};
  for (const [slot, status] of Object.entries(full)) {
    if (status.kind !== "free") result[Number(slot) as SlotNo] = status;
  }
  return result;
}

/**
 * ある教室・ある日の、8 枠全部の状態。読み込んだ範囲(今日から 30 日先まで)の外の日、教室が空、
 * 読み込んでいない教室は null(状態は出せない)。
 */
export function statusesOf(
  windows: RoomWindows | null,
  roomId: string,
  date: string,
  today: string,
  windowDays = 30,
): Record<SlotNo, SlotStatus> | null {
  if (windows === null || roomId === "") return null;
  if (date < today || date > addDays(today, windowDays)) return null;
  const room = windows[roomId];
  if (room === undefined) return null;
  return { ...ALL_FREE, ...(room[date] ?? {}) };
}
