// 画面を通すテスト (段階 D) 用のビルドを作る: `npm run e2e:build`
//
// E2E_BUILD=1 で `next build` を動かす。出力は .next-e2e (本番用の .next とは別)。
// next build は、出力先が違うと tsconfig.json を書き換える (型の場所を足す) ので、終わったら、元に戻す。
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const before = readFileSync("tsconfig.json");
let status = 1;
try {
  const result = spawnSync("npx next build", {
    stdio: "inherit",
    shell: true,
    env: { ...process.env, E2E_BUILD: "1" },
  });
  status = result.status ?? 1;
} finally {
  writeFileSync("tsconfig.json", before);
}
process.exit(status);
