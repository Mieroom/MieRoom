"use client";

import { useMemo, useSyncExternalStore } from "react";
import { Icon } from "@/components/ui/icon";
import { parsePins, pinnedOnly } from "@/lib/domain/teacher-pins";
import { locationTitle } from "./teacher-location";
import { readStored, subscribe } from "./teacher-pin-store";
import type { TeacherLocation } from "./teachers-view";

/** What the home needs of a 先生: the name and where they are. Nothing else is sent. */
export type PinnableTeacher = {
  id: string;
  name: string;
  location: TeacherLocation;
};

// S02 「先生の位置」: the 先生 with a ☆ (set in S05, kept in this browser only), with where they
// are. More than a few: the list scrolls inside the card. The server sends every 先生's name
// and place (the same as S05 shows everybody); the ☆ decide here which ones are shown.
export function HomePinnedTeachers({
  teachers,
}: {
  teachers: PinnableTeacher[];
}) {
  const stored = useSyncExternalStore(subscribe, readStored, () => null);
  const pinned = useMemo(
    () => pinnedOnly(teachers, parsePins(stored)),
    [teachers, stored],
  );

  if (pinned.length === 0) {
    return (
      <p className="mt-3 text-xs text-muted">
        先生一覧で☆を押した先生が、ここに出ます。
      </p>
    );
  }
  return (
    // tabIndex: a scrolling box must be reachable by keyboard.
    <ul
      aria-label="☆を付けた先生の位置"
      tabIndex={0}
      className="mt-3 flex max-h-[9.5rem] flex-col gap-1.5 overflow-y-auto overscroll-contain pr-1"
    >
      {pinned.map((teacher) => {
        const isRoom = teacher.location.kind === "room";
        return (
          <li
            key={teacher.id}
            className="flex items-center justify-between gap-3 rounded-[9px] bg-[#f6f8fc] px-3 py-2"
          >
            <span className="min-w-0 truncate text-sm font-semibold">
              {teacher.name}
            </span>
            <span
              className={`flex shrink-0 items-center gap-1 text-sm ${
                isRoom ? "font-bold text-navy" : "text-[#4a576c]"
              }`}
            >
              {isRoom && <Icon name="pin" size={15} />}
              {locationTitle(teacher.location)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
