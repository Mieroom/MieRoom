// ZAP の検査用の、ダミーの値。使い捨ての DB と、CI の中のアプリだけで使う。本物の合言葉や鍵ではない。

/**
 * 検査用のモニターの合言葉 (32 文字)。モニターの入り口 (/api/monitor/<合言葉>、/monitor/<合言葉>) は、
 * ログインなしでデータを返す唯一の入り口。合言葉が合ったときの返答の側にも、攻撃が届くように、
 * 準備 (prepare.ts) が、この合言葉のモニターを DB に 1 つ登録する。
 */
export const ZAP_MONITOR_PASSPHRASE = "zapdummy".repeat(4);
