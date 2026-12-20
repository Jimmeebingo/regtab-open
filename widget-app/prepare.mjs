/** 为速贴板单独暂存运行期资源。 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const stage = path.join(here, "src-tauri", "dist-web");

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

for (const item of ["widget", "src", "vendor", "styles.css"]) {
  const from = path.join(repo, item);
  if (!fs.existsSync(from)) {
    throw new Error(`缺少必要资源: ${item}`);
  }
  fs.cpSync(from, path.join(stage, item), { recursive: true });
  console.log(`+ ${item}`);
}
console.log(`\n暂存完成: ${stage}`);