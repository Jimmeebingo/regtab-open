/** 把 Web 资源暂存到 desktop/src-tauri/dist-web，供 Tauri 内嵌。
 *  只复制运行期需要的文件，绝不把 target/ 或 .git/ 卷进来。 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const stage = path.join(here, "src-tauri", "dist-web");

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

const copy = (from, to = from) => {
  const src = path.join(repo, from);
  const dst = path.join(stage, to);
  if (!fs.existsSync(src)) {
    throw new Error(`缺少必要资源: ${from}`);
  }
  fs.cpSync(src, dst, { recursive: true });
  console.log(`+ ${from}`);
};

["index.html", "styles.css", "src", "widget", "vendor"].forEach((item) => copy(item));

console.log(`\n暂存完成: ${stage}`);