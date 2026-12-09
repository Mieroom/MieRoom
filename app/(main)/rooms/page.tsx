import { RoomsView } from "@/components/screens/rooms-view";
import { defaultPeriodNo, parsePeriodNo } from "@/lib/domain/periods";
import {
  APPLICATION_WINDOW_DAYS,
  checkApplicationDate,
} from "@/lib/domain/reservation-rules";
import {
  addDays,
  fiscalYearOfDate,
  isSchoolDate,
  schoolMinutes,
  schoolToday,
} from "@/lib/domain/school-date";
import { listSchoolClosures } from "@/lib/server/queries/common";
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
  // 今日〜30日先 (S04).
  const date =
    isSchoolDate(requestedDate) &&
    requestedDate >= today &&
    requestedDate <= addDays(today, APPLICATION_WINDOW_DAYS)
      ? requestedDate
      : today;
  const periodNo =
    parsePeriodNo(one(params.period)) ?? defaultPeriodNo(schoolMinutes(now));

  const [{ rooms, undecidedClasses }, closures] = await Promise.all([
    loadRoomRows(date, fiscalYearOfDate(date)),
    // Far enough back to step over the summer holidays when looking for 営業日.
    listSchoolClosures(addDays(date, -60), date),
  ]);

  return (
    <RoomsView
      date={date}
      today={today}
      periodNo={periodNo}
      rooms={rooms}
      undecidedClasses={undecidedClasses}
      canApply={checkApplicationDate(date, now, closures).ok}
      canProxy={hasRole(user, "teacher")}
    />
  );
}
