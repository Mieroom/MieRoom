import Form from "next/form";
import Link from "next/link";
import { Fragment } from "react";
import { AutoSubmitInput, AutoSubmitSelect } from "@/components/ui/auto-submit";
import { filterFieldClass, filterSelectClass } from "@/components/ui/form";
import {
  Badge,
  Callout,
  EmptyState,
  FilterBar,
  Footnote,
  PageHeading,
  SubText,
  TableWrap,
  Td,
  Th,
  type BadgeKind,
} from "@/components/ui/parts";
import {
  PERIODS,
  SLOTS,
  type PeriodNo,
  type SlotNo,
} from "@/lib/domain/periods";
import {
  isButtonSlot,
  slotStatusLabel,
  type RoomRow,
  type SlotStatus,
} from "@/lib/domain/room-status";
import { addDays, formatDate } from "@/lib/domain/school-date";
import { MESSAGES } from "@/lib/messages";
import { withQuery } from "@/lib/url";
import { ScrollToSelectedColumn } from "./rooms-scroll";

const STATUS_KIND: Record<SlotStatus["kind"], BadgeKind> = {
  free: "available",
  pending: "warning",
  reserved: "busy",
  lesson: "neutral",
  blocked: "error",
};

export function SlotBadge({ status }: { status: SlotStatus }) {
  return (
    <Badge kind={STATUS_KIND[status.kind]}>{slotStatusLabel(status)}</Badge>
  );
}

/**
 * A slot's status in a narrow cell or card: a lesson shows a short 授業 badge with the
 * class name on its own line below, so a long class name wraps instead of widening the
 * column (S04 時限表) or overflowing the card. Other statuses are the plain badge.
 */
function SlotStatusDetail({
  status,
  align = "start",
}: {
  status: SlotStatus;
  align?: "start" | "end";
}) {
  if (status.kind !== "lesson") return <SlotBadge status={status} />;
  return (
    <span
      className={`flex min-w-0 flex-col gap-0.5 ${align === "end" ? "items-end text-right" : "items-start"}`}
    >
      <Badge kind={STATUS_KIND.lesson}>授業</Badge>
      <span className="whitespace-normal text-[11px] leading-snug text-muted">
        {status.className}
      </span>
    </span>
  );
}

const roomLinkClass =
  "inline-block py-1 text-xs font-semibold text-brand-dark underline";

/**
 * One cell of the table. 空き is a button to S06 on the days an application can be made
 * (it opens S06 with this slot checked); the other statuses, 仮予約あり too, are plain.
 */
function SlotCell({
  status,
  href,
  label,
}: {
  status: SlotStatus;
  href: string | null;
  label: string;
}) {
  if (href === null || !isButtonSlot(status)) {
    return <SlotStatusDetail status={status} />;
  }
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      className="-m-2 inline-flex rounded-lg p-2 hover:bg-white/80 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand"
    >
      <SlotBadge status={status} />
    </Link>
  );
}

// S04 空き教室
export function RoomsView({
  date,
  today,
  periodNo,
  rooms,
  undecidedClasses,
  canApply,
  canProxy = false,
  basePath = "/rooms",
}: {
  date: string;
  today: string;
  periodNo: PeriodNo;
  rooms: RoomRow[];
  undecidedClasses: string[];
  /** 申請できる日 (R4-2, R4-3): the reserve button is offered only then. */
  canApply: boolean;
  /** 先生: the 代理入力 (S12) link under each room. */
  canProxy?: boolean;
  basePath?: string;
}) {
  // 申請できる日だけ。slot を付けると、その枠にチェックが入った状態で開く。
  const reserveHref = (roomId: string, slotNo?: SlotNo) =>
    canApply
      ? withQuery("/reservations/new", { room: roomId, date, slot: slotNo })
      : null;

  return (
    <>
      <PageHeading title="教室を予約" />
      <FilterBar>
        {/* Phones and tablets: an even two-column grid. From lg: one row. */}
        <Form
          action={basePath}
          className="grid w-full grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-2 sm:grid-cols-2 lg:flex lg:w-auto lg:flex-wrap lg:items-center lg:gap-2.5"
        >
          <AutoSubmitInput
            key={date}
            type="date"
            name="date"
            min={today}
            max={addDays(today, 30)}
            defaultValue={date}
            aria-label="日付"
            className={`${filterFieldClass} w-full lg:w-auto`}
          />
          <AutoSubmitSelect
            key={`period-${periodNo}`}
            name="period"
            defaultValue={periodNo}
            aria-label="時限"
            className={`${filterSelectClass} w-full lg:w-auto`}
          >
            {PERIODS.map((period) => (
              <option key={period.no} value={period.no}>
                {period.label} {period.start}-{period.end}
              </option>
            ))}
          </AutoSubmitSelect>
          <noscript>
            <button type="submit">絞り込む</button>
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
            「空き」を押すと、その枠で予約を申請できます。
            {canProxy && "代理入力は、教室名の下の「代理入力」から開けます。"}
          </p>
        )}
      </div>

      {rooms.length === 0 ? (
        <EmptyState title="表示できる教室がありません" />
      ) : (
        // Fixed, even columns: 教室 + 8 slots of 104px (982px from sm) fit the
        // 1072px content box at 1366. Narrower screens scroll sideways, opening
        // on the chosen period.
        <ScrollToSelectedColumn selected={periodNo}>
          <TableWrap tableClassName="table-fixed">
            <colgroup>
              <col className="w-[112px] sm:w-[150px]" />
              {SLOTS.map((slot) => (
                <col key={slot.no} className="w-[104px]" />
              ))}
            </colgroup>
            <thead>
              <tr>
                <Th stickyLeft>教室</Th>
                {SLOTS.map((slot) => (
                  <Th
                    key={slot.no}
                    highlight={slot.periodNo === periodNo}
                    data-selected={slot.periodNo === periodNo || undefined}
                  >
                    {slot.label}
                    <span className="mt-0.5 block font-normal">
                      {slot.start}-{slot.end}
                    </span>
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rooms.map((room) => (
                <tr key={room.id}>
                  <Td stickyLeft className="whitespace-normal">
                    <strong>{room.name}</strong>
                    {room.building && <SubText>{room.building}</SubText>}
                    {reserveHref(room.id) && (
                      <div className="mt-0.5 flex flex-wrap gap-x-3">
                        <Link
                          href={reserveHref(room.id) as string}
                          aria-label={`${room.name}を予約`}
                          className={roomLinkClass}
                        >
                          予約
                        </Link>
                        {canProxy && (
                          <Link
                            href={withQuery("/teacher/reservations/new", {
                              room: room.id,
                              date,
                            })}
                            aria-label={`${room.name}を代理入力`}
                            className={roomLinkClass}
                          >
                            代理入力
                          </Link>
                        )}
                      </div>
                    )}
                  </Td>
                  {SLOTS.map((slot) => {
                    const status = room.slots[slot.no];
                    const href = reserveHref(room.id, slot.no);
                    const bookable = href !== null && isButtonSlot(status);
                    return (
                      <Td
                        key={slot.no}
                        // Grey: cannot be reserved from here. The badge keeps its colour.
                        className={
                          !bookable
                            ? "bg-[#e6e9f0]"
                            : slot.periodNo === periodNo
                              ? "bg-[#f2f5ff]"
                              : ""
                        }
                      >
                        <SlotCell
                          status={status}
                          href={href}
                          label={`${room.name} ${slot.label}を予約`}
                        />
                      </Td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </ScrollToSelectedColumn>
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
