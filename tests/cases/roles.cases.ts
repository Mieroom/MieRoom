import { defineCases } from "./schema";

// 管理者の判定(T-AUTH-042)のテストケース台帳。期待値は、外部設計書(03 章 権限とログイン、
// 14-15 #7・#20、13-8)から書いた。実装を見て期待値を決めない。役割は、画面や操作のたびに、サーバーが決める
// (getCurrentUser)。ログインの状態(Better Auth)だけを差し替え、環境変数と DB の読み取りは本物で確かめる。
// 学生の形(STUDENT_EMAIL_PATTERN)は「@ の前が 6 桁の数字」。合わない学校のメールは先生。
const SEED =
  "学生の形は @ の前が 6 桁の数字。管理者の表(admin_emails)は空。環境変数 INITIAL_ADMIN_EMAIL は、ケースごとに指定";

export const ROLE_CASES = defineCases([
  {
    id: "T-AUTH-042a",
    title:
      "環境変数 INITIAL_ADMIN_EMAIL のメールは、時間割管理者。大文字・小文字は区別しない",
    refs: ["03 章(管理者の決め方)", "14-15 #7", "14-15 #20"],
    priority: "高",
    kind: "結合",
    precondition: SEED + "。INITIAL_ADMIN_EMAIL は Boss@School.example",
    input:
      "メール boss@school.example、BOSS@SCHOOL.EXAMPLE、someone@school.example で、それぞれ役割を決める",
    expected: "前の 2 つは時間割管理者。someone@… は先生(学生の形に合わない)",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-AUTH-042b",
    title:
      "管理者の表(admin_emails)にあるメールは、時間割管理者。表にないメールはならない",
    refs: ["03 章", "14-15 #7", "13-8"],
    priority: "高",
    kind: "結合",
    precondition: SEED + "。管理者の表に kanri@school.example が 1 件",
    input:
      "メール kanri@school.example、KANRI@School.Example、other@school.example、123456@school.example で、それぞれ役割を決める",
    expected:
      "前の 2 つは時間割管理者(大文字・小文字は区別しない)。other@… は先生。123456@… は学生",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-AUTH-042c",
    title: "管理者の表を変えると、次の操作から変わる(再ログインは不要)",
    refs: ["03 章", "13-8(管理者の変更が効くとき)", "14-15 #7"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input:
      "tanaka@school.example の役割を決める。表に足して、もう一度。表から消して、もう一度",
    expected:
      "先生 → 時間割管理者 → 先生。ログインし直さなくても、次の操作から変わる",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-AUTH-042d",
    title: "環境変数が空のとき、空のメールも、ほかのメールも、管理者にならない",
    refs: ["03 章", "14-15 #7"],
    priority: "高",
    kind: "結合",
    precondition: SEED + "。INITIAL_ADMIN_EMAIL は空",
    input:
      "メール tanaka@school.example と、空のメールで、それぞれ役割を決める",
    expected: "tanaka@… は先生。空のメールは、管理者にならず、学生",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-AUTH-042f",
    title:
      "管理者の表に、大文字を含むメールを入れても、管理者になる(SQL で入れる運用)",
    refs: [
      "13-8(Neon の SQL 画面で表に入れる)",
      "14-15 #20(メールは大文字・小文字を区別しない)",
    ],
    priority: "中",
    kind: "結合",
    precondition:
      SEED + "。管理者の表に Mixed@School.Example(大文字を含む)が 1 件",
    input: "ログインしたメール mixed@school.example の役割を決める",
    expected: "時間割管理者(メールの大文字・小文字は区別しない決まり)",
    specStatus: "確定",
    review: null,
    issues: [90],
  },
  {
    id: "T-AUTH-042e",
    title: "ログインしていなければ、役割はない(ログインなし)",
    refs: ["03 章", "ME005"],
    priority: "高",
    kind: "結合",
    precondition: SEED + "。セッションなし",
    input: "現在の利用者を読む",
    expected: "利用者はない(null)。権限のある処理に進めない",
    specStatus: "確定",
    review: null,
  },
]);
