import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  TeachersView,
  type TeacherRow,
} from "@/components/screens/teachers-view";

// 先生一覧 (S05)。「名前で絞る」の検索欄は、画面に出さない (2026-12-10)。部品とサーバー側の処理は残す
// (URL の ?q= は使える)。検索欄がないので、?q= で絞っているときは、やめるリンクを出す。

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

describe("TeachersView: 検索欄を出さない", () => {
  it("名前で絞る欄(name=q の入力、絞り込みボタン)がない。ミニゲームを遊べる役割でも同じ", () => {
    const html = render("");
    expect(html).not.toMatch(/name="q"/);
    expect(html).not.toContain("名前で絞る");
    expect(html).not.toContain("絞り込む");
    expect(html).not.toContain("<form");
  });

  it("先生のカードと、☆の固定は出る", () => {
    const html = render("");
    expect(html).toContain("岸本");
    expect(html).toContain("三和田");
    expect(html).toContain("岸本を上に固定");
    expect(html).toContain("2人を表示");
  });

  it("?q= がないときは、絞り込みをやめるリンクを出さない", () => {
    const html = render("");
    expect(html).not.toContain("絞り込みをやめる");
    expect(html).not.toContain("で絞り込み中");
  });

  it("?q= で絞っているときは、何で絞っているかと、やめるリンク(元の一覧へ)を出す", () => {
    const html = render("岸", "/teachers");
    expect(html).toContain("「岸」で絞り込み中");
    expect(html).toMatch(
      /<a [^>]*href="\/teachers"[^>]*>絞り込みをやめる<\/a>/,
    );
    const other = render("岸", "/_dev/s05");
    expect(other).toMatch(/href="\/_dev\/s05"/);
  });

  it("検索語の特別な文字は、画面で無害になる(タグとして出ない)", () => {
    const html = render('<script>alert(1)</script>"', "/teachers");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
