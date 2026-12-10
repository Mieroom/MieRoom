import { cookies } from "next/headers";
import { HomeView } from "@/components/screens/home-view";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { AUTO_REFRESH_MS } from "@/lib/domain/auto-refresh";
import { nearestClosure } from "@/lib/domain/closures";
import { MY_CLASS_COOKIE, pickMyClass } from "@/lib/domain/my-class";
import {
  addDays,
  fiscalYearOfDate,
  schoolMinutes,
  schoolToday,
} from "@/lib/domain/school-date";
import {
  listClassesForYear,
  listClosuresForClass,
  loadTeacherDirectory,
} from "@/lib/server/queries/common";
import {
  loadHomeLessons,
  loadTimetableDays,
} from "@/lib/server/queries/lessons";
import { requireUser } from "@/lib/server/session";
import { one } from "@/lib/url";

// S02 ホーム
export default async function HomePage({ searchParams }: PageProps<"/">) {
  await requireUser();
  const params = await searchParams;
  const now = new Date();
  const today = schoolToday(now);
  const minutes = schoolMinutes(now);
  const year = fiscalYearOfDate(today);
  const classes = await listClassesForYear(year);
  const requested = one(params.class);
  // 自分のクラス: URL の ?class= が先。なければ、cookie (ブラウザで選んだもの。検証してから使う)。
  const fromCookie = pickMyClass(
    (await cookies()).get(MY_CLASS_COOKIE)?.value,
    classes,
    year,
  );
  const selected =
    classes.find((item) => item.id === requested) ??
    classes.find((item) => item.id === fromCookie) ??
    null;
  const [closures, lessons, todayDays, directory] = await Promise.all([
    listClosuresForClass(today, addDays(today, 366), selected?.id ?? null),
    selected
      ? loadHomeLessons(selected.id, today, minutes)
      : ({ kind: "undecided" } as const),
    // 今日の時間割: the same days as S03's day view, for the chosen class only.
    selected
      ? loadTimetableDays([today], { classId: selected.id, teacherId: null })
      : [],
    // 先生の位置: ☆を付けた分は、ブラウザが選ぶ。サーバーが渡すのは、名前と位置だけ。
    loadTeacherDirectory(year, ""),
  ]);

  return (
    <>
      <AutoRefresh intervalMs={AUTO_REFRESH_MS.teachers} />
      <HomeView
        today={today}
        classes={classes}
        selectedClassId={selected?.id ?? null}
        todayFiscalYear={year}
        yearChanged={one(params.notice) === "year-changed"}
        lessons={lessons}
        closure={nearestClosure(today, closures)}
        minutes={minutes}
        teachers={directory.map(({ id, name, location }) => ({
          id,
          name,
          location,
        }))}
        todayTimetable={todayDays[0] ?? null}
      />
    </>
  );
}
