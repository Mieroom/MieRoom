import "server-only";
import { parseSlotNo } from "@/lib/domain/periods";
import {
  APPLICATION_WINDOW_DAYS,
  checkApplicationDate,
  firstApplicableDate,
} from "@/lib/domain/reservation-rules";
import {
  addDays,
  fiscalYearOfDate,
  isSchoolDate,
  schoolToday,
} from "@/lib/domain/school-date";
import { listSchoolClosures } from "@/lib/server/queries/common";
import { loadRoomRows } from "@/lib/server/queries/lessons";
import { loadApprovalFacts } from "@/lib/server/queries/review";
import { SLOTS } from "@/lib/domain/periods";
import { one } from "@/lib/url";
import { getCurrentUser } from "@/lib/server/session";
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
  const requestedDate = one(params.date);
  // Without a date: the first 営業日 that can be applied for now (R4-2, R4-3). That needs the
  // closures of the whole window; with a date, the ones just before it are enough.
  let date: string;
  let closures: Awaited<ReturnType<typeof listSchoolClosures>>;
  let rooms: Awaited<ReturnType<typeof loadRoomRows>>["rooms"];
  if (isSchoolDate(requestedDate)) {
    date = requestedDate;
    [{ rooms }, closures] = await Promise.all([
      loadRoomRows(date, fiscalYearOfDate(date), now),
      listSchoolClosures(addDays(date, -60), date),
    ]);
  } else {
    closures = await listSchoolClosures(
      addDays(today, -60),
      addDays(today, APPLICATION_WINDOW_DAYS),
    );
    date = firstApplicableDate(now, closures) ?? addDays(today, 1);
    ({ rooms } = await loadRoomRows(date, fiscalYearOfDate(date), now));
  }
  const user = await getCurrentUser();
  const requestedRoom = one(params.room);
  const roomId = rooms.find((room) => room.id === requestedRoom)?.id ?? null;
  // MW203 (S12 only): for each slot, the homeroom classes that have a lesson without a room.
  let homeroomNotes: Record<number, string[]> | undefined;
  if (mode === "proxy" && roomId !== null) {
    const facts = await loadApprovalFacts(
      SLOTS.map((slot) => ({
        key: String(slot.no),
        roomId,
        date,
        slots: [slot.no],
      })),
      now,
    );
    homeroomNotes = Object.fromEntries(
      SLOTS.map((slot) => [
        slot.no,
        facts.get(String(slot.no))?.homeroomClassesWithUndecidedLesson ?? [],
      ]),
    );
  }
  return (
    <ReservationFormView
      mode={mode}
      rooms={rooms}
      roomId={roomId}
      date={date}
      today={today}
      slotNo={parseSlotNo(one(params.slot))}
      check={checkApplicationDate(date, now, closures)}
      basePath={basePath}
      homeroomNotes={homeroomNotes}
      applicantName={user?.name}
    />
  );
}
