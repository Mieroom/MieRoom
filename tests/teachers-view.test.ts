import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
import {
  TeachersView,
  type TeacherRow,
} from "@/components/screens/teachers-view";

// 先生一覧 (S05)。「名前で絞る」の検索欄は出す (2026-12-10 に隠し、2026-12-11 に戻した)。

const teachers: TeacherRow[] = [
  {
    id: "t1",
    name: "岸本",
    location: { kind: "room", room: "302" },
    assignments: [],
  },
  {
    id: "t2",
    name: "三和田",
    location: { kind: "out-of-area" },
    assignments: [],
  },
];

const render = (query: string, basePath?: string) =>
  renderToStaticMarkup(
    createElement(TeachersView, { teachers, query, basePath, miniGame: true }),
  );

describe("TeachersView: 検索欄を出す", () => {
  it("名前で絞る欄(name=q の入力、絞り込みボタン)がある", () => {
    const html = render("");
    expect(html).toMatch(/name="q"/);
    expect(html).toContain("<form");
  });

  it("先生のカードと、☆の固定は出る", () => {
    const html = render("");
    expect(html).toContain("岸本");
    expect(html).toContain("三和田");
    expect(html).toContain("岸本を上に固定");
    expect(html).toContain("2人を表示");
  });

  it("検索語が入力欄に入る", () => {
    const html = render("岸", "/teachers");
    expect(html).toMatch(/name="q"[^>]*value="岸"|value="岸"[^>]*name="q"/);
  });

  it("検索語の特別な文字は、画面で無害になる(タグとして出ない)", () => {
    const html = render('<script>alert(1)</script>"', "/teachers");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
