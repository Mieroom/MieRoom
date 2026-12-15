import "server-only";
import type { ClosureItem } from "@/lib/domain/closures";
import { teacherLocationView } from "@/lib/domain/gateway-event";
import { isGatewayStale, lastConfirmedAt } from "@/lib/domain/gateway-liveness";
import { ALL_FREE, type RoomRow } from "@/lib/domain/room-status";
import {
  APPLICATION_WINDOW_DAYS,
  firstApplicableDate,
} from "@/lib/domain/reservation-rules";
import {
  addDays,
  dateColumnToText,
  schoolToday,
  textToDateColumn,
} from "@/lib/domain/school-date";
import type { TeacherRow } from "@/components/screens/teachers-view";
import { getDb } from "../db";

// What the screens every signed-in person can open read from the database.
// Only the columns a screen shows are selected. Callers check the role first.

/** 年度 Y に存在していて、有効なクラス (R5-4, R6-3). */
export function inYear(year: number) {
  return {
    active: true,
    startYear: { lte: year },
    OR: [{ endYear: null }, { endYear: { gte: year } }],
  };
}

export function listClassesForYear(year: number) {
  return getDb().schoolClass.findMany({
    where: inYear(year),
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function listActiveSubjects() {
  return getDb().subject.findMany({
    where: { active: true },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function listActiveTeachers() {
  const rows = await getDb().teacher.findMany({
    where: { active: true },
    select: { id: true, displayName: true },
    orderBy: { displayName: "asc" },
  });
  return rows.map((row) => ({ id: row.id, name: row.displayName }));
}

/** Rows of a date column pair that touch a range. A row without an end is one day. */
export function overlapping(start: string, end: string) {
  return {
    startDate: { lte: textToDateColumn(end) },
    OR: [
      { endDate: { gte: textToDateColumn(start) } },
      { endDate: null, startDate: { gte: textToDateColumn(start) } },
    ],
  };
}

function toClosureItem(row: {
  startDate: Date;
  endDate: Date | null;
  name: string;
}): ClosureItem {
  return {
    startDate: dateColumnToText(row.startDate),
    endDate: row.endDate ? dateColumnToText(row.endDate) : null,
    name: row.name,
  };
}

const CLOSURE_COLUMNS = { startDate: true, endDate: true, name: true } as const;

/** Closures of the whole school in a range: these decide 営業日 (R4-3). */
export async function listSchoolClosures(start: string, end: string) {
  const rows = await getDb().closure.findMany({
    where: { ...overlapping(start, end), classId: null },
    select: CLOSURE_COLUMNS,
  });
  return rows.map(toClosureItem);
}

/** Closures a class sees: the whole school's and its own (R3-10). */
export async function listClosuresForClass(
  start: string,
  end: string,
  classId: string | null,
) {
  const rows = await getDb().closure.findMany({
    where: {
      ...overlapping(start, end),
      AND: [{ OR: [{ classId: null }, ...(classId ? [{ classId }] : [])] }],
    },
    select: CLOSURE_COLUMNS,
  });
  return rows.map(toClosureItem);
}

/**
 * The rooms for the lists and forms that do not show the slots of a day (S06, S11, S12,
 * S13): every slot is free. S04 reads the slots from the timetable (lessons.ts).
 */
export async function loadRoomList(): Promise<RoomRow[]> {
  const rows = await getDb().room.findMany({
    where: { active: true },
    select: {
      id: true,
      name: true,
      building: true,
      kind: true,
      note: true,
    },
    orderBy: { name: "asc" },
  });
  return rows.map((row) => ({ ...row, slots: ALL_FREE }));
}

/**
 * 中継 (ゲートウェイ) の状態: 最後の同期の時刻 (E24。行がなければ null) と、止まっているか
 * (最後の同期から 3 分より長い。行がなければ、止まっているとはみなさない)。S05 の帯と S25 が使う。
 */
export async function loadGatewayState(
  now: Date = new Date(),
): Promise<{ lastSyncAt: Date | null; stale: boolean }> {
  const result = await getDb().gatewayStatus.aggregate({
    _max: { lastSyncAt: true },
  });
  const lastSyncAt = result._max.lastSyncAt;
  return { lastSyncAt, stale: isGatewayStale(lastSyncAt, now) };
}

/**
 * S05. 位置は locations (E17) の最新の1件 (R7-2)。タグIDそのものは画面に渡さない。
 * 中継が止まっているとき (14-17 #19) は、位置があっても「確認できません」にする。
 */
export async function loadTeacherDirectory(
  year: number,
  query: string,
  now: Date = new Date(),
): Promise<TeacherRow[]> {
  const db = getDb();
  const [teachers, subjectRooms, gateway] = await Promise.all([
    db.teacher.findMany({
      where: {
        active: true,
        ...(query ? { displayName: { contains: query } } : {}),
      },
      select: {
        id: true,
        displayName: true,
        tagId: true,
        location: {
          select: {
            status: true,
            updatedAt: true,
            lastSeenAt: true,
            room: { select: { name: true } },
          },
        },
        subjectTeachers: {
          where: { class: inYear(year) },
          select: {
            classId: true,
            subjectId: true,
            class: { select: { name: true } },
            subject: { select: { name: true } },
          },
        },
      },
      orderBy: { displayName: "asc" },
    }),
    db.subjectRoom.findMany({
      where: { class: inYear(year) },
      select: {
        classId: true,
        subjectId: true,
        room: { select: { name: true } },
      },
    }),
    // 中継 (ゲートウェイ) が止まっているか。行がなければ、止まっているとはみなさない (これまでどおり)。
    loadGatewayState(now),
  ]);
  const gatewayStale = gateway.stale;

  const roomsBySubject = new Map<string, string[]>();
  for (const row of subjectRooms) {
    const key = `${row.classId}/${row.subjectId}`;
    const rooms = roomsBySubject.get(key) ?? [];
    rooms.push(row.room?.name ?? "各教室");
    roomsBySubject.set(key, rooms);
  }

  return teachers.map((teacher) => ({
    id: teacher.id,
    name: teacher.displayName,
    location: teacherLocationView({
      tagId: teacher.tagId,
      location: teacher.location
        ? {
            status: teacher.location.status,
            roomName: teacher.location.room?.name ?? null,
            confirmedAt: lastConfirmedAt(teacher.location),
          }
        : null,
      gatewayStale,
      now,
    }),
    assignments: teacher.subjectTeachers
      .map((item) => ({
        className: item.class.name,
        subject: item.subject.name,
        rooms: roomsBySubject.get(`${item.classId}/${item.subjectId}`) ?? [],
      }))
      .sort(
        (a, b) =>
          a.className.localeCompare(b.className, "ja") ||
          a.subject.localeCompare(b.subject, "ja"),
      ),
  }));
}

/**
 * The date S04 (教室を予約) and S06/S12 open with when none is given: the first 営業日 that
 * can be applied for now (R4-2, R4-3); null when there is none. The closures come with it:
 * they cover the whole window.
 */
export async function loadStartDate(now: Date) {
  const today = schoolToday(now);
  const closures = await listSchoolClosures(
    addDays(today, -60),
    addDays(today, APPLICATION_WINDOW_DAYS),
  );
  return { date: firstApplicableDate(now, closures), closures };
}
