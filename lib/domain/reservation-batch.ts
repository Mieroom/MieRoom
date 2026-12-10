import { z } from "zod";
import { MESSAGES } from "@/lib/messages";
import type { SlotNo } from "./periods";
import { normalizeInput, reservationInputSchema } from "./reservation-core";
import { formatDate, isSchoolDate } from "./school-date";

// 予約を、まとめて申請する (2026-12-10)。1 件 = 日付・枠・用途・備考。教室(と、代理入力の依頼者)は、
// 全部の件で共通。1 件でも確認に通らなければ、全部断る。古い形(日付 1 つ)も、そのまま受ける。I/O はしない。

/** 1 回にまとめて申請できる件数 */
export const MAX_RESERVATION_ENTRIES = 10;

const entrySchema = z.object({
  date: z.string().refine(isSchoolDate),
  slots: z.array(z.coerce.number().int().min(1).max(8)).max(8),
  purpose: z.string().max(20),
  note: z.string().max(2000),
});

const batchSchema = z.object({
  roomId: z.string().max(64),
  entries: z.array(entrySchema).min(1).max(MAX_RESERVATION_ENTRIES),
});

const requesterFields = {
  requesterId: z.string().max(64).optional(),
  requesterName: z.string().max(200).optional(),
};
const proxyBatchSchema = batchSchema.extend(requesterFields);
const proxySingleSchema = reservationInputSchema.extend(requesterFields);

export type BatchEntry = {
  date: string;
  slots: SlotNo[];
  purpose: string;
  note: string;
};

export type BatchInput = { roomId: string; entries: BatchEntry[] };

export type ProxyBatchInput = BatchInput & {
  requesterId?: string;
  requesterName?: string;
};

const hasEntries = (raw: unknown): boolean =>
  typeof raw === "object" &&
  raw !== null &&
  !Array.isArray(raw) &&
  Object.hasOwn(raw, "entries");

/** 前後の空白を取り、枠を小さい順・重ならない形にする。 */
function normalizeEntries(
  roomId: string,
  entries: readonly z.infer<typeof entrySchema>[],
): BatchEntry[] {
  return entries.map((entry) => {
    const { date, slots, purpose, note } = normalizeInput({
      roomId,
      ...entry,
    });
    return { date, slots, purpose, note };
  });
}

/** 申請の本文を読む。`entries`(最大 10 件)の形と、古い形(`date`・`slots` など 1 件)の、どちらも。読めなければ null。 */
export function parseApplyBatch(raw: unknown): BatchInput | null {
  if (hasEntries(raw)) {
    const parsed = batchSchema.safeParse(raw);
    return parsed.success
      ? {
          roomId: parsed.data.roomId,
          entries: normalizeEntries(parsed.data.roomId, parsed.data.entries),
        }
      : null;
  }
  const parsed = reservationInputSchema.safeParse(raw);
  if (!parsed.success) return null;
  return {
    roomId: parsed.data.roomId,
    entries: normalizeEntries(parsed.data.roomId, [parsed.data]),
  };
}

/** 代理入力の本文。依頼者は、全部の件で共通。 */
export function parseProxyBatch(raw: unknown): ProxyBatchInput | null {
  if (hasEntries(raw)) {
    const parsed = proxyBatchSchema.safeParse(raw);
    return parsed.success
      ? {
          roomId: parsed.data.roomId,
          entries: normalizeEntries(parsed.data.roomId, parsed.data.entries),
          requesterId: parsed.data.requesterId,
          requesterName: parsed.data.requesterName,
        }
      : null;
  }
  const parsed = proxySingleSchema.safeParse(raw);
  if (!parsed.success) return null;
  return {
    roomId: parsed.data.roomId,
    entries: normalizeEntries(parsed.data.roomId, [parsed.data]),
    requesterId: parsed.data.requesterId,
    requesterName: parsed.data.requesterName,
  };
}

/** 同じ日で、枠が重なる 2 件の組(0 から数えた番号。小さい方が先)。 */
export function overlappingEntries(
  entries: readonly BatchEntry[],
): [number, number][] {
  const pairs: [number, number][] = [];
  for (let a = 0; a < entries.length; a += 1) {
    for (let b = a + 1; b < entries.length; b += 1) {
      if (
        entries[a].date === entries[b].date &&
        entries[a].slots.some((slot) => entries[b].slots.includes(slot))
      ) {
        pairs.push([a, b]);
      }
    }
  }
  return pairs;
}

/** 2 件以上のときは、どの件のことかを、文の前に付ける: 「2件目(12/10(木)): …」。1 件だけなら、そのまま。 */
export function withEntryPrefix(
  message: string,
  index: number,
  total: number,
  date: string,
  today: string,
): string {
  return total > 1
    ? `${index + 1}件目(${formatDate(date, today)}): ${message}`
    : message;
}

export const overlapMessage = (a: number, b: number) =>
  MESSAGES.ME112(a + 1, b + 1);
