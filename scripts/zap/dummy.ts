// ZAP の検査用の、ダミーの値。使い捨ての DB と、CI の中のアプリだけで使う。本物の合言葉や鍵ではない。

/**
 * 検査用のモニターの合言葉 (32 文字)。モニターの入り口 (/api/monitor/<合言葉>、/monitor/<合言葉>) は、
 * ログインなしでデータを返す唯一の入り口。合言葉が合ったときの返答の側にも、攻撃が届くように、
 * 準備 (prepare.ts) が、この合言葉のモニターを DB に 1 つ登録する。
 */
export const ZAP_MONITOR_PASSPHRASE = "zapdummy".repeat(4);

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * 検査用のデータの ID。準備 (fixtures.ts) がこの ID で DB に入れて、入り口の定義 (openapi.ts) の例が、
 * 同じ ID を送る。実在する ID を送らないと、入り口は「ありません」で断り、保存などの処理まで
 * 攻撃が届かない。
 */
export const ZAP_ID = {
  room: id(901),
  homeRoom: id(902),
  spareRoom: id(903),
  classA: id(910),
  teacher: id(920),
  subject: id(930),
  linkedSubject: id(931),
  receiver: id(941),
  device: id(942),
  oldDevice: id(943),
  monitorToggle: id(951),
  monitorRotate: id(952),
  closure: id(960),
  block: id(961),
  withdraw: id(971),
  approve: id(972),
  reject: id(973),
  cancel: id(974),
} as const;
