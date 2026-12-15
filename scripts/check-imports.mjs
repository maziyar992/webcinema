#!/usr/bin/env node
// بررسی صحت گراف import ها: هر مسیر import باید وجود داشته باشد و
// هر نماد import شده باید واقعاً export شده باشد.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicJs = path.join(root, "..", "public", "js");

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith(".js")) out.push(full);
  }
  return out;
}

let errors = 0;
const files = walk(publicJs).concat(walk(path.join(root, "..", "src")));

for (const file of files) {
  const code = readFileSync(file, "utf8");
  const importRe = /import\s+(?:([\w$]+)\s*,\s*)?(?:\{([^}]*)\}|\*\s+as\s+([\w$]+)|([\w$]+))?\s*from\s*["']([^"']+)["']/g;
  let m;
  while ((m = importRe.exec(code)) !== null) {
    const spec = m[5];
    if (!spec.startsWith(".")) continue; // پکیج خارجی
    const target = path.resolve(path.dirname(file), spec);
    const targetFile = existsSync(target) ? target : target + ".js";
    if (!existsSync(targetFile) && !existsSync(target + "/index.js")) {
      console.error(`✘ ${path.relative(root, file)}: مسیر import وجود ندارد → ${spec}`);
      errors++;
      continue;
    }
    const resolved = existsSync(targetFile) ? targetFile : target + "/index.js";
    const names = (m[2] || "").split(",").map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
    const defaultImport = m[4];
    const namespaceImport = m[3];
    if (!names.length && !defaultImport && !namespaceImport) continue;
    const targetCode = readFileSync(resolved, "utf8");
    for (const name of names) {
      const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|var|class)\\s+${esc}(?![\\w$])|export\\s*\\{[^}]*\\b${esc}\\b`);
      if (!re.test(targetCode)) {
        console.error(`✘ ${path.relative(root, file)}: «${name}» در ${spec} export نشده است`);
        errors++;
      }
    }
    if (defaultImport && !/export\s+default/.test(targetCode)) {
      console.error(`✘ ${path.relative(root, file)}: export default در ${spec} وجود ندارد`);
      errors++;
    }
  }
}

// بررسی اینکه همه id های استفاده‌شده با $() در HTML موجودند
const html = readFileSync(path.join(root, "..", "public", "index.html"), "utf8");
const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((x) => x[1]));
for (const file of files.filter((f) => f.startsWith(publicJs))) {
  const code = readFileSync(file, "utf8");
  for (const m of code.matchAll(/\$\("([^"]+)"\)/g)) {
    if (!ids.has(m[1])) {
      console.error(`✘ ${path.relative(root, file)}: id «${m[1]}» در index.html وجود ندارد`);
      errors++;
    }
  }
}

if (errors === 0) console.log("✔ گراف import ها و id های DOM همه معتبرند.");
else { console.log(`\n${errors} خطا`); process.exit(1); }
