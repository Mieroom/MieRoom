import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 画面(S21 マスタ)の入力欄の名前が、送る本文の予約された名前と、重ならないこと(Issue #34)。
// 画面は { kind: タブ, id, version, ...フォームの項目 } の形で送る。フォームの項目に kind / id / version が
// あると、あとから、マスタの種類・行・版を、上書きしてしまう(教室の「分類」が kind で、教室を保存できなかった)。
const SOURCE = readFileSync(
  path.join(process.cwd(), "components", "screens", "master-editor.tsx"),
  "utf8",
);
const RESERVED = ["kind", "id", "version"];

describe("S21 マスタの入力欄の名前", () => {
  const names = [...SOURCE.matchAll(/\bname="([A-Za-z_]+)"/g)].map(
    (match) => match[1],
  );

  it("入力欄の名前を、読み取れている(読み取り方の確認)", () => {
    expect(names).toContain("name");
    expect(names).toContain("roomKind");
    expect(names.length).toBeGreaterThan(8);
  });

  it("入力欄の名前は、送る本文の予約された名前(kind・id・version)と重ならない", () => {
    expect(names.filter((name) => RESERVED.includes(name))).toEqual([]);
  });
});
