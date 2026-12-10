"use client";

import Link from "next/link";
import { useState } from "react";
import { SubText, TableWrap, Td, Th } from "@/components/ui/parts";
import { SLOTS, type SlotNo } from "@/lib/domain/periods";
import { isButtonSlot, type RoomRow } from "@/lib/domain/room-status";
import { reserveHref, toggleSlot } from "@/lib/domain/room-select";
import { SlotBadge, SlotStatusDetail } from "./slot-parts";

// S04 の時限表。「空き」の枠の下のチェックで、予約したい枠を選び、教室名の下の「予約」を押すと、その教室で
// チェックした枠を選んだ状態で、S06 (先生・時間割管理者は S12) が開く (2026-12-10)。チェックはこの画面の中だけで、
// 日付を変えるとリセットされる (呼び出す側が key に日付を渡す)。チェックできるのは、申請できる日の「空き」だけ。

const roomLinkClass =
  "inline-block py-1 text-xs font-semibold text-brand-dark underline";

export function RoomsTable({
  rooms,
  date,
  canApply,
  canProxy,
}: {
  rooms: RoomRow[];
  date: string;
  /** 申請できる日 (R4-2、R4-3)。そうでなければ、チェックも「予約」も出さない。 */
  canApply: boolean;
  /** 先生・時間割管理者: 行き先は代理入力 (S12)。 */
  canProxy: boolean;
}) {
  // roomId → 選んだ枠
  const [checked, setChecked] = useState<Record<string, SlotNo[]>>({});

  const toggle = (roomId: string, slotNo: SlotNo) =>
    setChecked((current) => ({
      ...current,
      [roomId]: toggleSlot(current[roomId] ?? [], slotNo),
    }));

  return (
    // Fixed, even columns: 教室 + 8 slots of 104px (982px from sm) fit the
    // 1072px content box at 1366. Narrower screens scroll sideways.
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
            <Th key={slot.no}>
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
          const mine = checked[room.id] ?? [];
          const href = canApply
            ? reserveHref({
                roomId: room.id,
                date,
                slots: mine,
                proxy: canProxy,
              })
            : null;
          return (
            <tr key={room.id}>
              <Td stickyLeft className="whitespace-normal">
                <strong>{room.name}</strong>
                {room.building && <SubText>{room.building}</SubText>}
                {href !== null && (
                  <div className="mt-0.5 flex flex-wrap gap-x-3">
                    <Link
                      href={href}
                      aria-label={
                        mine.length > 0
                          ? `${room.name}を予約(${mine.length}枠を選択中)`
                          : `${room.name}を予約`
                      }
                      className={roomLinkClass}
                    >
                      予約
                      {mine.length > 0 && (
                        <span className="ml-1 font-normal no-underline">
                          ({mine.length}枠)
                        </span>
                      )}
                    </Link>
                  </div>
                )}
              </Td>
              {SLOTS.map((slot) => {
                const status = room.slots[slot.no];
                const selectable = canApply && isButtonSlot(status);
                const isChecked = mine.includes(slot.no);
                return (
                  <Td
                    key={slot.no}
                    // 選べない枠は、グレー(バッジの色と文字はそのまま)。選んだ枠は、薄い色。
                    className={
                      !selectable
                        ? "bg-[#e6e9f0]"
                        : isChecked
                          ? "bg-brand-tint"
                          : ""
                    }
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
  );
}
