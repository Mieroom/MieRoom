import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrandMark } from "@/components/shell/brand-mark";

// ミエルームのアイコンが、同じ画面に 2 つ以上あっても、ID が重ならない。重なると、見えない方
// (学生のスマホのメニュー。display: none)のグラデーションを見えている方が使えず、アイコンが
// 空に描かれる (2026-12-10 に、スマホの上の帯で見つけた)。

const idsOf = (html: string) =>
  [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
const refsOf = (html: string) =>
  [...html.matchAll(/url\(#([^)]+)\)/g)].map((match) => match[1]);

describe("BrandMark の SVG の ID", () => {
  it.each(["plain", "tile"] as const)(
    "%s: 2 つ並べても、ID が 1 つも重ならない",
    (variant) => {
      const html = renderToStaticMarkup(
        createElement(
          Fragment,
          null,
          createElement(BrandMark, { variant }),
          createElement(BrandMark, { variant }),
        ),
      );
      const ids = idsOf(html);
      expect(ids.length).toBeGreaterThan(10);
      expect(new Set(ids).size).toBe(ids.length);
    },
  );

  it.each(["plain", "tile"] as const)(
    "%s: 使っている url(#…) は、全部、同じアイコンの中の ID を指す",
    (variant) => {
      const one = renderToStaticMarkup(createElement(BrandMark, { variant }));
      const ids = new Set(idsOf(one));
      const refs = refsOf(one);
      expect(refs.length).toBeGreaterThan(5);
      for (const ref of refs) expect(ids.has(ref), ref).toBe(true);
    },
  );

  it("ID に、url(#…) の中で困る文字(コロンなど)がない", () => {
    const html = renderToStaticMarkup(createElement(BrandMark));
    for (const id of idsOf(html)) expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});
