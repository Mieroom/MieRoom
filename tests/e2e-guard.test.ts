import { beforeEach, describe, expect, it, vi } from "vitest";

// 画面を通すテスト (段階 D) の DB の安全装置 (e2e/shims/adapter-neon.ts)。閉じる側に倒れること:
// 本番の DB (.env.local の DATABASE_URL) や、名前が _test で終わらない外の DB には、つながない。
// .env.local は、手元にあって CI にはないので、ファイルの読み込みを差し替えて確かめる。

const files = vi.hoisted(() => ({ envLocal: null as string | null }));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    readFileSync: (path: unknown, ...rest: unknown[]) => {
      if (path === ".env.local") {
        if (files.envLocal === null) throw new Error("ENOENT");
        return files.envLocal;
      }
      return (actual.readFileSync as (...a: unknown[]) => unknown)(
        path,
        ...rest,
      );
    },
  };
});

import { assertSafeE2eDatabase } from "../e2e/shims/adapter-neon";

const SHARED = "postgresql://owner:secret@ep-shared-1.example.com/neondb";

beforeEach(() => {
  files.envLocal = `DATABASE_URL=${SHARED}\nDATABASE_URL_UNPOOLED="${SHARED}"\n`;
});

describe("e2e の DB の安全装置", () => {
  it("このコンピューターの DB は通す(名前は問わない)", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      expect(() =>
        assertSafeE2eDatabase(`postgresql://u:p@${host}:5432/anything`),
      ).not.toThrow();
    }
  });

  it("外の DB は、名前が _test で終わるときだけ通す", () => {
    expect(() =>
      assertSafeE2eDatabase(
        "postgresql://u:p@ep-test-1.example.com/mieroom_test",
      ),
    ).not.toThrow();
    for (const name of ["neondb", "mieroom", "test_db", "mieroom_test2", ""]) {
      expect(
        () =>
          assertSafeE2eDatabase(
            `postgresql://u:p@ep-test-1.example.com/${name}`,
          ),
        name,
      ).toThrow();
    }
  });

  it("共有の DB(.env.local の接続先)と同じ場所は、名前が _test で終わっても止める", () => {
    files.envLocal =
      "DATABASE_URL=postgresql://o:s@ep-same.example.com/prod_test\n";
    expect(() =>
      assertSafeE2eDatabase("postgresql://u:p@ep-same.example.com/prod_test"),
    ).toThrow(/共有の DB/);
    // 別のホストなら通る
    expect(() =>
      assertSafeE2eDatabase("postgresql://u:p@ep-other.example.com/prod_test"),
    ).not.toThrow();
  });

  it("接続先が読めない・文字でないときは、つながずに止める", () => {
    for (const value of [undefined, null, "", "not a url", 5, {}]) {
      expect(() => assertSafeE2eDatabase(value), String(value)).toThrow();
    }
  });

  it("エラーの文に、接続文字列(パスワードなど)を出さない", () => {
    const secret =
      "postgresql://user:very-secret-password@ep-x.example.com/neondb";
    try {
      assertSafeE2eDatabase(secret);
      expect.unreachable();
    } catch (error) {
      expect(String((error as Error).message)).not.toContain("very-secret");
      expect(String((error as Error).message)).not.toContain(
        "ep-x.example.com",
      );
    }
  });

  it(".env.local がない(CI)ときは、共有の比較をしないで、ほかの規則だけで判定する", () => {
    files.envLocal = null;
    expect(() =>
      assertSafeE2eDatabase("postgresql://u:p@localhost/x"),
    ).not.toThrow();
    expect(() =>
      assertSafeE2eDatabase("postgresql://u:p@ep-x.example.com/neondb"),
    ).toThrow();
  });
});
