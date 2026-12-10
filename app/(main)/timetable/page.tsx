import { cookies } from "next/headers";
import {
  TimetableView,
  type TimetableMode,
} from "@/components/screens/timetable-view";
import {
  fiscalYearOfDate,
  isSchoolDate,
  monthOf,
  monthDates,
  schoolMinutes,
  schoolToday,
} from "@/lib/domain/school-date";
import {
  listActiveTeachers,
  listClassesForYear,
} from "@/lib/server/queries/common";
import { MY_CLASS_COOKIE, pickMyClass } from "@/lib/domain/my-class";
import { loadTimetableDays } from "@/lib/server/queries/lessons";
import { hasRole, requireUser } from "@/lib/server/session";
import { one } from "@/lib/url";

function datesOf(mode: TimetableMode, date: string): string[] {
  return mode === "day" ? [date] : monthDates(monthOf(date));
}

// 授業の変更 (S14、機能 F27) は、まだ作っていない (外部設計書 14-11 #12。優先度は 14-20 #1 で下がった)。
// 「変更」ボタンは、押すと存在しないページ (404) に行くので、作るまで出さない (2026-12-10)。
// S14 を作ったら true にする。
const LESSON_CHANGE_READY = false;

// S03 時間割
export default async function TimetablePage({
  searchParams,
}: PageProps<"/timetable">) {
  const user = await requireUser();
  const params = await searchParams;
  const now = new Date();
  const today = schoolToday(now);
  const requestedDate = one(params.date);
  const date = isSchoolDate(requestedDate) ? requestedDate : today;
  // The month opens by default. view=day is one day in detail (a date of the month,
  // or an old link from ホーム). An old view=week link shows the month.
  const mode: TimetableMode = one(params.view) === "day" ? "day" : "month";
  const [classes, teachers] = await Promise.all([
    listClassesForYear(fiscalYearOfDate(date)),
    listActiveTeachers(),
  ]);
  const selectedTeacher =
    teachers.find((item) => item.id === one(params.teacher)) ?? null;
  // 自分のクラス: URL の ?class= が先、なければ cookie (検証してから使う)、なければ先頭。
  const fromCookie = pickMyClass(
    (await cookies()).get(MY_CLASS_COOKIE)?.value,
    classes,
    fiscalYearOfDate(today),
  );
  const selectedClass = selectedTeacher
    ? null
    : (classes.find((item) => item.id === one(params.class)) ??
      classes.find((item) => item.id === fromCookie) ??
      classes[0] ??
      null);
  const days = await loadTimetableDays(datesOf(mode, date), {
    classId: selectedClass?.id ?? null,
    teacherId: selectedTeacher?.id ?? null,
  });

  return (
    <TimetableView
      mode={mode}
      date={date}
      today={today}
      minutes={schoolMinutes(now)}
      days={days}
      classes={classes}
      selectedClassId={selectedClass?.id ?? null}
      todayFiscalYear={fiscalYearOfDate(today)}
      teachers={teachers}
      selectedTeacherId={selectedTeacher?.id ?? null}
      canChange={LESSON_CHANGE_READY && hasRole(user, "teacher")}
    />
  );
}
