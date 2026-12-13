// Teste de fumaça: abre cada página num Chromium real, sem login, e confere que
// (1) não há erro de JavaScript, (2) a tela de login aparece onde deve, (3) a página tem conteúdo.
// Uso: BASE_URL=http://localhost:8080 node smoke.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE_URL || "http://localhost:8080";
const PAGES = [
  { path: "/painel.html", login: true },
  { path: "/pessoal.html", login: true },
  { path: "/gasto.html", login: true },
  { path: "/index.html", login: false },
];
const browser = await chromium.launch();
let failed = 0;
for (const p of PAGES) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "pt-BR" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // sem rede externa: o teste não pode depender do Supabase nem de fontes
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (r) => r.abort());
  await page.goto(BASE + p.path, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  const hasLogin = await page.locator("#rfn-login").count() > 0;
  const textLen = (await page.locator("body").innerText()).trim().length;
  const problems = [];
  if (errors.length) problems.push("erros JS: " + errors.join(" | "));
  if (p.login && !hasLogin) problems.push("tela de login não apareceu");
  if (textLen < 20) problems.push("página vazia");
  await page.screenshot({ path: `shot${p.path.replace(/[/.]/g, "_")}.png`, fullPage: true });
  if (problems.length) { failed++; console.error(`✗ ${p.path}: ${problems.join("; ")}`); }
  else console.log(`✓ ${p.path}${p.login ? " (login exibido)" : ""}`);
  await ctx.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
