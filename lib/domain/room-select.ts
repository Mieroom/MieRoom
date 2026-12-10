// S04 の時限表: 予約したい枠のチェックと、「予約」の行き先 (2026-12-10)。I/O はしない。

import { withQuery } from "../url";
import type { SlotNo } from "./periods";

/** チェックを入れる / 外す。小さい順に保つ。 */
export function toggleSlot(
  current: readonly SlotNo[],
  slotNo: SlotNo,
): SlotNo[] {
  return current.includes(slotNo)
    ? current.filter((item) => item !== slotNo)
    : [...current, slotNo].sort((a, b) => a - b);
}

/**
 * 教室名の下の「予約」の行き先。チェックした枠があれば ?slot=1,2 で渡す(S06・S12 で、その枠にチェックが入る)。
 * なければ、教室と日付だけ。先生・時間割管理者は、代理入力 (S12)。
 */
export function reserveHref(input: {
  roomId: string;
  date: string;
  slots: readonly SlotNo[];
  proxy: boolean;
}): string {
  return withQuery(
    input.proxy ? "/teacher/reservations/new" : "/reservations/new",
    {
      room: input.roomId,
      date: input.date,
      slot: input.slots.length > 0 ? input.slots.join(",") : null,
    },
  );
}
