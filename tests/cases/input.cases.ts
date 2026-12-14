import { defineCases } from "./schema";

// 入力の NUL 文字(制御文字)のテストケース台帳。期待値は、外部設計書 14-19 #3(500 は想定外の失敗だけで、
// 入力の不正では返さない。どの場合も DB は変えない)から書いた。実装を見て期待値を決めない。
// 「400 で拒否する」か「取り除いて受け付ける」かは、まだ決めていないので、条件付き。
// 基準の「いま」は 2026-11-10(火)10:00 JST。
const SEED =
  "seedBase(教室「展示室」「101」、クラス「システム専攻1年」、講師「田村」タグ 12)と、教科「プログラミング」、受信機 304(展示室)";
const EXPECTED =
  "500 にしない(400 番台で拒否するか、取り除いて受け付ける)。どちらにするかは未決";

const nul = (
  id: string,
  title: string,
  input: string,
  refs: string[],
  precondition = SEED,
) => ({
  id,
  title: `${title}に NUL 文字があっても、500 にしない`,
  refs: ["14-19 #3", ...refs],
  priority: "低" as const,
  kind: "結合" as const,
  precondition,
  input,
  expected: EXPECTED,
  specStatus: "条件付き" as const,
  review: null,
  // 2026-12-14: #99 は、すべて直した (書き込みの入り口と先生一覧は lib/domain/text.ts、CSV・位置・同期は入り口で断る)。
  issues: [],
});

const NO_CLASS = `${SEED}。時間割未定(ME201)を避けるため、クラスは消す`;

export const INPUT_CASES = defineCases([
  nul("T-INP-001", "教室の名前", "S21 の教室の追加で、名前に NUL", ["S21"]),
  nul("T-INP-002", "教室の棟・階", "S21 の教室の追加で、棟・階に NUL", ["S21"]),
  nul("T-INP-003", "教室の備考", "S21 の教室の追加で、備考に NUL", ["S21"]),
  nul("T-INP-004", "講師の名前", "S21 の講師の追加で、名前に NUL", ["S21"]),
  nul("T-INP-005", "教科の名前", "S21 の教科の追加で、名前に NUL", ["S21"]),
  nul("T-INP-006", "クラスの名前", "S21 のクラスの追加で、名前に NUL", ["S21"]),
  nul("T-INP-007", "休み・行事の名称", "休み・行事の追加で、名称に NUL", [
    "S23",
  ]),
  nul("T-INP-008", "モニターの名前", "S27 の追加で、名前に NUL", ["S27"]),
  nul("T-INP-009", "予約の申請の備考", "学生の申請で、備考に NUL", ["S06"]),
  nul(
    "T-INP-010",
    "代理入力の備考",
    "代理入力で、備考に NUL",
    ["S12"],
    NO_CLASS,
  ),
  nul(
    "T-INP-011",
    "代理入力の依頼者の ID",
    "代理入力で、依頼者の ID に NUL",
    ["S12", "R4-9"],
    NO_CLASS,
  ),
  nul("T-INP-012", "取り込むファイルの行事名", "取込用 CSV の行事名に NUL", [
    "S20",
  ]),
  nul("T-INP-013", "中継の位置の教室 ID", "位置のイベントの roomId に NUL", [
    "IF01",
  ]),
  nul("T-INP-014", "中継の同期の教室 ID", "同期の present の roomId に NUL", [
    "14-23",
  ]),
  nul("T-INP-015", "先生一覧の検索語", "先生一覧を q=NUL で開く", ["S05"]),
  {
    id: "T-INP-016",
    title: "クラスのホームルーム教室の ID が UUID の形でなくても、500 にしない",
    refs: ["14-19 #3", "S21"],
    priority: "低",
    kind: "結合",
    precondition: SEED,
    input: "S21 のクラスの追加で、homeRoomId に「abc」(NUL は含まない)",
    expected: "400 番台で拒否する。DB は変わらない",
    specStatus: "確定",
    review: null,
    issues: [100],
  },
  {
    id: "T-INP-017",
    title: "用途と教室 ID に NUL があれば、400 で拒否し、DB は変わらない",
    refs: ["14-19 #3", "ME107", "ME109"],
    priority: "低",
    kind: "結合",
    precondition: SEED,
    input: "申請の用途、申請の教室 ID、使用止めの教室 ID に、それぞれ NUL",
    expected: "どれも 400。DB は変わらない",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-INP-018",
    title: "代理入力の依頼者の名前の NUL は、取り除いて保存する",
    refs: ["R4-9"],
    priority: "低",
    kind: "結合",
    precondition: NO_CLASS,
    input: "代理入力で、依頼者の名前を「佐(NUL)藤」にする",
    expected: "200。保存される依頼者の名前は「佐藤」",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-INP-019",
    title: "依頼者の検索のことばの NUL は、取り除いて検索する",
    refs: ["14-19 #3", "S12"],
    priority: "低",
    kind: "結合",
    precondition: SEED,
    input: "先生が、依頼者を「学(NUL)生」で検索する",
    expected: "200。「学生」で検索したのと同じ結果",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-INP-020",
    title: "比較: NUL を含まない同じ要求は、どれも成功する",
    refs: ["T-INP-001〜015 の前提の確認"],
    priority: "低",
    kind: "結合",
    precondition: SEED,
    input: "T-INP-001〜015 の要求を、NUL を除いて送る",
    expected: "どれも成功する(200)",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-INP-021",
    title: "NUL を含む要求が失敗しても、DB の中身は変わらない",
    refs: ["14-19 #3"],
    priority: "中",
    kind: "結合",
    precondition: SEED,
    input:
      "T-INP-001〜013 と 016 の要求を送り、全部の表の中身を前後で比べる(同期は T-INP-022)",
    expected: "失敗の応答のときは、どの表の中身も変わらない",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-INP-022",
    title: "同期の教室 ID に NUL があって失敗するときも、DB は変えない",
    refs: ["14-19 #3", "14-23"],
    priority: "中",
    kind: "結合",
    precondition: SEED,
    input:
      "同期の present の roomId に NUL を入れて送り、全部の表の中身を前後で比べる",
    expected: "失敗の応答のときは、どの表の中身も変わらない(心拍も書かない)",
    specStatus: "確定",
    review: null,
    issues: [],
  },
]);
