import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 時間割の「変更」ボタン(授業の変更 S14)は、行き先のページがあるときだけ出す。
// 作る前に出ていて、押すと「ページが見つかりません」になった (2026-12-10)。

const root = process.cwd();
const timetablePage = readFileSync(
  path.join(root, "app/(main)/timetable/page.tsx"),
  "utf8",
);
const ready = /const LESSON_CHANGE_READY = (true|false);/.exec(
  timetablePage,
)?.[1];
const view = readFileSync(
  path.join(root, "components/screens/timetable-view.tsx"),
  "utf8",
);
const basePath = /changeBasePath = "([^"]+)"/.exec(view)?.[1];

describe("授業の変更(S14)の入口", () => {
  it("フラグがある", () => {
    expect(ready).toMatch(/^(true|false)$/);
    expect(basePath).toBe("/teacher/lessons");
  });

  it("「変更」のリンク先のページがあるときだけ、フラグが true(ないのに true も、あるのに false も失敗)", () => {
    const pageExists = existsSync(
      path.join(root, "app/(main)/teacher/lessons/[id]/page.tsx"),
    );
    expect(ready === "true").toBe(pageExists);
  });

  it("時間割のページは、フラグが false のとき、先生にも「変更」を出さない", () => {
    expect(timetablePage).toContain(
      'canChange={LESSON_CHANGE_READY && hasRole(user, "teacher")}',
    );
  });
});
