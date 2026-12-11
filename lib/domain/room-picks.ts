import type { SlotNo } from "./periods";
import { MAX_RESERVATION_ENTRIES } from "./reservation-batch";
import { isSchoolDate } from "./school-date";

// S04 で選んだ枠 (2026-12-11)。教室と日付をまたいで持ち、まとめて S06・S12 に渡す。I/O はしない。
// 選んだ枠は、「教室×日付」ごとに、枠の番号の並び。S06・S12 に渡すときは、続いた枠ごとに 1 件(run)に分ける
// (続いていない枠は別の予約。用途が別のこともある)。

/** 教室 × 日付 → 選んだ枠(小さい順) */
export type Picks = Record<string, SlotNo[]>;

/** 続いた枠の 1 まとまり = 予約の 1 件。 */
export type Run = { roomId: string; date: string; slots: SlotNo[] };

const SEP = "|";
const ID_FORMAT = /^[A-Za-z0-9_-]{1,64}$/;

export const pickKey = (roomId: string, date: string): string =>
  `${roomId}${SEP}${date}`;

/** 枠の番号を、続いたまとまりに分ける。小さい順・重ならない。 */
export function slotRuns(slots: readonly number[]): SlotNo[][] {
  const sorted = [...new Set(slots)].sort((a, b) => a - b);
  const runs: SlotNo[][] = [];
  for (const slot of sorted) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === slot - 1) last.push(slot as SlotNo);
    else runs.push([slot as SlotNo]);
  }
  return runs;
}

/** チェックを入れる / 外す。空になった組は消す。元は変えない。 */
export function togglePick(
  picks: Picks,
  roomId: string,
  date: string,
  slotNo: SlotNo,
): Picks {
  const key = pickKey(roomId, date);
  const current = picks[key] ?? [];
  const next = current.includes(slotNo)
    ? current.filter((slot) => slot !== slotNo)
    : [...current, slotNo].sort((a, b) => a - b);
  const result = { ...picks };
  if (next.length === 0) delete result[key];
  else result[key] = next;
  return result;
}

/** 選んだ枠を、続いた枠ごとの件に分ける。日付の順、同じ日は教室の ID の順。 */
export function picksToRuns(picks: Picks): Run[] {
  const runs: Run[] = [];
  for (const [key, slots] of Object.entries(picks)) {
    const [roomId, date] = key.split(SEP);
    for (const run of slotRuns(slots)) runs.push({ roomId, date, slots: run });
  }
  return runs.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.roomId.localeCompare(b.roomId) ||
      a.slots[0] - b.slots[0],
  );
}

export const runCount = (picks: Picks): number => picksToRuns(picks).length;

/** この枠を新しく選ぶと、件(続いた枠のまとまり)が上限(10)を超えるか。外す操作は、超えない。 */
export function wouldExceed(
  picks: Picks,
  roomId: string,
  date: string,
  slotNo: SlotNo,
): boolean {
  const key = pickKey(roomId, date);
  if ((picks[key] ?? []).includes(slotNo)) return false;
  return (
    runCount(togglePick(picks, roomId, date, slotNo)) > MAX_RESERVATION_ENTRIES
  );
}

/** 申請できる範囲(今日から last まで)の外の日付の枠は、外す。 */
export function prunePicks(picks: Picks, today: string, last: string): Picks {
  const result: Picks = {};
  for (const [key, slots] of Object.entries(picks)) {
    const date = key.split(SEP)[1];
    if (date >= today && date <= last) result[key] = slots;
  }
  return result;
}

/** 教室を全部外す・ある教室の選択を外す、ではなく、1 件(run)を外す。 */
export function removeRun(picks: Picks, run: Run): Picks {
  const key = pickKey(run.roomId, run.date);
  const rest = (picks[key] ?? []).filter((slot) => !run.slots.includes(slot));
  const result = { ...picks };
  if (rest.length === 0) delete result[key];
  else result[key] = rest;
  return result;
}

// ---------------------------------------------------------------- ブラウザの保存(sessionStorage の文字)

export const serializePicks = (picks: Picks): string => JSON.stringify(picks);

/** 保存した文字を読む。形が違うもの・日付でないものは、読み捨てる(書き換えられていても、安全な形に)。 */
export function parsePicks(raw: string | null): Picks {
  if (raw === null || raw === "") return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return {};
  }
  const result: Picks = {};
  for (const [key, value] of Object.entries(data)) {
    const [roomId, date, extra] = key.split(SEP);
    if (extra !== undefined || !ID_FORMAT.test(roomId ?? "")) continue;
    if (!isSchoolDate(date)) continue;
    if (!Array.isArray(value)) continue;
    const slots = [...new Set(value)]
      .filter(
        (slot): slot is SlotNo =>
          typeof slot === "number" &&
          Number.isInteger(slot) &&
          slot >= 1 &&
          slot <= 8,
      )
      .sort((a, b) => a - b);
    if (slots.length > 0) result[pickKey(roomId, date)] = slots;
  }
  return result;
}

// ---------------------------------------------------------------- S06・S12 に渡す URL の文字

/** 例: `ROOM.2026-12-14.12,ROOM2.2026-12-16.4`(教室.日付.枠の数字を並べたもの。件はカンマで区切る) */
export function entriesParam(runs: readonly Run[]): string {
  return runs
    .map((run) => `${run.roomId}.${run.date}.${run.slots.join("")}`)
    .join(",");
}

/**
 * URL の文字を読む。形が違う件は読み捨てる。上限(10 件)を超える分も捨てる。続いた枠だけを 1 件にする
 * (続いていない枠は、続いた枠ごとに別の件に分ける)。教室が実際にあるかは、呼ぶ側が確かめる。
 */
export function parseEntriesParam(raw: string | undefined): Run[] {
  if (raw === undefined || raw === "" || raw.length > 2000) return [];
  // 同じ教室・同じ日の枠は、重ねて渡されても 1 つにまとめる(S04 の選びと同じ形。重なる 2 件は作らない)
  const groups = new Map<string, Run & { all: Set<number> }>();
  for (const piece of raw.split(",")) {
    const [roomId, date, digits, extra] = piece.split(".");
    if (extra !== undefined || !ID_FORMAT.test(roomId ?? "")) continue;
    if (!isSchoolDate(date) || !/^[1-8]{1,8}$/.test(digits ?? "")) continue;
    const key = pickKey(roomId, date);
    const group = groups.get(key) ?? {
      roomId,
      date,
      slots: [],
      all: new Set(),
    };
    for (const digit of digits) group.all.add(Number(digit));
    groups.set(key, group);
  }
  const runs: Run[] = [];
  for (const { roomId, date, all } of groups.values()) {
    for (const run of slotRuns([...all]))
      runs.push({ roomId, date, slots: run });
  }
  return runs.slice(0, MAX_RESERVATION_ENTRIES);
}

/**
 * S06・S12 が URL の件を使う前の整理。教室が実際にない件は捨て、選べなくなった枠(授業・使用止め)は外す。
 * 枠が 1 つも残らない件は捨てる。外した枠の数も返す(画面で知らせる)。
 * `usable` は、その教室・日付で、選べる枠だけを返す(枠の状態を読んでいない日は、そのまま返す)。
 */
export function resolveRuns(
  runs: readonly Run[],
  knownRooms: ReadonlySet<string>,
  usable: (run: Run) => SlotNo[],
): { queue: Run[]; dropped: number } {
  const queue: Run[] = [];
  let dropped = 0;
  for (const run of runs) {
    if (!knownRooms.has(run.roomId)) {
      dropped += run.slots.length;
      continue;
    }
    const slots = usable(run);
    dropped += run.slots.length - slots.length;
    if (slots.length > 0) queue.push({ ...run, slots });
  }
  return { queue, dropped };
}
