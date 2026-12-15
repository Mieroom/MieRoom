import { RoomsView } from "@/components/screens/rooms-view";
import {
  APPLICATION_WINDOW_DAYS,
  checkApplicationDate,
} from "@/lib/domain/reservation-rules";
import {
  addDays,
  fiscalYearOfDate,
  isSchoolDate,
  schoolToday,
} from "@/lib/domain/school-date";
import { listSchoolClosures, loadStartDate } from "@/lib/server/queries/common";
import { loadRoomRows } from "@/lib/server/queries/lessons";
import { hasRole, requireUser } from "@/lib/server/session";
import { one } from "@/lib/url";

// S04 空き教室
export default async function RoomsPage({ searchParams }: PageProps<"/rooms">) {
  const user = await requireUser();
  const params = await searchParams;
  const now = new Date();
  const today = schoolToday(now);
  const requestedDate = one(params.date);
  // 今日〜30日先 (S04). Without a (valid) date: the first 営業日 that can be applied for
  // now, the same as S06; today when there is none.
  const valid =
    isSchoolDate(requestedDate) &&
    requestedDate >= today &&
    requestedDate <= addDays(today, APPLICATION_WINDOW_DAYS);
  let date: string;
  let closures: Awaited<ReturnType<typeof listSchoolClosures>>;
  let loaded: Awaited<ReturnType<typeof loadRoomRows>>;
  if (valid) {
    date = requestedDate;
    [loaded, closures] = await Promise.all([
      loadRoomRows(date, fiscalYearOfDate(date)),
      // Far enough back to step over the summer holidays when looking for 営業日.
      listSchoolClosures(addDays(date, -60), date),
    ]);
  } else {
    const start = await loadStartDate(now);
    closures = start.closures;
    date = start.date ?? today;
    loaded = await loadRoomRows(date, fiscalYearOfDate(date));
  }
  const { rooms, undecidedClasses } = loaded;

  return (
    <RoomsView
      date={date}
      today={today}
      rooms={rooms}
      undecidedClasses={undecidedClasses}
      canApply={checkApplicationDate(date, now, closures).ok}
      canProxy={hasRole(user, "teacher")}
    />
  );
}
