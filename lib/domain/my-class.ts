// 自分のクラス (外部設計書 R6-1) の cookie。選んだクラスの ID と、選んだ年度。
// このブラウザの保存 (localStorage) と同じ内容を、cookie にも書く。サーバーが最初の読み込みで読めるので、
// 「先頭のクラスが一瞬出てから、自分のクラスに替わる」ことがない (2026-12-10)。
// 中身はクラスの ID だけ (個人情報も秘密もない)。サーバーでは、URL の ?class= と同じ検証をしてから使う。
// I/O はしない。

export const MY_CLASS_COOKIE = "mieroom.myClass";
/** 1 年。年度が替われば、年度の確認で使われなくなる。 */
export const MY_CLASS_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

const PATTERN =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(\d{4})$/i;

export function myClassCookieValue(
  classId: string,
  fiscalYear: number,
): string {
  return `${classId}.${fiscalYear}`;
}

/** cookie の値。形が違うもの(手で書き換えたもの、長すぎるもの)は、選んでいないのと同じ。 */
export function parseMyClassCookie(
  raw: string | null | undefined,
): { classId: string; fiscalYear: number } | null {
  if (typeof raw !== "string" || raw.length > 64) return null;
  const match = PATTERN.exec(raw);
  if (!match) return null;
  return { classId: match[1].toLowerCase(), fiscalYear: Number(match[2]) };
}

/**
 * cookie のクラスのうち、使えるものの ID。今日の年度で選んだもので、いま表示できるクラスにあるときだけ。
 * 年度が替わっていたら null (画面が、ブラウザの保存を消して、お知らせを出す)。
 */
export function pickMyClass(
  raw: string | null | undefined,
  classes: readonly { id: string }[],
  todayFiscalYear: number,
): string | null {
  const parsed = parseMyClassCookie(raw);
  if (!parsed || parsed.fiscalYear !== todayFiscalYear) return null;
  return (
    classes.find((item) => item.id.toLowerCase() === parsed.classId)?.id ?? null
  );
}
