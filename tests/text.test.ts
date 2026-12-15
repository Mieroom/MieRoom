import { describe, expect, it } from "vitest";
import { hasControl, stripControl } from "@/lib/domain/text";

// 人が入れた文字から、DB が受け付けない NUL などの制御文字を取り除く共通の部品。
// PostgreSQL は NUL (U+0000) を含む文字列を受け付けない (22021)。取らずに渡すと、その 1 回が 500 になる。

describe("stripControl (NUL などの制御文字を取る)", () => {
  it("NUL を取る。前後や途中、続けて入っていても、全部取る", () => {
    expect(stripControl("a\u0000b")).toBe("ab");
    expect(stripControl("\u0000abc")).toBe("abc");
    expect(stripControl("abc\u0000")).toBe("abc");
    expect(stripControl("\u0000\u0000a\u0000\u0000b\u0000")).toBe("ab");
    expect(stripControl("\u0000")).toBe("");
  });

  it("ほかの制御文字 (U+0001〜U+001F, U+007F) も取る。ただし、タブ・改行・復帰は残す", () => {
    expect(stripControl("a\u0001\u0007\u001b\u007fb")).toBe("ab");
    expect(stripControl("a\u000bb\u000cc")).toBe("abc");
    expect(stripControl("1行目\n2行目\r\n\t3行目")).toBe(
      "1行目\n2行目\r\n\t3行目",
    );
  });

  it("ふつうの文字は、1 文字も変えない (日本語・絵文字・全角空白・前後の空白)", () => {
    const text = "  自習室 A1・２階 😀　メモ  ";
    expect(stripControl(text)).toBe(text);
    expect(stripControl("")).toBe("");
  });

  it("%00 のような「文字として書いた」ものは、制御文字ではないので、そのまま", () => {
    expect(stripControl("%00")).toBe("%00");
    expect(stripControl("\\u0000")).toBe("\\u0000");
  });
});

describe("hasControl (ID を確かめる。制御文字が 1 つでもあれば true)", () => {
  it("NUL・そのほかの制御文字・改行・タブ・DEL のどれでも true", () => {
    for (const text of [
      "a\u0000b",
      "\u0000",
      "a\u0001",
      "a\nb",
      "a\tb",
      "a\rb",
      "a\u007f",
    ]) {
      expect(hasControl(text)).toBe(true);
    }
  });
  it("ふつうの文字・空の文字・日本語・記号は false (何度呼んでも同じ答え)", () => {
    for (const text of ["", "304", "room-102", "A_b.c", "教室１０２", " "]) {
      expect(hasControl(text)).toBe(false);
      expect(hasControl(text)).toBe(false);
    }
    // 同じ入力を続けて呼んでも、答えが変わらない (正規表現の状態を持ち越さない)
    expect(hasControl("a\u0000")).toBe(true);
    expect(hasControl("a\u0000")).toBe(true);
  });
});
