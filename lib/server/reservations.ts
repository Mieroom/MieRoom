import "server-only";
import {
  checkApplication,
  canWithdraw,
  slotStatuses,
  type ApplicationIssue,
} from "@/lib/domain/reservation-core";
import {
  ISSUE_FIELD,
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

export const FIELD: Record<ApplicationIssue["code"], IssueView["field"]> =
  ISSUE_FIELD as Record<ApplicationIssue["code"], IssueView["field"]>;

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

export type ActiveRoom = { id: string; name: string };

/** 使える(有効な)教室を、まとめて 1 回で読む。形が違う ID と、ない・無効な教室は、入らない。 */
export async function loadActiveRooms(
  roomIds: readonly string[],
): Promise<Map<string, ActiveRoom>> {
  const ids = [...new Set(roomIds)].filter((id) => UUID.test(id));
  if (ids.length === 0) return new Map();
  const rows = await getDb().room.findMany({
    where: { id: { in: ids }, active: true },
    select: { id: true, name: true },
  });
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * R4-2〜R4-5 を、まとめて申請した全部の件について確認する。教室が使えないこと (ME109) は、教室ごとに 1 回だけ。
 * 同じ教室・同じ日で枠が重なる 2 件 (ME112) も、ここで見つける。1 件でも出れば、全部断る(呼ぶ側)。
 * 教室が複数あるときは、理由の前に教室名も付ける。
 */
export async function checkBatch(
  rooms: ReadonlyMap<string, ActiveRoom>,
  entries: readonly BatchEntry[],
  now: Date,
): Promise<IssueView[]> {
  const today = schoolToday(now);
  const dates = [...new Set(entries.map((entry) => entry.date))].sort();
  const pairs = [
    ...new Set(
      entries
        .filter((entry) => rooms.has(entry.roomId))
        .map((entry) => `${entry.roomId}|${entry.date}`),
    ),
  ];
  const [fixedList, closures] = await Promise.all([
    Promise.all(
      pairs.map((pair) => {
        const [roomId, date] = pair.split("|");
        return loadFixedSlots(roomId, date, now);
      }),
    ),
    listSchoolClosures(addDays(dates[0], -60), dates[dates.length - 1]),
  ]);
  const fixedByPair = new Map(pairs.map((pair, i) => [pair, fixedList[i]]));
  const many = entries.length > 1;
  const manyRooms = new Set(entries.map((entry) => entry.roomId)).size > 1;
  const reportedRooms = new Set<string>();
  const issues: IssueView[] = [];
  entries.forEach((entry, index) => {
    const room = rooms.get(entry.roomId);
    const roomName = manyRooms ? room?.name : undefined;
    for (const issue of checkApplication({
      roomActive: room !== undefined,
      date: entry.date,
      slots: entry.slots,
      purpose: entry.purpose,
      note: entry.note,
      slotStatuses:
        fixedByPair.get(`${entry.roomId}|${entry.date}`) ?? ALL_FREE,
      now,
      closures,
    })) {
      // 教室のことは、教室ごとに 1 回だけ
      if (issue.code === "ME109") {
        if (reportedRooms.has(entry.roomId)) continue;
        reportedRooms.add(entry.roomId);
      }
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
          roomName,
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
 * shape) or `entries` (まとめて、最大 10 件。件ごとに教室。全部通らなければ全部断る。通れば、全部を 1 回の処理で作る)。
 */
export async function createReservation(
  user: CurrentUser,
  raw: unknown,
  now: Date,
): Promise<ApplyResult> {
  const batch = parseApplyBatch(raw);
  if (batch === null) return { kind: "bad_request" };

  const db = getDb();
  const rooms = await loadActiveRooms(batch.entries.map((e) => e.roomId));

  const issues = await checkBatch(rooms, batch.entries, now);
  if (issues.length > 0) return { kind: "invalid", issues };

  const created = await db.$transaction(
    batch.entries.map((entry) =>
      db.reservation.create({
        data: {
          roomId: entry.roomId,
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
