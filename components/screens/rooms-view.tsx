import Form from "next/form";
import { Fragment } from "react";
import { AutoSubmitInput } from "@/components/ui/auto-submit";
import { Button, LinkButton } from "@/components/ui/button";
import { filterFieldClass } from "@/components/ui/form";
import {
  Callout,
  EmptyState,
  FilterBar,
  Footnote,
  PageHeading,
} from "@/components/ui/parts";
import { neighborDates } from "@/lib/domain/reservation-rules";
import type { RoomRow } from "@/lib/domain/room-status";
import { addDays, formatDate } from "@/lib/domain/school-date";
import { MESSAGES } from "@/lib/messages";
import { RoomsTable } from "./rooms-table";
import { withQuery } from "@/lib/url";

// 枠の状態の表示は slot-parts.tsx。S06 が、ここから SlotBadge を読んでいるので、そのまま渡す。
export { SlotBadge } from "./slot-parts";

// S04 空き教室
export function RoomsView({
  date,
  today,
  rooms,
  undecidedClasses,
  canApply,
  canProxy = false,
  basePath = "/rooms",
}: {
  date: string;
  today: string;
  rooms: RoomRow[];
  undecidedClasses: string[];
  /** 申請できる日 (R4-2, R4-3): the reserve button is offered only then. */
  canApply: boolean;
  /** 先生・管理者: the buttons open 代理入力 (S12), shown as 「予約」; no own 申請 (S06). */
  canProxy?: boolean;
  basePath?: string;
}) {
  const neighbors = neighborDates(date, today);
  return (
    <>
      <PageHeading title="教室を予約" />
      <FilterBar>
        {/* 前の日 / 日付 / 次の日: one row on every width. The date field takes the rest. */}
        <Form
          action={basePath}
          className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2 sm:w-auto sm:grid-cols-[auto_11rem_auto_auto]"
        >
          {neighbors.prev ? (
            <LinkButton
              size="sm"
              className="min-h-[38px]!"
              href={withQuery(basePath, { date: neighbors.prev })}
            >
              前の日
            </LinkButton>
          ) : (
            <Button size="sm" className="min-h-[38px]!" disabled>
              前の日
            </Button>
          )}
          <AutoSubmitInput
            key={date}
            type="date"
            name="date"
            min={today}
            max={addDays(today, 30)}
            defaultValue={date}
            aria-label="日付"
            className={`${filterFieldClass} w-full`}
          />
          {neighbors.next ? (
            <LinkButton
              size="sm"
              className="min-h-[38px]!"
              href={withQuery(basePath, { date: neighbors.next })}
            >
              次の日
            </LinkButton>
          ) : (
            <Button size="sm" className="min-h-[38px]!" disabled>
              次の日
            </Button>
          )}
          {date === today ? (
            <Button size="sm" className="min-h-[38px]!" disabled>
              今日
            </Button>
          ) : (
            <LinkButton
              size="sm"
              className="min-h-[38px]!"
              href={withQuery(basePath, { date: today })}
            >
              今日
            </LinkButton>
          )}
          <noscript>
            <button type="submit">表示</button>
          </noscript>
        </Form>
      </FilterBar>

      {undecidedClasses.length > 0 && (
        <Callout kind="warning">
          <UndecidedClassesMessage classes={undecidedClasses} />
        </Callout>
      )}

      <div className="my-3 text-xs text-muted">
        {formatDate(date, today)} / {rooms.length}教室を表示
        {canApply && (
          <p className="mt-1">
            {canProxy
              ? "予約したい枠にチェックを入れて、「予約へ」を押すと、選んだ枠で予約を入力できます(代理入力)。日付や教室を変えて、続けて選べます。"
              : "予約したい枠にチェックを入れて、「予約へ」を押すと、選んだ枠で予約を申請できます。日付や教室を変えて、続けて選べます。"}
          </p>
        )}
      </div>

      {rooms.length === 0 ? (
        <EmptyState title="表示できる教室がありません" />
      ) : (
        // チェックは、日付を変えても、教室が違っても残る(ブラウザのタブの中)。
        <RoomsTable
          rooms={rooms}
          date={date}
          today={today}
          canApply={canApply}
          canProxy={canProxy}
        />
      )}
      <Footnote>
        授業・予約に基づく表示です。実際の在室は検知していません。
      </Footnote>
    </>
  );
}

/** MW001 with each class name kept on one line, so a name such as 医療情報1年
 *  never splits; lines break only between names or around the parentheses.
 *  The wording itself still comes from MESSAGES. */
function UndecidedClassesMessage({ classes }: { classes: string[] }) {
  const marker = "\u0000";
  const [before, after = ""] = MESSAGES.MW001(marker).split(marker);
  return (
    <>
      {before}
      {classes.map((name, index) => (
        <Fragment key={name}>
          {index > 0 && "、"}
          <span className="whitespace-nowrap">{name}</span>
        </Fragment>
      ))}
      {after}
    </>
  );
}
