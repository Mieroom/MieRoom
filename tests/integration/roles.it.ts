import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { testDb, closeDatabase, resetDatabase } from "./support/db";

// T-AUTH-042 管理者の判定(外部設計書 03 章、14-15 #7・#20)。役割は、画面や操作のたびに、サーバーが決める
// (getCurrentUser)。最初の管理者(環境変数 INITIAL_ADMIN_EMAIL)と、管理者の表(admin_emails)にあるメールが
// 時間割管理者。メールの大文字・小文字は区別しない。表を変えると、次の操作から変わる(再ログインは不要)。
// ログインの状態(Better Auth)だけを、差し替える。環境変数・DB の読み取りは、本物(DB)で。

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
const state = vi.hoisted(() => ({
  email: null as null | string,
  initialAdmin: "",
}));
vi.mock("@/lib/server/auth", () => ({
  getAuth: () => ({
    api: {
      getSession: async () =>
        state.email === null
          ? null
          : { user: { id: "u-1", name: "テスト 利用者", email: state.email } },
    },
  }),
}));
vi.mock("@/lib/server/env", () => ({
  getEnv: () => ({
    APP_ENV: "production",
    INITIAL_ADMIN_EMAIL: state.initialAdmin,
    // 学生の形: @ の前が 6 桁の数字。合わない学校のメールは先生
    STUDENT_EMAIL_PATTERN: /^[0-9]{6}$/,
  }),
}));
vi.mock("@/lib/server/db", async () => {
  const { testDb } = await import("./support/db");
  return { getDb: () => testDb() };
});

import { getCurrentUser } from "@/lib/server/session";

const roleFor = async (email: string | null) => {
  state.email = email;
  return (await getCurrentUser())?.role ?? null;
};

beforeEach(async () => {
  await resetDatabase();
  state.email = null;
  state.initialAdmin = "";
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeDatabase();
});

describe("管理者の判定(03 章)", () => {
  it("T-AUTH-042a 環境変数 INITIAL_ADMIN_EMAIL のメールは、時間割管理者。大文字・小文字は区別しない", async () => {
    state.initialAdmin = "Boss@School.example";
    expect(await roleFor("boss@school.example")).toBe("admin");
    expect(await roleFor("BOSS@SCHOOL.EXAMPLE")).toBe("admin");
    expect(await roleFor("someone@school.example")).toBe("teacher");
  });

  it("T-AUTH-042b 管理者の表(admin_emails)にあるメールは、時間割管理者。表にないメールはならない", async () => {
    await testDb().adminEmail.create({
      data: { email: "kanri@school.example" },
    });
    expect(await roleFor("kanri@school.example")).toBe("admin");
    expect(await roleFor("KANRI@School.Example")).toBe("admin");
    expect(await roleFor("other@school.example")).toBe("teacher");
    // 学生の形のメールは、表になければ、学生のまま
    expect(await roleFor("123456@school.example")).toBe("student");
  });

  it("T-AUTH-042c 管理者の表を変えると、次の操作から変わる(再ログインは不要)", async () => {
    const email = "tanaka@school.example";
    expect(await roleFor(email)).toBe("teacher");
    const row = await testDb().adminEmail.create({ data: { email } });
    expect(await roleFor(email)).toBe("admin");
    await testDb().adminEmail.delete({ where: { id: row.id } });
    expect(await roleFor(email)).toBe("teacher");
  });

  it("T-AUTH-042d 環境変数が未設定(空)のときは、空のメールも、ほかのメールも、管理者にならない", async () => {
    state.initialAdmin = "";
    expect(await roleFor("tanaka@school.example")).toBe("teacher");
    expect(await roleFor("")).toBe("student");
  });

  it("T-AUTH-042e ログインしていなければ、役割はない(null)", async () => {
    expect(await roleFor(null)).toBeNull();
  });

  it.fails(
    "T-AUTH-042f [既知 #90] 管理者の表に、大文字を含むメールを入れても、管理者になる(SQL で入れる運用: 13-8)",
    async () => {
      // 13-8 は、Neon の SQL 画面で表に入れる運用。大文字を含んだまま入れても、メールの大文字・小文字は
      // 区別しない決まり(14-15 #20)なので、管理者になること。
      await testDb().adminEmail.create({
        data: { email: "Mixed@School.Example" },
      });
      expect(await roleFor("mixed@school.example")).toBe("admin");
    },
  );
});
