import Link from "next/link";
import { BrandMark } from "./brand-mark";

/**
 * アイコンと「ミエルーム」。href があるときは、その行き先(ホーム)へのリンクにする(2026-12-11)。
 * ログイン画面のように、行き先がないときは、ただの表示。
 */
export function Brand({
  light = false,
  href,
}: {
  light?: boolean;
  href?: string;
}) {
  const body = (
    <>
      <BrandMark />
      <div>
        <div
          className={`text-[17px] font-bold tracking-wide ${light ? "text-white" : "text-navy"}`}
        >
          ミエルーム
        </div>
        <div
          className={`text-[11px] tracking-wider ${light ? "text-[#cfd7ff]" : "text-muted"}`}
        >
          教室・先生ナビ
        </div>
      </div>
    </>
  );
  if (href === undefined) {
    return <div className="flex items-center gap-3">{body}</div>;
  }
  return (
    <Link
      href={href}
      aria-label="ミエルーム ホームへ"
      className="flex items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      {body}
    </Link>
  );
}
