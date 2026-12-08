import { defineCases } from "./schema";

// 予約の申請(T-RSV。S06)と、入り口の権限(T-AUTH)のテストケース台帳。期待値は、外部設計書(規則 R4-2〜R4-5、
// メッセージ ME101〜ME111、07 章)とテスト設計書 4-1・4-2 から書いた。実装を見て期待値を決めない。
// 基準の「いま」は 2026-11-10(火)10:00 JST。教室は展示室、学生は「学生 一郎」。
// テスト設計書の 1 行を、1 つのテストが 2 つ分まとめて確かめているもの(テスト名の ID が 2 つ)は、台帳では、先頭の ID に
// まとめる: T-RSV-002(003 を含む)、T-RSV-009(010 を含む)。
// T-RSV-017(同じ枠に承認済みがあっても申請できる)は、2026-12-04 にテストを足して載せた(T-RSV-016 は、承認待ちの重なりだけ)。
// T-RSV-018(休講の授業。S14 の実装後)は、機能が未実装のため、台帳には載せない。
const SEED =
  "展示室(空き教室)・101(ホームルーム)・クラス「システム専攻1年」。全校の休み・行事は 11/12〜13 学園祭、11/23 勤労感謝の日、12/9 防災訓練。学生でログイン。予約・授業・使用止めはなし";

export const RESERVATION_APPLY_CASES = defineCases([
  {
    id: "T-RSV-001",
    title: "正常な申請は MI101。承認待ちで保存され、申請者の氏名が残る",
    refs: ["R4-2〜R4-5", "MI101", "S06", "テスト設計書 4-2 T-RSV-001"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input: "展示室の 11/16(月)の 1限前半〜1限後半を、用途「自習」で申請する",
    expected:
      "200 と MI101。予約が 1 件、承認待ちで保存される(申請者の ID と氏名つき)",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-002",
    title:
      "申請の締め切りの境界: 11/16(月)の枠は、前の営業日(11/11 水。11/12・13 は学園祭)の 12:00 まで",
    refs: ["R4-3", "ME101", "テスト設計書 4-2 T-RSV-002・003"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input:
      "「いま」を 11/11(水)11:59 と 12:00 にして、展示室の 11/16(月)の枠を申請する",
    expected: "11:59 は申請できる(200)。12:00 は申請できず、ME101",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-004",
    title:
      "休みをまたぐ締め切り: 11/24(火)の枠は、前の営業日 11/20(金)の 12:00 まで",
    refs: ["R4-3", "ME101", "テスト設計書 4-2 T-RSV-004"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input:
      "「いま」を 11/20(金)11:59 と 12:00 にして、11/24(火)の枠を申請する(11/21 土・22 日・23 勤労感謝の日は営業日ではない)",
    expected: "11:59 は申請できる。12:00 は 400 と ME101",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-005",
    title: "当日の枠は申請できない(ME101)",
    refs: ["R4-2", "ME101", "テスト設計書 4-2 T-RSV-005"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input: "「いま」が 11/10 10:00 のとき、11/10 の枠を申請する",
    expected: "400 と ME101。何も保存しない",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-006",
    title: "過ぎた日の枠は ME103",
    refs: ["R4-2", "ME103", "テスト設計書 4-2 T-RSV-006"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input: "「いま」が 11/10 のとき、11/9(昨日)の枠を申請する",
    expected: "400 と ME103。何も保存しない",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-007",
    title: "30 日先の境界: 12/10(木)は申請できる、12/11(金)は ME102",
    refs: ["R4-2", "ME102", "テスト設計書 4-2 T-RSV-007"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input:
      "「いま」が 11/10 のとき、12/10(30 日後)と 12/11(31 日後)の枠を申請する",
    expected: "12/10 は 200 と MI101。12/11 は 400 と ME102",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-008",
    title: "昼休みをまたぐ続いた枠(2限後半 + 3限前半)は申請できる",
    refs: ["R4-4", "テスト設計書 4-2 T-RSV-008"],
    priority: "中",
    kind: "結合",
    precondition: SEED,
    input:
      "展示室の 11/16 の 2限後半(枠 4)と 3限前半(枠 5)を、1 つの申請で送る",
    expected: "200 と MI101",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-009",
    title: "枠の間が空く申請と、枠が 0 件の申請は ME104",
    refs: ["R4-4", "ME104", "テスト設計書 4-2 T-RSV-009・010"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input:
      "1限前半と 2限前半(間が空く)を送る。枠を 1 つも選ばずに送る(画面では押せないが、サーバーは受ける)",
    expected: "どちらも 400 と ME104。何も保存しない",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-011",
    title: "授業がある枠は ME105。授業のない枠は申請できる",
    refs: ["R4-5", "ME105", "テスト設計書 4-2 T-RSV-011"],
    priority: "高",
    kind: "結合",
    precondition:
      SEED + "。展示室の 11/17(火)の 1限に、区分「固定」の授業がある",
    input: "11/17 の 1限前半と、授業のない 2限前半を、それぞれ申請する",
    expected: "1限前半は 400 と ME105。2限前半は 200 と MI101",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-012",
    title: "使用止めの時限を一部でも含めば、申請ごと ME106",
    refs: ["R4-5", "R4-10", "ME106", "テスト設計書 4-2 T-RSV-012"],
    priority: "高",
    kind: "結合",
    precondition: SEED + "。展示室の 11/17(火)の 1限が使用止め",
    input:
      "11/17 の 1限後半と 2限前半(使用止めの枠を一部含む)を、1 つの申請で送る",
    expected: "400 と ME106。何も保存しない",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-013",
    title: "用途が空なら ME107",
    refs: ["R4-5", "ME107", "テスト設計書 4-2 T-RSV-013"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input: "用途を空にして申請する",
    expected: "400 と ME107。何も保存しない",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-014",
    title: "備考の境界: 100 文字は申請できる、101 文字は ME108",
    refs: ["R4-5", "ME108", "テスト設計書 4-2 T-RSV-014"],
    priority: "中",
    kind: "結合",
    precondition: SEED,
    input:
      "備考を 100 文字、101 文字にして、それぞれ申請する(全角・半角は 1 文字と数える)",
    expected: "100 文字は 200 と MI101。101 文字は 400 と ME108",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-015",
    title: "無効な教室は ME109",
    refs: ["R4-5", "ME109", "テスト設計書 4-2 T-RSV-015"],
    priority: "高",
    kind: "結合",
    precondition: SEED + "。展示室を無効にしてある",
    input: "無効にした展示室を、11/16 の 1限前半で申請する",
    expected: "400 と ME109。何も保存しない",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-016",
    title:
      "同じ枠に、ほかの人の承認待ちがあっても、申請できる(警告は画面で出す)",
    refs: ["R4-5", "MW101", "テスト設計書 4-2 T-RSV-016"],
    priority: "中",
    kind: "結合",
    precondition:
      SEED +
      "。学生「学生 一郎」が、展示室の 11/16 の 1限前半を申請済み(承認待ち)",
    input: "別の学生「学生 二郎」が、同じ枠(11/16 の 1限前半)を申請する",
    expected: "200。予約は 2 件になる(警告 MW101 は、画面側で出す)",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-017",
    title: "同じ枠に、承認済みの予約があっても、申請できる(警告は画面で出す)",
    refs: ["R4-5", "MW102", "テスト設計書 4-2 T-RSV-017"],
    priority: "中",
    kind: "結合",
    precondition:
      SEED + "。別の学生が、展示室の 11/16 の 1限前半を、承認済みで持っている",
    input: "学生「学生 一郎」が、同じ枠(11/16 の 1限前半)を申請する",
    expected: "200。予約は 2 件になる(警告 MW102 は、画面側で出す)",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-019",
    title:
      "用途が「その他」で備考が空(空白・全角空白だけを含む)なら ME111。何も保存しない",
    refs: ["R4-5", "ME111", "14-21", "テスト設計書 4-2 T-RSV-019"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input:
      "用途「その他」で、備考を空、空白(半角・全角)だけにして、それぞれ申請する",
    expected: "どちらも ME111(項目は備考)。予約は 0 件のまま",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-020",
    title:
      "用途が「その他」でも、備考があれば申請できる(MI101)。備考が保存される",
    refs: ["R4-5", "MI101", "14-21", "テスト設計書 4-2 T-RSV-020"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input: "用途「その他」、備考「ゼミの準備」で申請する",
    expected: "200 と MI101。備考「ゼミの準備」が保存される",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-021",
    title: "用途が「自習」「就活」なら、備考がなくても申請できる",
    refs: ["R4-5", "MI101", "14-21", "テスト設計書 4-2 T-RSV-021"],
    priority: "中",
    kind: "結合",
    precondition: SEED,
    input: "用途「自習」、用途「就活」で、備考を空にして、それぞれ申請する",
    expected: "どちらも 200 と MI101",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-022",
    title: "申請の入り口: 本文の形が違えば、何も保存せず 400",
    refs: ["14-19 #3", "テスト設計書 4-1(本文が不正)"],
    priority: "高",
    kind: "結合",
    precondition: SEED,
    input: "日付が数字(形が違う本文)で申請する",
    expected: "400。予約は 0 件のまま",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-023",
    title: "取り下げの入り口: 未ログインは 401(ME005)",
    refs: ["03 章(権限がないとき)", "ME005", "テスト設計書 4-1"],
    priority: "高",
    kind: "結合",
    precondition: SEED + "。ログインしていない",
    input: "取り下げの入り口に、ID を付けて送る",
    expected: "401 と ME005",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-RSV-024",
    title:
      "自分の予約は、最後の枠の終了時刻で「終わった予約」に移り、1 回だけ出る",
    refs: ["S07", "06-1", "R3-1"],
    priority: "中",
    kind: "結合",
    precondition: "学生の承認済みの予約が 2 件: 11/16 の 1限前半と 2限前半",
    input:
      "「いま」を 11/16 09:59 と 10:00(1限前半の終了)にして、自分の予約を読む",
    expected:
      "09:59 は 1限前半・2限前半の順。10:00 は 2限前半(これから)、1限前半(終わった)の順。どちらも 2 件だけ",
    specStatus: "条件付き",
    review: null,
  },
  {
    id: "T-AUTH-001",
    title:
      "ログインが要る入り口 27 か所で、未ログインは 401(ME005)。何も実行しない",
    refs: ["03 章", "ME005", "テスト設計書 4-1 T-AUTH-001・040"],
    priority: "高",
    kind: "結合",
    precondition:
      "入り口 27 か所(予約・先生の操作・管理者の操作・削除・書き出し・機器・モニターなど)。セッションなし",
    input:
      "各入り口に、同じサイトからの要求(本文は空の JSON)を、ログインなしで送る",
    expected:
      "どれも 401 と ME005(ログインの有効期限)。サーバーの処理は呼ばれない",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-AUTH-002",
    title: "別のサイトからの要求は、管理者でも 403(ME004)",
    refs: ["03 章", "ME004", "Sec-Fetch-Site", "テスト設計書 4-1"],
    priority: "高",
    kind: "結合",
    precondition: "入り口 27 か所。時間割管理者でログイン",
    input:
      "Sec-Fetch-Site を cross-site、same-site、none にして、各入り口に送る",
    expected: "どれも 403 と ME004。サーバーの処理は呼ばれない",
    specStatus: "確定",
    review: null,
  },
  {
    id: "T-AUTH-003",
    title: "役割が足りなければ 403(ME004)。足りれば通る(401・403 にならない)",
    refs: ["03 章(役割と権限)", "ME004", "テスト設計書 4-1"],
    priority: "高",
    kind: "結合",
    precondition: "入り口 27 か所。学生・先生・時間割管理者でそれぞれログイン",
    input: "各入り口に、役割ごとに、同じサイトから送る",
    expected:
      "必要な役割より低ければ 403 と ME004。必要な役割以上なら、401 にも 403 にもならず、処理に進む(学生以上・先生以上・時間割管理者のそれぞれの入り口)",
    specStatus: "確定",
    review: null,
  },
]);
