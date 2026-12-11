import "server-only";
import { parseSlotNos, SLOTS } from "@/lib/domain/periods";
import {
  APPLICATION_WINDOW_DAYS,
  firstApplicableDate,
} from "@/lib/domain/reservation-rules";
import { addDays, isSchoolDate, schoolToday } from "@/lib/domain/school-date";
import { listSchoolClosures, loadRoomList } from "@/lib/server/queries/common";
import { loadRoomWindow } from "@/lib/server/queries/reservations";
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
  // 申請できる日 (今日から 30 日先まで)。まとめて申請する画面が、日付を変えても読み込み直さないよう、
  // その全部の日の枠の状態を、最初に読む。休み・行事は、その前の営業日 (R4-3) を求めるために、60 日前から。
  const dates = Array.from({ length: APPLICATION_WINDOW_DAYS + 1 }, (_, i) =>
    addDays(today, i),
  );
  const [closures, rooms, user] = await Promise.all([
    listSchoolClosures(addDays(today, -60), lastDate),
    loadRoomList(),
    getCurrentUser(),
  ]);
  const requestedDate = one(params.date);
  // Without a date: the first 営業日 that can be applied for now (R4-2, R4-3).
  const date = isSchoolDate(requestedDate)
    ? requestedDate
    : (firstApplicableDate(now, closures) ?? addDays(today, 1));
  const requestedRoom = one(params.room);
  const roomId = rooms.find((room) => room.id === requestedRoom)?.id ?? null;
  const windowStatuses =
    roomId === null ? null : await loadRoomWindow(roomId, dates, now);
  // MW203 (S12 only): for each date and slot, the homeroom classes that have a lesson without a room.
  let homeroomNotes: Record<string, Record<number, string[]>> | undefined;
  if (mode === "proxy" && roomId !== null) {
    const facts = await loadApprovalFacts(
      dates.flatMap((day) =>
        SLOTS.map((slot) => ({
          key: `${day}|${slot.no}`,
          roomId,
          date: day,
          slots: [slot.no],
        })),
      ),
      now,
    );
    homeroomNotes = Object.fromEntries(
      dates.map((day) => [
        day,
        Object.fromEntries(
          SLOTS.map((slot) => [
            slot.no,
            facts.get(`${day}|${slot.no}`)
              ?.homeroomClassesWithUndecidedLesson ?? [],
          ]),
        ),
      ]),
    );
  }
  return (
    <ReservationFormView
      mode={mode}
      rooms={rooms.map(({ id, name, building }) => ({ id, name, building }))}
      roomId={roomId}
      date={date}
      today={today}
      nowIso={now.toISOString()}
      closures={closures}
      windowStatuses={windowStatuses}
      slotNos={parseSlotNos(params.slot)}
      basePath={basePath}
      homeroomNotes={homeroomNotes}
      applicantName={user?.name}
    />
  );
}
