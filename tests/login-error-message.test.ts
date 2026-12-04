import { describe, expect, it } from "vitest";
import { LOGIN_ERROR_MESSAGES, loginErrorMessage } from "@/lib/messages";

// T-LGN-004 ログインの失敗(ME003)。ログイン画面に出す文言は、決めたものだけ。知らないコードや、
// 悪意のあるコードは、そのまま画面に出さず、「ログインに失敗しました」(ME003)にする(外部設計書 10 章、03 章)。

describe("ログイン画面に出すエラーの文言", () => {
  it("T-LGN-004 コードがなければ何も出さない。決めたコードは、その文言を出す", () => {
    expect(loginErrorMessage(undefined)).toBeNull();
    expect(loginErrorMessage("")).toBeNull();
    expect(loginErrorMessage("ME001")).toBe(LOGIN_ERROR_MESSAGES.ME001);
    expect(loginErrorMessage("ME002")).toBe(LOGIN_ERROR_MESSAGES.ME002);
    expect(loginErrorMessage("ME003")).toBe(LOGIN_ERROR_MESSAGES.ME003);
    expect(loginErrorMessage("ME005")).toBe(LOGIN_ERROR_MESSAGES.ME005);
  });

  it("T-LGN-004 知らないコードは、ME003 の文言にする。コードそのものは画面に出さない", () => {
    for (const code of [
      "access_denied",
      "ME999",
      "<script>alert(1)</script>",
      "constructor",
      "__proto__",
      "toString",
      "ME001 ",
    ]) {
      const message = loginErrorMessage(code);
      expect(message, code).toBe(LOGIN_ERROR_MESSAGES.ME003);
      expect(message, code).not.toContain(code.trim());
    }
  });

  it("ME003 の文言は、設計書のとおり", () => {
    expect(LOGIN_ERROR_MESSAGES.ME003).toBe(
      "ログインに失敗しました。もう一度お試しください。",
    );
  });
});
