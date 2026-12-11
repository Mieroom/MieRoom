import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// アイコンと「ミエルーム」は、ホームへのリンク (2026-12-11)。スマホの上の帯と、左のメニューの両方。
vi.mock("next/navigation", () => ({
  usePathname: () => "/rooms",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/app/login/actions", () => ({ signOutAction: vi.fn() }));

import { AppShell } from "@/components/shell/app-shell";
import { Brand } from "@/components/shell/brand";

const homeLinks = (html: string) =>
  [...html.matchAll(/<a[^>]*aria-label="ミエルーム ホームへ"[^>]*>/g)].map(
    (match) => match[0],
  );

describe("Brand: ホームへのリンク", () => {
  it("href を渡すと、リンクになる。渡さなければ、ただの表示(ログイン画面)", () => {
    const linked = renderToStaticMarkup(createElement(Brand, { href: "/" }));
    expect(linked).toMatch(/<a[^>]*href="\/"[^>]*>/);
    expect(linked).toContain("ミエルーム");
    const plain = renderToStaticMarkup(createElement(Brand));
    expect(plain).not.toContain("<a ");
    expect(plain).toContain("ミエルーム");
  });
});

describe("AppShell: アイコンと「ミエルーム」のリンク先", () => {
  const render = (role: "student" | "teacher" | "admin", sample?: string) =>
    renderToStaticMarkup(
      createElement(
        AppShell,
        { role, sampleScreenId: sample } as never,
        createElement("p", null, "本文"),
      ),
    );

  it.each(["student", "teacher", "admin"] as const)(
    "%s: スマホの上の帯と、左のメニューの 2 か所とも、ホーム(/)へのリンク",
    (role) => {
      const links = homeLinks(render(role));
      expect(links).toHaveLength(2);
      for (const link of links) expect(link).toContain('href="/"');
    },
  );

  it("見本の画面では、見本のホームに移る(メニューの「ホーム」と同じ)", () => {
    const links = homeLinks(render("teacher", "s03"));
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toContain('href="/_dev/s02?role=teacher"');
    }
  });
});
