import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "@/next.config";
import { proxy } from "@/proxy";

// セキュリティのヘッダーを守るテスト (テスト方針 10 章。段階 E の計画 3)。
// 固定のヘッダーは next.config.ts、リクエストごとに変わる CSP は proxy.ts が付ける。
// 誰かが緩めたり消したりしたら、ここで失敗する。公開サイトで実際に返るヘッダーは、
// ここでは分からない(公開サイトの読むだけの確認で見る)。

async function fixedHeaders(): Promise<Map<string, string>> {
  const rules = await nextConfig.headers!();
  expect(rules).toHaveLength(1);
  expect(rules[0].source).toBe("/:path*"); // 全部のパスに付く
  return new Map(rules[0].headers.map((h) => [h.key, h.value]));
}

function cspOf(path = "/") {
  const response = proxy(
    new NextRequest(`http://localhost:3000${path}`, {
      headers: { cookie: "better-auth.session_token=x" },
    }),
  );
  const csp = response.headers.get("content-security-policy");
  expect(csp).not.toBeNull();
  const directives = new Map(
    csp!.split("; ").map((d) => {
      const [name, ...values] = d.split(" ");
      return [name, values.join(" ")] as const;
    }),
  );
  return { csp: csp!, directives };
}

describe("next.config.ts: 固定のヘッダー", () => {
  it("全部のパスに、決めた 7 つのヘッダーを、決めた値で付ける", async () => {
    const headers = await fixedHeaders();
    expect(Object.fromEntries(headers)).toEqual({
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy":
        "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    });
  });

  it("HSTS は 1 年以上で、サブドメインも含む", async () => {
    const value = (await fixedHeaders()).get("Strict-Transport-Security")!;
    const maxAge = Number(/max-age=(\d+)/.exec(value)?.[1]);
    expect(maxAge).toBeGreaterThanOrEqual(31536000);
    expect(value).toContain("includeSubDomains");
  });

  it("Permissions-Policy は、カメラ・マイク・位置情報・決済・USB を許さない", async () => {
    const value = (await fixedHeaders()).get("Permissions-Policy")!;
    for (const feature of [
      "camera",
      "microphone",
      "geolocation",
      "payment",
      "usb",
    ]) {
      expect(value, feature).toContain(`${feature}=()`);
    }
  });

  it("X-Powered-By(Next.js の名前)は出さない", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});

describe("proxy.ts: CSP", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("要求ごとに新しい nonce を付け、script-src と style-src の両方に同じものを入れる", () => {
    const nonceOf = (path: string) => {
      const { directives } = cspOf(path);
      const script = /'nonce-([^']+)'/.exec(directives.get("script-src")!)?.[1];
      const style = /'nonce-([^']+)'/.exec(directives.get("style-src")!)?.[1];
      expect(script).toBeTruthy();
      expect(style).toBe(script);
      return script!;
    };
    const nonces = new Set([nonceOf("/"), nonceOf("/"), nonceOf("/rooms")]);
    expect(nonces.size).toBe(3);
  });

  it("本番では 'unsafe-eval' と 'unsafe-inline' を、script にも style にも許さない", () => {
    const { directives } = cspOf();
    for (const name of ["script-src", "style-src"]) {
      expect(directives.get(name), name).not.toContain("'unsafe-eval'");
      expect(directives.get(name), name).not.toContain("'unsafe-inline'");
    }
    expect(directives.get("script-src")).toContain("'strict-dynamic'");
    expect(directives.get("script-src")).toContain("'self'");
  });

  it("開発のときだけ 'unsafe-eval' を足す(React の読みやすいエラーのため)", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(cspOf().directives.get("script-src")).toContain("'unsafe-eval'");
    vi.stubEnv("NODE_ENV", "production");
    expect(cspOf().directives.get("script-src")).not.toContain("'unsafe-eval'");
  });

  it("入れ物の指示は、厳しい値のまま", () => {
    const { directives } = cspOf();
    expect(Object.fromEntries(directives)).toMatchObject({
      "default-src": "'self'",
      "img-src": "'self' blob: data:",
      "font-src": "'self'",
      "connect-src": "'self'",
      "object-src": "'none'",
      "base-uri": "'self'",
      "form-action": "'self'",
      "frame-ancestors": "'none'",
    });
    expect(directives.has("upgrade-insecure-requests")).toBe(true);
  });

  it("画面にも、POST の入り口にも付く(ログイン済みの要求)", () => {
    for (const path of ["/", "/admin/import/check", "/reservations/apply"]) {
      expect(cspOf(path).csp, path).toContain("default-src 'self'");
    }
  });
});
