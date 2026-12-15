import { z } from "zod";
import { MESSAGES } from "@/lib/messages";
import type { SlotNo } from "./periods";
import { normalizeInput, reservationInputSchema } from "./reservation-core";
import { formatDate, isSchoolDate } from "./school-date";
import { stripControl } from "./text";

// 予約を、まとめて申請する (2026-12-10)。1 件 = 教室・日付・枠・用途・備考(2026-12-11: 教室は件ごと。
// 代理入力の依頼者は、全部の件で共通)。1 件でも確認に通らなければ、全部断る。古い形(日付 1 つ。教室は
// 全体で 1 つ)も、そのまま受ける。I/O はしない。

/** 1 回にまとめて申請できる件数 */
export const MAX_RESERVATION_ENTRIES = 10;

const entrySchema = z.object({
  // 件ごとの教室。ないときは、全体の roomId を使う(古い形と、教室が 1 つの送り方)
  roomId: z.string().max(64).optional(),
  date: z.string().refine(isSchoolDate),
  slots: z.array(z.coerce.number().int().min(1).max(8)).max(8),
  purpose: z.string().max(20),
  note: z.string().max(2000),
});

const batchSchema = z.object({
  roomId: z.string().max(64).optional(),
  entries: z.array(entrySchema).min(1).max(MAX_RESERVATION_ENTRIES),
});

const requesterFields = {
  requesterId: z.string().max(64).optional(),
  requesterName: z.string().max(200).optional(),
};
const proxyBatchSchema = batchSchema.extend(requesterFields);
const proxySingleSchema = reservationInputSchema.extend(requesterFields);

export type BatchEntry = {
  roomId: string;
  date: string;
  slots: SlotNo[];
  purpose: string;
  note: string;
};

export type BatchInput = { entries: BatchEntry[] };

export type ProxyBatchInput = BatchInput & {
  requesterId?: string;
  requesterName?: string;
};

const hasEntries = (raw: unknown): boolean =>
  typeof raw === "object" &&
  raw !== null &&
  !Array.isArray(raw) &&
  Object.hasOwn(raw, "entries");

/** 前後の空白を取り、枠を小さい順・重ならない形にする。件に教室がなければ全体の教室を使う。どちらもなければ null。 */
function normalizeEntries(
  defaultRoomId: string | undefined,
  entries: readonly z.infer<typeof entrySchema>[],
): BatchEntry[] | null {
  const result: BatchEntry[] = [];
  for (const entry of entries) {
    const roomId = entry.roomId ?? defaultRoomId;
    if (roomId === undefined) return null;
    // 備考(自由入力)の NUL などの制御文字は、DB が受け付けず 500 になるので、先に取る (lib/domain/text.ts)。
    // 用途は、決まった 3 つから選ぶ項目なので、取らない: 「自(NUL)習」が「自習」に化けて通ってはいけない。
    // そのまま渡して、確認 (ME107) で断る。
    const { date, slots, purpose, note } = normalizeInput({
      ...entry,
      roomId,
      note: stripControl(entry.note),
    });
    result.push({ roomId, date, slots, purpose, note });
  }
  return result;
}

/** 申請の本文を読む。`entries`(最大 10 件。件ごとに roomId)の形と、古い形(`roomId`・`date`・`slots` など 1 件)の、どちらも。読めなければ null。 */
export function parseApplyBatch(raw: unknown): BatchInput | null {
  if (hasEntries(raw)) {
    const parsed = batchSchema.safeParse(raw);
    if (!parsed.success) return null;
    const entries = normalizeEntries(parsed.data.roomId, parsed.data.entries);
    return entries === null ? null : { entries };
  }
  const parsed = reservationInputSchema.safeParse(raw);
  if (!parsed.success) return null;
  const entries = normalizeEntries(parsed.data.roomId, [parsed.data]);
  return entries === null ? null : { entries };
}

/** 代理入力の本文。依頼者は、全部の件で共通。 */
export function parseProxyBatch(raw: unknown): ProxyBatchInput | null {
  if (hasEntries(raw)) {
    const parsed = proxyBatchSchema.safeParse(raw);
    if (!parsed.success) return null;
    const entries = normalizeEntries(parsed.data.roomId, parsed.data.entries);
    return entries === null
      ? null
      : {
          entries,
          requesterId: parsed.data.requesterId,
          requesterName: parsed.data.requesterName,
        };
  }
  const parsed = proxySingleSchema.safeParse(raw);
  if (!parsed.success) return null;
  const entries = normalizeEntries(parsed.data.roomId, [parsed.data]);
  return entries === null
    ? null
    : {
        entries,
        requesterId: parsed.data.requesterId,
        requesterName: parsed.data.requesterName,
      };
}

/** 同じ教室・同じ日で、枠が重なる 2 件の組(0 から数えた番号。小さい方が先)。 */
export function overlappingEntries(
  entries: readonly BatchEntry[],
): [number, number][] {
  const pairs: [number, number][] = [];
  for (let a = 0; a < entries.length; a += 1) {
    for (let b = a + 1; b < entries.length; b += 1) {
      if (
        entries[a].roomId === entries[b].roomId &&
        entries[a].date === entries[b].date &&
        entries[a].slots.some((slot) => entries[b].slots.includes(slot))
      ) {
        pairs.push([a, b]);
      }
    }
  }
  return pairs;
}

/**
 * 2 件以上のときは、どの件のことかを、文の前に付ける: 「2件目(12/10(木)): …」。1 件だけなら、そのまま。
 * 教室名を渡したとき(教室が複数のとき)は、「2件目(302 12/10(木)): …」。
 */
export function withEntryPrefix(
  message: string,
  index: number,
  total: number,
  date: string,
  today: string,
  roomName?: string,
): string {
  const label = `${roomName ? `${roomName} ` : ""}${formatDate(date, today)}`;
  return total > 1 ? `${index + 1}件目(${label}): ${message}` : message;
}

export const overlapMessage = (a: number, b: number) =>
  MESSAGES.ME112(a + 1, b + 1);

/** 画面の、どの項目の下に出すか(申請の確認 R4-5 の ME コード → 項目)。サーバーとブラウザの両方で使う。 */
export type IssueField =
  "room" | "date" | "slots" | "purpose" | "note" | "requester" | "general";

export const ISSUE_FIELD: Record<string, IssueField> = {
  ME101: "date",
  ME102: "date",
  ME103: "date",
  ME104: "slots",
  ME105: "slots",
  ME106: "slots",
  ME107: "purpose",
  ME108: "note",
  ME109: "room",
  ME111: "note",
  ME112: "slots",
};

// ---------------------------------------------------------------- 入力中の予約(一覧と、入力欄)

/** いまの入力欄の内容。枠を 1 つも選んでいなければ「空」(null)。枠は小さい順、用途・備考は前後の空白を取る。 */
export function currentEntry(input: {
  roomId: string;
  date: string;
  slots: Iterable<number>;
  purpose: string;
  note: string;
}): BatchEntry | null {
  const slots = [...new Set(input.slots)].sort((a, b) => a - b) as SlotNo[];
  if (slots.length === 0) return null;
  return {
    roomId: input.roomId,
    date: input.date,
    slots,
    purpose: input.purpose.trim(),
    note: input.note.trim(),
  };
}

/**
 * 入力欄の内容を、いまの 1 件として数えるか。「次の予約へ」のあと、枠と日付は入力欄に残る(用途と備考は空)。
 * 一覧の最後の予約と同じ教室・日付・枠で、用途も備考も空のままなら、まだ次の予約を入れていないので、数えない(null)。
 * 日付・枠を変えるか、用途か備考を入れたら、数える。
 */
export function pendingEntry(
  staged: readonly BatchEntry[],
  input: {
    roomId: string;
    date: string;
    slots: Iterable<number>;
    purpose: string;
    note: string;
  },
): BatchEntry | null {
  const entry = currentEntry(input);
  if (entry === null) return null;
  const last = staged[staged.length - 1];
  if (
    last !== undefined &&
    entry.purpose === "" &&
    entry.note === "" &&
    last.roomId === entry.roomId &&
    last.date === entry.date &&
    last.slots.length === entry.slots.length &&
    last.slots.every((n, i) => n === entry.slots[i])
  ) {
    return null;
  }
  return entry;
}

/** 送る件: 追加した予約(一覧)の並びのあとに、入力欄の内容(あれば)。 */
export function entriesToSend(
  staged: readonly BatchEntry[],
  current: BatchEntry | null,
): BatchEntry[] {
  return current ? [...staged, current] : [...staged];
}

/** 「次の予約へ」を押せるか: 入力欄に内容があり、一覧が上限に達していない。 */
export function canAddToList(
  stagedCount: number,
  current: BatchEntry | null,
): boolean {
  return current !== null && stagedCount < MAX_RESERVATION_ENTRIES;
}

/**
 * 「次の予約へ」を押せるか。S04 でチェックして来たとき(pickCount > 0)は、選んだ件数までしか登録できない:
 * まだ入力していない件(queueCount)があれば、次の件を出すので押せる。なければ、一覧といまの入力で、選んだ件数に
 * 達したら押せない(申請・保存だけ)。チェックなしで開いたとき(pickCount = 0)は、これまでどおり(上限 10 件まで)。
 */
export function canGoNext(input: {
  stagedCount: number;
  current: BatchEntry | null;
  queueCount: number;
  pickCount: number;
}): boolean {
  if (!canAddToList(input.stagedCount, input.current)) return false;
  if (input.pickCount <= 0 || input.queueCount > 0) return true;
  return input.stagedCount + 1 < input.pickCount;
}

/** 一覧から、1 件消す(範囲外の番号なら、何も消さない)。元の配列は変えない。 */
export function removeEntry(
  staged: readonly BatchEntry[],
  index: number,
): BatchEntry[] {
  return staged.filter((_, i) => i !== index);
}

/** 「申請する」の文字: 2 件以上のときだけ、件数を付ける。 */
export function submitButtonLabel(label: string, total: number): string {
  return total > 1 ? `${label}(${total}件)` : label;
}
