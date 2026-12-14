// 人が入れた文字を、DB に渡す前に整える共通の部品。No I/O here.
//
// なぜ必要か: PostgreSQL は、NUL 文字 (U+0000) を含む文字列を受け付けない (エラー 22021)。
// 取り除かずに渡すと、その 1 回のリクエストが 500 になる (ZAP の記録で見つかった、2026-12 の NG)。
// 文字を受け取る入口は、DB に渡す前に、必ずこれを通す。

// 取るのは、NUL を含む制御文字 (U+0000〜U+001F と U+007F) のうち、改行・タブ・復帰 (\t \n \r) 以外。
// 改行などは、備考のような複数行の欄で、すでに使われているので残す (入れ方は、いままでと同じ)。
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

// ID や記号のように、1 文字でも違えば別のものになる値は、取らずに断る (取ると、別の ID に化ける)。
// こちらは、改行・タブ・復帰も含めて、制御文字が 1 つでもあれば true。
const ANY_CONTROL = /[\u0000-\u001f\u007f]/;

/** 制御文字 (NUL・改行・タブなど) が 1 つでも入っているか。ID の形を確かめるときに使う。 */
export const hasControl = (text: string): boolean => ANY_CONTROL.test(text);

/** NUL などの制御文字 (改行・タブ・復帰は除く) を取り除く。空白は触らない (trim は、呼ぶ側で)。 */
export const stripControl = (text: string): string => text.replace(CONTROL, "");
