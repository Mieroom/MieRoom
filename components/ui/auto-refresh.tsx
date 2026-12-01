"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { shouldAutoRefresh } from "@/lib/domain/auto-refresh";

/**
 * 画面を、一定の間隔で、読み込み直す(何も表示しない)。無料枠に収めるため、見えている間だけ、
 * 操作がない状態が続いたら止め、日本時間の授業の時間帯だけ動かす(lib/domain/auto-refresh.ts)。
 * 操作すると、止まっていた更新は、すぐ再開する。権限や期限切れは、読み込み直しのたびに、サーバーが確かめる。
 */
export function AutoRefresh({ intervalMs }: { intervalMs: number }) {
  const router = useRouter();
  const lastActivity = useRef(0);
  const lastRefresh = useRef(0);

  useEffect(() => {
    lastActivity.current = lastRefresh.current = Date.now();

    const refresh = () => {
      const now = new Date();
      const allowed = shouldAutoRefresh({
        now,
        visible: document.visibilityState === "visible",
        idleMs: now.getTime() - lastActivity.current,
      });
      if (!allowed) return;
      lastRefresh.current = now.getTime();
      router.refresh();
    };

    // 操作の印。止まっていた(放置していた)あとの最初の操作で、間隔がたっていれば、すぐ更新する。
    const onActivity = () => {
      lastActivity.current = Date.now();
      if (Date.now() - lastRefresh.current >= intervalMs) refresh();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastRefresh.current >= intervalMs) refresh();
    };

    const timer = window.setInterval(refresh, intervalMs);
    const events = [
      "pointerdown",
      "keydown",
      "touchstart",
      "scroll",
      "mousemove",
    ] as const;
    for (const name of events) {
      window.addEventListener(name, onActivity, { passive: true });
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      for (const name of events) window.removeEventListener(name, onActivity);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [intervalMs, router]);

  return null;
}
