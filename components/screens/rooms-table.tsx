"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Button, LinkButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Card, SubText, TableWrap, Td, Th } from "@/components/ui/parts";
import { SLOTS, type SlotNo } from "@/lib/domain/periods";
import { MAX_RESERVATION_ENTRIES } from "@/lib/domain/reservation-batch";
import { slotRangeText } from "@/lib/domain/reservation-core";
import {
  parsePicks,
  pickKey,
  picksToRuns,
  prunePicks,
  removeRun,
  togglePick,
  wouldExceed,
  type Run,
} from "@/lib/domain/room-picks";
import { reserveEntriesHref } from "@/lib/domain/room-select";
import { isPickable, type RoomRow } from "@/lib/domain/room-status";
import { addDays, formatDate } from "@/lib/domain/school-date";
import { readStored, subscribe, writePicks } from "./pick-store";
import { SlotBadge, SlotStatusDetail } from "./slot-parts";
import { useState } from "react";

// S04 の時限表。枠の下のチェックで、予約したい枠を選ぶ。選んだ枠は、日付を変えても、教室が違っても残り
// (このブラウザのタブの中だけ。申請が通ると消える)、上の「選んだ予約」の一覧に、続いた枠ごとの件で出る。
// 「予約へ(N件)」を押すと、選んだ全部を持って S06 (先生・時間割管理者は S12) が開く (2026-12-11)。
// チェックできるのは、申請できる日の、授業・使用止め以外の枠 (空き・仮予約あり・予約済み。S06 で選べる枠と同じ)。上限は、1 回の申請の件数と同じ (10 件)。

export function RoomsTable({
  rooms,
  date,
  today,
  canApply,
  canProxy,
}: {
  rooms: RoomRow[];
  date: string;
  today: string;
  /** 申請できる日 (R4-2、R4-3)。そうでなければ、この日の枠にはチェックを出さない。 */
  canApply: boolean;
  /** 先生・時間割管理者: 行き先は代理入力 (S12)。 */
  canProxy: boolean;
}) {
  const raw = useSyncExternalStore(subscribe, readStored, () => "");
  const last = addDays(today, 30);
  const picks = useMemo(
    () => prunePicks(parsePicks(raw), today, last),
    [raw, today, last],
  );
  const [notice, setNotice] = useState<string | null>(null);

  // 申請できる範囲の外になった日の枠は、保存からも外す
  useEffect(() => {
    if (Object.keys(parsePicks(raw)).length !== Object.keys(picks).length) {
      writePicks(picks);
    }
  }, [raw, picks]);

  const toggle = (roomId: string, slotNo: SlotNo) => {
    if (wouldExceed(picks, roomId, date, slotNo)) {
      setNotice(
        `1 回にまとめて予約できるのは、${MAX_RESERVATION_ENTRIES}件までです。`,
      );
      return;
    }
    setNotice(null);
    writePicks(togglePick(picks, roomId, date, slotNo));
  };

  const nameOf = new Map(rooms.map((room) => [room.id, room.name]));
  // 続いた枠ごとの件(教室が、いまの一覧にないものは出さない)
  const runs = picksToRuns(picks).filter((run) => nameOf.has(run.roomId));
  const runText = (run: Run) =>
    `${nameOf.get(run.roomId)} ${formatDate(run.date, today)} ${slotRangeText(run.slots)}`;

  return (
    <>
      {runs.length > 0 && (
        <Card className="mb-3 p-4">
          <section aria-label="選んだ予約">
            <h2 className="text-xs font-semibold">
              選んだ予約({runs.length}件)
              <span className="ml-2 font-normal text-muted">
                日付や教室を変えても残ります。×で外せます
              </span>
            </h2>
            <ol className="mt-2 flex flex-col gap-1.5">
              {runs.map((run, index) => (
                <li
                  key={`${run.roomId}-${run.date}-${run.slots.join("")}`}
                  className="flex items-center gap-2 rounded-lg border border-line bg-white py-1 pl-3 pr-1 text-xs"
                >
                  <span className="font-semibold text-muted">{index + 1}</span>
                  <span className="min-w-0 flex-1">{runText(run)}</span>
                  <button
                    type="button"
                    aria-label={`${runText(run)}を外す`}
                    title="この予約を外す"
                    onClick={() => {
                      setNotice(null);
                      writePicks(removeRun(picks, run));
                    }}
                    className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-[#586579] hover:bg-[#edf0f5] hover:text-red-ink"
                  >
                    <Icon name="close" size={16} />
                  </button>
                </li>
              ))}
            </ol>
            <div className="mt-3 flex flex-wrap gap-2">
              <LinkButton
                variant="primary"
                href={reserveEntriesHref({ runs, proxy: canProxy })}
              >
                予約へ({runs.length}件)
              </LinkButton>
              <Button onClick={() => writePicks({})}>すべて外す</Button>
            </div>
          </section>
        </Card>
      )}
      {notice !== null && (
        <p role="alert" className="mb-2 text-xs text-red-ink">
          {notice}
        </p>
      )}
      <TableWrap tableClassName="table-fixed">
        <colgroup>
          <col className="w-16 sm:w-[150px]" />
          {SLOTS.map((slot) => (
            <col key={slot.no} className="w-24 sm:w-[104px]" />
          ))}
        </colgroup>
        <thead>
          <tr>
            <Th stickyLeft className="max-sm:px-2!">
              教室
            </Th>
            {SLOTS.map((slot) => (
              <Th key={slot.no} className="max-sm:px-2!">
                {slot.label}
                <span className="mt-0.5 block font-normal">
                  {slot.start}-{slot.end}
                </span>
              </Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rooms.map((room) => {
            const mine = picks[pickKey(room.id, date)] ?? [];
            return (
              <tr key={room.id}>
                <Td stickyLeft className="whitespace-normal max-sm:px-2!">
                  <strong>{room.name}</strong>
                  {room.building && <SubText>{room.building}</SubText>}
                </Td>
                {SLOTS.map((slot) => {
                  const status = room.slots[slot.no];
                  const selectable = canApply && isPickable(status, canProxy);
                  const isChecked = mine.includes(slot.no);
                  return (
                    <Td
                      key={slot.no}
                      // 選べない枠は、グレー(バッジの色と文字はそのまま)。選んだ枠は、薄い色。
                      className={`max-sm:px-2! ${
                        !selectable
                          ? "bg-[#e6e9f0]"
                          : isChecked
                            ? "bg-brand-tint"
                            : ""
                      }`}
                    >
                      {selectable ? (
                        <div className="flex flex-col items-start gap-1">
                          <SlotBadge status={status} />
                          {/* 押す範囲を広げる (40px 前後)。見た目の大きさは変えない。 */}
                          <label className="-mb-1 -ml-2 inline-flex size-10 cursor-pointer items-center justify-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggle(room.id, slot.no)}
                              aria-label={`${room.name} ${slot.label}を選ぶ`}
                              className="size-5 cursor-pointer accent-brand"
                            />
                          </label>
                        </div>
                      ) : (
                        <SlotStatusDetail status={status} />
                      )}
                    </Td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </TableWrap>
    </>
  );
}
