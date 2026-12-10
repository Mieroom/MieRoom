import type { TeacherLocation } from "./teachers-view";

/** The place or state shown for a 先生 (R7-2): a room name, or one of three states. */
export function locationTitle(location: TeacherLocation): string {
  return location.kind === "room"
    ? location.room
    : location.kind === "out-of-area"
      ? "検知エリア外"
      : location.kind === "unavailable"
        ? "確認できません"
        : "位置情報なし";
}
