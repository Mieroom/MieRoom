import "server-only";
import { parseSlotNos, SLOTS } from "@/lib/domain/periods";
import {
  APPLICATION_WINDOW_DAYS,
  firstApplicableDate,
} from "@/lib/domain/reservation-rules";
import { initialSlots } from "@/lib/domain/room-status";
import { parseEntriesParam, resolveRuns } from "@/lib/domain/room-picks";
import { statusesOf } from "@/lib/domain/room-window";
import { addDays, isSchoolDate, schoolToday } from "@/lib/domain/school-date";
import { listSchoolClosures, loadRoomList } from "@/lib/server/queries/common";
import { loadRoomsWindow } from "@/lib/server/queries/reservations";
import { loadApprovalFacts } from "@/lib/server/queries/review";
import { getCurrentUser } from "@/lib/server/session";
import { one } from "@/lib/url";
import { ReservationFormView } from "./reservation-form-view";

// Data for S06 and S12, which share their items and rules (R4-9).
// Callers check the role first.
export async function ReservationFormPage({
  mode,
  params,
  basePath,
}: {
  mode: "apply" | "proxy";
  params: Record<string, string | string[] | undefined>;
  basePath: string;
}) {
  const now = new Date();
  const today = schoolToday(now);
  const lastDate = addDays(today, APPLICATION_WINDOW_DAYS);
  // 申請できる日 (今日から 30 日先まで)。まとめて申請する画面が、日付も教室も変えても読み込み直さないよう、
  // 全部の教室の、その全部の日の枠の状態を、最初に読む。休み・行事は、その前の営業日 (R4-3) を求めるために、60 日前から。
  const dates = Array.from({ length: APPLICATION_WINDOW_DAYS + 1 }, (_, i) =>
    addDays(today, i),
  );
  const [closures, rooms, user] = await Promise.all([
    listSchoolClosures(addDays(today, -60), lastDate),
    loadRoomList(),
    getCurrentUser(),
  ]);
  const roomIds = rooms.map((room) => room.id);
  const windows = await loadRoomsWindow(roomIds, dates, now);

  const requestedDate = one(params.date);
  // Without a date: the first 営業日 that can be applied for now (R4-2, R4-3).
  const defaultDate = firstApplicableDate(now, closures) ?? addDays(today, 1);
  const date = isSchoolDate(requestedDate) ? requestedDate : defaultDate;
  const requestedRoom = one(params.room);
  const roomId = rooms.find((room) => room.id === requestedRoom)?.id ?? null;

  // S04 で選んだ予約(?e=教室.日付.枠,…)。あれば、その件を順に入力する。教室がない件は読み捨て、
  // 授業・使用止めで選べない枠は外す(外した数は、画面に出す)。
  const { queue, dropped } = resolveRuns(
    parseEntriesParam(one(params.e)),
    new Set(roomIds),
    (run) => {
      const statuses = statusesOf(windows, run.roomId, run.date, today);
      return statuses ? initialSlots(statuses, run.slots) : run.slots;
    },
  );

  // MW203 (S12 only): for each room, date and slot, the homeroom classes that have a lesson without a room.
  // ホームルーム教室だけ。「ある」ものだけを持つ。
  let homeroomNotes:
    Record<string, Record<string, Record<number, string[]>>> | undefined;
  if (mode === "proxy") {
    const homerooms = rooms.filter((room) => room.kind === "HOMEROOM");
    const facts = await loadApprovalFacts(
      homerooms.flatMap((room) =>
        dates.flatMap((day) =>
          SLOTS.map((slot) => ({
            key: `${room.id}|${day}|${slot.no}`,
            roomId: room.id,
            date: day,
            slots: [slot.no],
          })),
        ),
      ),
      now,
    );
    homeroomNotes = {};
    for (const room of homerooms) {
      const days: Record<string, Record<number, string[]>> = {};
      for (const day of dates) {
        const bySlot: Record<number, string[]> = {};
        for (const slot of SLOTS) {
          const classes =
            facts.get(`${room.id}|${day}|${slot.no}`)
              ?.homeroomClassesWithUndecidedLesson ?? [];
          if (classes.length > 0) bySlot[slot.no] = classes;
        }
        if (Object.keys(bySlot).length > 0) days[day] = bySlot;
      }
      if (Object.keys(days).length > 0) homeroomNotes[room.id] = days;
    }
  }

  // 入力欄の最初: ?e= があれば、その最初の件。なければ、?room・?date・?slot(古い形の入口)。
  const first = queue[0];
  return (
    <ReservationFormView
      mode={mode}
      rooms={rooms.map(({ id, name, building }) => ({ id, name, building }))}
      roomId={first?.roomId ?? roomId}
      date={first?.date ?? date}
      today={today}
      nowIso={now.toISOString()}
      closures={closures}
      windows={windows}
      slotNos={first ? first.slots : parseSlotNos(params.slot)}
      queue={queue.slice(1)}
      droppedSlots={dropped}
      basePath={basePath}
      homeroomNotes={homeroomNotes}
      applicantName={user?.name}
    />
  );
}
