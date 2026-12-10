import "server-only";
import {
  checkApplication,
  canWithdraw,
  slotStatuses,
  type ApplicationIssue,
} from "@/lib/domain/reservation-core";
import {
  overlapMessage,
  overlappingEntries,
  parseApplyBatch,
  withEntryPrefix,
  type BatchEntry,
} from "@/lib/domain/reservation-batch";
import type { SlotNo } from "@/lib/domain/periods";
import { applicationMessage } from "@/lib/domain/reservation-text";
import { ALL_FREE } from "@/lib/domain/room-status";
import {
  addDays,
  dateColumnToText,
  schoolToday,
  textToDateColumn,
} from "@/lib/domain/school-date";
import { lessonSlotsByRoom } from "@/lib/domain/timetable-read";
import { MESSAGES } from "@/lib/messages";
import { getDb } from "./db";
import { listSchoolClosures } from "./queries/common";
import { loadDayOverlays, toStored } from "./queries/reservations";
import type { CurrentUser } from "./session";

// Writing 予約 (S06, S07). The routes have already checked the site, the sign-in and the role;
// the rules (R4-2〜R4-5) are checked again here, on the server, for every request.

export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type IssueView = {
  code: string;
  /** まとめて申請したとき、どの件か(0 から数える)。1 件だけのときは、ない。 */
  entry?: number;
  field:
    "room" | "date" | "slots" | "purpose" | "note" | "requester" | "general";
  message: string;
};

export const FIELD: Record<ApplicationIssue["code"], IssueView["field"]> = {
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
};

export type ApplyResult =
  | { kind: "created"; id: string; ids: string[] }
  | { kind: "invalid"; issues: IssueView[] }
  | { kind: "bad_request" };

/**
 * The state of the room's slots that are fixed (授業 and 使用止め), for the checks. Reservations
 * are left out: other requests and approved reservations on the same slots are only warnings.
 */
export async function loadFixedSlots(roomId: string, date: string, now: Date) {
  const db = getDb();
  const [lessons, overlays] = await Promise.all([
    db.lesson.findMany({
      where: { roomId, date: textToDateColumn(date) },
      select: {
        roomId: true,
        startMinutes: true,
        endMinutes: true,
        cancelled: true,
        class: { select: { name: true } },
      },
    }),
    loadDayOverlays(date, roomId),
  ]);
  const byRoom = lessonSlotsByRoom(
    lessons.map(({ class: owner, ...lesson }) => ({
      ...lesson,
      className: owner.name,
    })),
  );
  return slotStatuses({
    lessonSlots: byRoom.get(roomId) ?? ALL_FREE,
    blockedPeriods: overlays.blockedPeriods.get(roomId),
    now,
  });
}

/**
 * R4-2〜R4-5 を、まとめて申請した全部の件について確認する。教室が使えないこと (ME109) は 1 回だけ。
 * 同じ日で枠が重なる 2 件 (ME112) も、ここで見つける。1 件でも出れば、全部断る(呼ぶ側)。
 */
export async function checkBatch(
  room: { id: string } | null,
  entries: readonly BatchEntry[],
  now: Date,
): Promise<IssueView[]> {
  const today = schoolToday(now);
  const dates = [...new Set(entries.map((entry) => entry.date))].sort();
  const [fixedList, closures] = await Promise.all([
    Promise.all(
      dates.map((date) =>
        room ? loadFixedSlots(room.id, date, now) : Promise.resolve(ALL_FREE),
      ),
    ),
    listSchoolClosures(addDays(dates[0], -60), dates[dates.length - 1]),
  ]);
  const fixedByDate = new Map(dates.map((date, i) => [date, fixedList[i]]));
  const many = entries.length > 1;
  const issues: IssueView[] = [];
  entries.forEach((entry, index) => {
    for (const issue of checkApplication({
      roomActive: room !== null,
      date: entry.date,
      slots: entry.slots,
      purpose: entry.purpose,
      note: entry.note,
      slotStatuses: fixedByDate.get(entry.date)!,
      now,
      closures,
    })) {
      // 教室のことは、全部の件で同じなので、1 回だけ
      if (index > 0 && issue.code === "ME109") continue;
      const message = applicationMessage(issue, { date: entry.date, today });
      issues.push({
        code: issue.code,
        ...(many ? { entry: index } : {}),
        field: FIELD[issue.code],
        message: withEntryPrefix(
          message,
          index,
          entries.length,
          entry.date,
          today,
        ),
      });
    }
  });
  for (const [a, b] of overlappingEntries(entries)) {
    issues.push({
      code: "ME112",
      entry: b,
      field: "slots",
      message: overlapMessage(a, b),
    });
  }
  return issues;
}

/**
 * S06: an application by the signed-in user. `raw` is whatever the client sent: one reservation (the old
 * shape) or `entries` (まとめて、最大 10 件。全部通らなければ全部断る。通れば、全部を 1 回の処理で作る)。
 */
export async function createReservation(
  user: CurrentUser,
  raw: unknown,
  now: Date,
): Promise<ApplyResult> {
  const batch = parseApplyBatch(raw);
  if (batch === null) return { kind: "bad_request" };

  const db = getDb();
  const room = UUID.test(batch.roomId)
    ? await db.room.findFirst({
        where: { id: batch.roomId, active: true },
        select: { id: true },
      })
    : null;

  const issues = await checkBatch(room, batch.entries, now);
  if (issues.length > 0 || room === null) {
    return { kind: "invalid", issues };
  }

  const created = await db.$transaction(
    batch.entries.map((entry) =>
      db.reservation.create({
        data: {
          roomId: room.id,
          date: textToDateColumn(entry.date),
          purpose: entry.purpose,
          note: entry.note,
          status: "PENDING",
          proxy: false,
          applicantId: user.id,
          applicantName: user.name.slice(0, 100),
          slots: { create: entry.slots.map((slot) => ({ slot })) },
        },
        select: { id: true },
      }),
    ),
  );
  return {
    kind: "created",
    id: created[0].id,
    ids: created.map((item) => item.id),
  };
}

export type WithdrawResult =
  | { kind: "withdrawn" }
  | { kind: "refused"; message: string }
  | { kind: "not_found" };

/** S07 「取り下げ」: only the applicant, only while waiting and before the first slot starts. */
export async function withdrawReservation(
  user: CurrentUser,
  id: unknown,
  now: Date,
): Promise<WithdrawResult> {
  if (typeof id !== "string" || !UUID.test(id)) return { kind: "not_found" };
  const db = getDb();
  const reservation = await db.reservation.findFirst({
    where: { id, applicantId: user.id },
    select: { date: true, status: true, slots: { select: { slot: true } } },
  });
  if (reservation === null) return { kind: "not_found" };

  const check = canWithdraw({
    stored: toStored(reservation.status),
    date: dateColumnToText(reservation.date),
    slots: reservation.slots.map((row) => row.slot) as SlotNo[],
    now,
  });
  if (check !== "ok") return { kind: "refused", message: MESSAGES.ME110 };

  // Only while it is still waiting: if a teacher answered in the meantime, nothing changes.
  const changed = await db.reservation.updateMany({
    where: { id, applicantId: user.id, status: "PENDING" },
    data: { status: "WITHDRAWN" },
  });
  return changed.count === 1
    ? { kind: "withdrawn" }
    : { kind: "refused", message: MESSAGES.ME110 };
}
