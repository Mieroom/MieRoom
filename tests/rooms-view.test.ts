import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RoomsView } from "@/components/screens/rooms-view";

// 「選んだ予約」の部品(RoomsTable)は、ブラウザの保存とルーターを使う。この画面の「今日」ボタンだけを見るので、差し替える。
vi.mock("@/components/screens/rooms-table", () => ({
  RoomsTable: () => null,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => "/rooms",
  useSearchParams: () => new URLSearchParams(),
}));

const render = (date: string) =>
  renderToStaticMarkup(
    createElement(RoomsView, {
      date,
      today: "2026-12-11",
      rooms: [],
      undecidedClasses: [],
      canApply: true,
    }),
  );

describe("RoomsView: 「今日」ボタン (S04)", () => {
  it("今日と別の日を見ているときは、今日に戻るリンクが出る", () => {
    const html = render("2026-12-14");
    expect(html).toMatch(
      /<a[^>]*href="\/rooms\?date=2026-12-11"[^>]*>[^<]*今日/,
    );
  });

  it("もう今日を見ているときは、押せない(リンクにならない)", () => {
    const html = render("2026-12-11");
    expect(html).not.toContain('href="/rooms?date=2026-12-11"');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[^<]*今日/);
  });
});
