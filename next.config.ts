import type { NextConfig } from "next";

// Headers that do not change per request. The Content-Security-Policy is set
// in proxy.ts because it carries a nonce that is new for every request.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // This site is not for search engines. Hiding the address is not access control
  // (that is the allow list / tenant check), but it keeps the login page out of results.
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  { key: "X-Frame-Options", value: "DENY" },
  // The monitor URL contains its passphrase, so never send it to other sites.
  { key: "Referrer-Policy", value: "no-referrer" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
];

// 画面を通すテスト (段階 D) 用のビルド: `E2E_BUILD=1` のときだけ、別のフォルダに作り、Neon 専用の
// DB の部品を、普通の PostgreSQL 用 (安全装置つき) に入れ替える。本番のビルドは、これで変わらない。
const forE2e = process.env.E2E_BUILD === "1";

const nextConfig: NextConfig = {
  ...(forE2e ? { distDir: ".next-e2e" } : {}),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
    ...(forE2e
      ? {
          resolveAlias: {
            "@prisma/adapter-neon": "./e2e/shims/adapter-neon.ts",
          },
        }
      : {}),
  },
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
