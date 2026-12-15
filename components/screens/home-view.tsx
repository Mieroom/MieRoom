import {
  MyClassSelect,
  type ClassOption,
} from "@/components/shell/my-class-select";
import { LinkButton } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { Badge, Callout, Card } from "@/components/ui/parts";
import type { ClosureItem } from "@/lib/domain/closures";
import { PERIODS } from "@/lib/domain/periods";
import { formatDate, formatLongDate } from "@/lib/domain/school-date";
import { MESSAGES } from "@/lib/messages";
import {
  HomePinnedTeachers,
  type PinnableTeacher,
} from "./home-pinned-teachers";
import {
  isRunning,
  LessonBadges,
  periodLabel,
  periodTime,
  roomText,
  teacherText,
  type LessonView,
  type TimetableDay,
} from "./lesson-parts";

/** undecided: 未定 (R3-7, R6-4). ready: found in what has been entered. */
export type HomeLessons =
  | { kind: "undecided" }
  | { kind: "ready"; current: LessonView | null; next: LessonView | null };

/*
 * Tall screens (lg and up): the cards' vertical padding and the gap between them grow in
 * three steps, so the page does not leave a band of white under the last card. Heights
 * are written as non-overlapping ranges (Tailwind orders arbitrary media variants by
 * their text, so overlapping steps would override each other).
 */
// Whole class names, not built from pieces: Tailwind only finds literal strings.
const CARD_PAD =
  "lg:[@media_screen_and_(min-height:830px)_and_(max-height:899px)]:py-8 lg:[@media_screen_and_(min-height:900px)_and_(max-height:949px)]:py-10 lg:[@media_screen_and_(min-height:950px)]:py-11";
const GRID_GAP =
  "lg:[@media_screen_and_(min-height:830px)_and_(max-height:899px)]:gap-y-6 lg:[@media_screen_and_(min-height:900px)_and_(max-height:949px)]:gap-y-8 lg:[@media_screen_and_(min-height:950px)]:gap-y-9";

/** The large card: the lesson running now, with its room shown big. */
function CurrentLessonCard({
  className = "",
  selected,
  lessons,
}: {
  /** Grid placement only. */
  className?: string;
  selected: boolean;
  lessons: HomeLessons;
}) {
  const current = lessons.kind === "ready" ? lessons.current : null;
  // Card's look with its own tint and border (not Card + className: overriding
  // Card's bg-white and border color would depend on the CSS order).
  return (
    <div
      className={`rounded-card border border-[#cfd7ff] bg-[#f2f5ff] p-6 shadow-card ${CARD_PAD} ${className}`}
    >
      <CardLabel icon="calendar">いまの授業</CardLabel>
      {!selected ? (
        <h2 className="mb-6 mt-5 text-[19px] font-bold">
          クラスを選ぶと、いまの授業が出ます
        </h2>
      ) : lessons.kind === "undecided" ? (
        <div className="mb-5 mt-3 text-[44px] font-bold leading-tight text-navy sm:text-[52px]">
          未定
        </div>
      ) : current ? (
        <div className="mt-3">
          <div className="text-[44px] font-bold leading-tight tracking-tight text-navy sm:text-[52px]">
            {roomText(current.room)}
            {current.room && (
              <span className="ml-2 text-[19px] font-semibold tracking-normal">
                教室
              </span>
            )}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <span className="text-base font-bold">{current.subject}</span>
            <LessonBadges lesson={current} />
          </div>
          <div className="mb-5 mt-1.5 flex flex-wrap gap-4 text-xs text-[#586579]">
            <span>
              {periodLabel(current.periodNo)} {periodTime(current.periodNo)}
            </span>
            <span>{teacherText(current.teachers)}</span>
          </div>
        </div>
      ) : (
        <h2 className="mb-6 mt-5 text-[19px] font-bold">{MESSAGES.MI003}</h2>
      )}
    </div>
  );
}

/**
 * 今日の時間割 of the chosen class, under the four cards. Below lg the periods are rows;
 * from lg they sit side by side in one band, 1限 to 4限.
 */
function TodayTimetableCard({
  className = "",
  today,
  minutes,
  day,
}: {
  /** Grid placement only. */
  className?: string;
  today: string;
  minutes: number;
  /** Today for the chosen class. null: no class chosen. */
  day: TimetableDay | null;
}) {
  return (
    <Card className={`p-6 ${CARD_PAD} ${className}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-[17px] font-bold">今日の時間割</h2>
        <span className="text-xs text-muted">{formatLongDate(today)}</span>
      </div>
      {day === null ? (
        <p className="mt-2 text-xs text-muted">{MESSAGES.MI001}</p>
      ) : !day.entered ? (
        <p className="mt-2 text-xs text-muted">未定</p>
      ) : day.lessons.length === 0 ? (
        <p className="mt-2 text-xs text-muted">今日は授業がありません。</p>
      ) : (
        <ol className="mt-4 divide-y divide-line overflow-hidden rounded-[11px] border border-line lg:grid lg:grid-cols-4 lg:divide-x lg:divide-y-0">
          {PERIODS.map((period) => {
            const lessons = day.lessons.filter(
              (lesson) => lesson.periodNo === period.no,
            );
            const running = isRunning(period.no, day.date, today, minutes);
            return (
              <li
                key={period.no}
                className={`grid grid-cols-[60px_minmax(0,1fr)] gap-3 px-4 py-3 lg:flex lg:flex-col lg:gap-2.5 lg:p-4 ${
                  running ? "bg-[#f2f5ff]" : ""
                }`}
              >
                <div className="text-xs font-bold text-[#4a576c]">
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {period.label}
                    {running && <Badge kind="busy">いま</Badge>}
                  </span>
                  <span className="mt-0.5 block text-[11px] font-normal text-muted">
                    {period.start}-{period.end}
                  </span>
                </div>
                <div className="flex min-w-0 flex-col gap-2.5">
                  {lessons.length === 0 ? (
                    <span className="text-xs text-muted">授業なし</span>
                  ) : (
                    lessons.map((lesson) => (
                      <TodayLesson key={lesson.id} lesson={lesson} />
                    ))
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

/** One lesson in 今日の時間割: subject and teacher on the left, the room on the right. */
function TodayLesson({ lesson }: { lesson: LessonView }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* anywhere: a subject that auto-phrase keeps as one phrase (プログラミング基礎)
              still wraps in the narrow 1024px columns instead of running into the room. */}
          <span
            className={`min-w-0 text-[13px] font-bold [overflow-wrap:anywhere] ${
              lesson.cancelled ? "text-muted line-through" : ""
            }`}
          >
            {lesson.subject}
          </span>
          <LessonBadges lesson={lesson} wrap />
        </div>
        <div className="mt-0.5 text-[11px] text-muted">
          {teacherText(lesson.teachers)}
        </div>
      </div>
      <span
        className={`shrink-0 text-base font-bold ${
          lesson.cancelled ? "text-muted line-through" : "text-navy"
        }`}
      >
        {roomText(lesson.room)}
      </span>
    </div>
  );
}

/** The small blue label at the top of the two upper cards. */
function CardLabel({ icon, children }: { icon: IconName; children: string }) {
  return (
    <div className="flex items-center gap-2 text-[11px] font-bold tracking-[0.12em] text-brand">
      <Icon name={icon} size={15} />
      {children}
    </div>
  );
}

// S02 ホーム
export function HomeView({
  today,
  classes,
  selectedClassId,
  todayFiscalYear,
  yearChanged,
  lessons,
  closure,
  teachers,
  minutes,
  todayTimetable,
}: {
  today: string;
  classes: ClassOption[];
  selectedClassId: string | null;
  todayFiscalYear: number;
  yearChanged: boolean;
  lessons: HomeLessons;
  /** 直近の休み・行事 1 つ(今日が期間に入っていればそれ)。null: 予定なし。 */
  closure: ClosureItem | null;
  /** 先生全員の名前と位置。☆を付けた分だけ、ブラウザで選んで出す。 */
  teachers: PinnableTeacher[];
  /** Minutes since midnight, Japan time: which period is running. */
  minutes: number;
  /** Today for the chosen class. null: no class chosen. */
  todayTimetable: TimetableDay | null;
}) {
  const next = lessons.kind === "ready" ? lessons.next : null;
  const closureIsToday =
    closure !== null &&
    closure.startDate <= today &&
    today <= (closure.endDate ?? closure.startDate);
  return (
    <>
      <h1 className="sr-only">ホーム</h1>
      {/* Phones: the class picker and 教室を予約する each take a full row. From sm: one row, right-aligned. */}
      <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
        <MyClassSelect
          classes={classes}
          selectedId={selectedClassId}
          todayFiscalYear={todayFiscalYear}
          emptyLabel="選んでください"
        />
        <LinkButton
          variant="primary"
          href="/rooms"
          className="w-full sm:w-auto"
        >
          <Icon name="plus" size={16} />
          教室を予約する
        </LinkButton>
      </div>
      {yearChanged ? (
        <Callout kind="warning">{MESSAGES.MI002}</Callout>
      ) : (
        !selectedClassId && <Callout>{MESSAGES.MI001}</Callout>
      )}

      {/* One grid so that, below lg, the two lessons come one after the other
          (いま, 次, 先生の位置, 休み・行事, 今日の時間割 — also the reading order). From lg
          the cards are placed in three rows: いま | 先生の位置, then 次 | 休み・行事, then
          今日の時間割 across both columns. */}
      <div
        className={`grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,1fr)] ${GRID_GAP}`}
      >
        <CurrentLessonCard
          className="lg:col-start-1 lg:row-start-1"
          selected={selectedClassId !== null}
          lessons={lessons}
        />
        <Card className={`p-6 ${CARD_PAD} lg:col-start-1 lg:row-start-2`}>
          <h2 className="text-[17px] font-bold">次の授業</h2>
          {!selectedClassId ? (
            <p className="mt-2 text-xs text-muted">{MESSAGES.MI001}</p>
          ) : lessons.kind === "undecided" ? (
            <p className="mt-2 text-xs text-muted">未定</p>
          ) : next ? (
            <div className="mt-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">{next.subject}</span>
                <LessonBadges lesson={next} />
              </div>
              <div className="mt-1 flex flex-wrap gap-3 text-xs text-muted">
                {next.date !== today && (
                  <span>{formatDate(next.date, today)}</span>
                )}
                <span>
                  {periodLabel(next.periodNo)} {periodTime(next.periodNo)}
                </span>
                <span>{roomText(next.room)}</span>
                <span>{teacherText(next.teachers)}</span>
              </div>
            </div>
          ) : (
            <p className="mt-2 text-xs text-muted">
              入力済みの時間割の範囲で、次の授業が見つかりません。
            </p>
          )}
        </Card>
        <Card
          className={`flex flex-col p-6 ${CARD_PAD} lg:col-start-2 lg:row-start-1`}
        >
          <CardLabel icon="pin">先生の位置</CardLabel>
          <h2 className="mt-2 text-[17px] font-bold">先生は、どこにいる?</h2>
          <HomePinnedTeachers teachers={teachers} />
          {/* -ml-3.5 lines the label up with the text above (subtle has no border to show). */}
          <div className="mt-auto pt-2">
            <LinkButton variant="subtle" href="/teachers" className="-ml-3.5">
              先生一覧へ
              <Icon name="arrow" size={14} />
            </LinkButton>
          </div>
        </Card>
        {/* 今日が期間に入っているときは、「いまの授業」と同じ色にする。 */}
        <div
          className={`rounded-card border p-6 shadow-card ${CARD_PAD} lg:col-start-2 lg:row-start-2 ${
            closureIsToday
              ? "border-[#cfd7ff] bg-[#f2f5ff]"
              : "border-line bg-white"
          }`}
        >
          <h2 className="text-[17px] font-bold">休み・行事</h2>
          {closure === null ? (
            <p className="mt-2 text-xs text-muted">ありません</p>
          ) : (
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="text-sm font-semibold">
                {formatDate(closure.startDate, today)}
                {closure.endDate !== null &&
                  closure.endDate !== closure.startDate &&
                  `〜${formatDate(closure.endDate, today)}`}
              </span>
              <Badge kind="warning">{closure.name}</Badge>
            </div>
          )}
        </div>
        <TodayTimetableCard
          className="lg:col-span-2 lg:row-start-3"
          today={today}
          minutes={minutes}
          day={selectedClassId ? todayTimetable : null}
        />
      </div>
    </>
  );
}
