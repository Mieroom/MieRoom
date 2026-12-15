import { redirect } from "next/navigation";
import { TeachersView } from "@/components/screens/teachers-view";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { AUTO_REFRESH_MS } from "@/lib/domain/auto-refresh";
import { canPlayMiniGame, opensMiniGame } from "@/lib/domain/mini-game";
import { fiscalYearOfDate, schoolToday } from "@/lib/domain/school-date";
import { stripControl } from "@/lib/domain/text";
import { loadTeacherDirectory } from "@/lib/server/queries/common";
import { requireUser } from "@/lib/server/session";
import { one } from "@/lib/url";

// S05 先生一覧
export default async function TeachersPage({
  searchParams,
}: PageProps<"/teachers">) {
  const user = await requireUser();
  const params = await searchParams;
  // 学生と時間割管理者だけの隠し要素 (気づいた人だけ): 合言葉を入れると、ゲームへ移る。
  if (opensMiniGame(user.role, one(params.q))) {
    redirect("/play");
  }
  // 検索のことばに NUL が入っていると、DB が受け付けず 500 になる。先に取る (lib/domain/text.ts)。
  const query = stripControl(one(params.q) ?? "")
    .trim()
    .slice(0, 20);
  const teachers = await loadTeacherDirectory(
    fiscalYearOfDate(schoolToday(new Date())),
    query,
  );
  return (
    <>
      <AutoRefresh intervalMs={AUTO_REFRESH_MS.teachers} />
      <TeachersView
        teachers={teachers}
        query={query}
        miniGame={canPlayMiniGame(user.role)}
      />
    </>
  );
}
