"use client";

import { useMemo, useSyncExternalStore } from "react";
import { Icon } from "@/components/ui/icon";
import { Badge, Card } from "@/components/ui/parts";
import { parsePins, pinnedFirst, togglePin } from "@/lib/domain/teacher-pins";
import type { TeacherLocation, TeacherRow } from "./teachers-view";

// The cards of S05. A browser component only because of the pins: they live in this
// browser's storage. The server renders the 表記の順, and the pins apply on arrival.

const STORAGE_KEY = "mieroom.pinnedTeachers";

const listeners = new Set<() => void>();
// Used when storage cannot be written: the pins then last until the page is reloaded.
let unsaved: string | null = null;

function readStored(): string | null {
  if (unsaved !== null) return unsaved;
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStored(value: string) {
  try {
    localStorage.setItem(STORAGE_KEY, value);
    unsaved = null;
  } catch {
    unsaved = value;
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener); // changed in another tab
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function LocationBox({ location }: { location: TeacherLocation }) {
  const title =
    location.kind === "room"
      ? location.room
      : location.kind === "out-of-area"
        ? "検知エリア外"
        : location.kind === "unavailable"
          ? "確認できません"
          : "位置情報なし";
  const note =
    location.kind === "room"
      ? "いま検知されている教室です"
      : location.kind === "out-of-area"
        ? "受信機に検知されていません(校外という意味ではありません)"
        : location.kind === "unavailable"
          ? "位置を受け取れていません"
          : "タグが登録されていません";
  // Only a real room is loud (large navy on the brand tint). 検知エリア外 and
  // 位置情報なし are quieter, so they do not read like a place.
  const isRoom = location.kind === "room";
  return (
    <div
      className={`flex items-center justify-between gap-2.5 rounded-[9px] p-3.5 ${isRoom ? "bg-brand-tint" : "bg-[#f6f8fc]"}`}
    >
      <div className="min-w-0">
        <strong
          className={
            isRoom
              ? "text-[19px] text-navy"
              : "text-[15px] font-semibold text-[#4a576c]"
          }
        >
          {title}
        </strong>
        <p className="mt-0.5 text-[11px] text-[#586579]">{note}</p>
      </div>
      {/* マークは、教室が出ているときのピンだけ。それ以外(検知エリア外・確認できません・位置情報なし)
          は、文字だけにする (2026-12-01)。 */}
      {isRoom && <Icon name="pin" size={23} className="text-navy" />}
    </div>
  );
}

export function TeacherCards({ teachers }: { teachers: TeacherRow[] }) {
  const stored = useSyncExternalStore(subscribe, readStored, () => null);
  const pins = useMemo(() => parsePins(stored), [stored]);

  return (
    // overflow-anchor: without it the browser scrolls after a card that moved, so
    // pressing ☆ lower down would jump the page to the top.
    <div className="grid gap-4 [overflow-anchor:none] lg:grid-cols-2 2xl:grid-cols-3">
      {pinnedFirst(teachers, pins).map((teacher) => {
        const pinned = pins.includes(teacher.id);
        return (
          <Card key={teacher.id} className="flex flex-col gap-4 p-5">
            <div className="flex items-center gap-3">
              <div className="min-w-0 text-[17px] font-bold">
                {teacher.name}
              </div>
              <div className="ml-auto flex items-center gap-2">
                {teacher.location.kind === "room" && (
                  <Badge kind="available">検知中</Badge>
                )}
                {/* -my-2: a 40px target without making the name's row taller. */}
                <button
                  type="button"
                  aria-pressed={pinned}
                  aria-label={`${teacher.name}を上に固定`}
                  title={pinned ? "固定を外す" : "上に固定"}
                  className={`-my-2 -mr-2 grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-brand-tint ${pinned ? "text-brand-dark" : "text-muted"}`}
                  onClick={(event) => {
                    const button = event.currentTarget;
                    writeStored(JSON.stringify(togglePin(pins, teacher.id)));
                    // Moving the card in the page can drop the keyboard focus.
                    requestAnimationFrame(() =>
                      button.focus({ preventScroll: true }),
                    );
                  }}
                >
                  <Icon
                    name="star"
                    size={21}
                    className={pinned ? "fill-current" : ""}
                  />
                </button>
              </div>
            </div>
            <LocationBox location={teacher.location} />
            {teacher.assignments.length > 0 && (
              // mt-auto: 担当 sits at the bottom, at the same height in every card of a row.
              <details className="group mt-auto text-xs">
                <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 font-semibold text-brand-dark [&::-webkit-details-marker]:hidden">
                  <Icon
                    name="chevron"
                    size={14}
                    className="transition-transform group-open:rotate-90 motion-reduce:transition-none"
                  />
                  担当({teacher.assignments.length})
                </summary>
                <ul className="mt-1 flex flex-col gap-1 pl-5 text-muted">
                  {teacher.assignments.map((item) => (
                    <li key={`${item.className}/${item.subject}`}>
                      <span className="text-ink">{item.className}</span>{" "}
                      {item.subject}
                      <span className="ml-1.5">
                        ({item.rooms.join("、") || "各教室"})
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Card>
        );
      })}
    </div>
  );
}
