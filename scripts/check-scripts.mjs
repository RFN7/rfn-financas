// Confere a sintaxe de todo <script> inline das páginas, dos .js da raiz e de js/.
// Uso: node scripts/check-scripts.mjs
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "rfn-check-"));
let failed = 0, checked = 0;
const check = (label, code) => {
  const f = join(dir, `s${checked++}.js`);
  writeFileSync(f, code);
  try { execFileSync(process.execPath, ["--check", f], { stdio: "pipe" }); }
  catch (e) { failed++; console.error(`✗ ${label}\n${e.stderr}`); }
};
for (const f of readdirSync(".").filter((f) => f.endsWith(".html"))) {
  const html = readFileSync(f, "utf8");
  const re = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi;
  let m, i = 0;
  while ((m = re.exec(html))) {
    if (/type=["'](?!text\/javascript|module)/i.test(m[1])) continue; // ignora JSON-LD etc.
    check(`${f} <script #${++i}>`, m[2]);
  }
}
for (const f of readdirSync(".").filter((f) => f.endsWith(".js"))) check(f, readFileSync(f, "utf8"));
for (const f of readdirSync("js").filter((f) => f.endsWith(".js"))) check("js/" + f, readFileSync(join("js", f), "utf8"));
console.log(failed ? `\n${failed} script(s) com erro de sintaxe` : `✓ ${checked} scripts sem erro de sintaxe`);
process.exit(failed ? 1 : 0);
