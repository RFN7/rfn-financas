import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { authorize, AuthError, corsHeaders } from "../_shared/auth.ts";
// v8 · Fase 0 (12/12/2026): autorização por sessão/token (chave fixa só em transição);
// chave Gemini só via secret GEMINI_API_KEY. Lógica de leitura de fatura idêntica à v7.

const LEGACY_KEYS = ["rfn7-cofre-a7Fk29Lm4Qx8"]; // aceita só com RFN_LEGACY_KEYS=on
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";
// leitura de fatura (imagem/PDF): 3.6-flash primeiro (mais preciso). Texto (plano): lite primeiro (mais rapido).
const MODELS_JSON = ["gemini-3.6-flash", "gemini-flash-lite-latest", "gemini-flash-latest"];
const MODELS_TEXT = ["gemini-flash-lite-latest", "gemini-3.6-flash", "gemini-flash-latest"];
const MAX_IMAGES = 12;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const J = (obj: any, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, "Content-Type": "application/json" } });
  try {
    try { await authorize(req, "analyze", null, "read", LEGACY_KEYS); }
    catch (e) { if (e instanceof AuthError) return J({ itens: [], error: e.message }, e.status); throw e; }
    if (!GEMINI_API_KEY) return J({ itens: [], error: "GEMINI_API_KEY nao configurada" }, 500);

    const body = await req.json();
    const prompt = body.prompt || "";
    const isText = body.mode === "text";
    const images = (Array.isArray(body.images) ? body.images : []).slice(0, MAX_IMAGES);
    const parts: any[] = [{ text: prompt || "Extraia os lancamentos desta fatura no formato JSON pedido." }];
    for (const img of images) {
      if (!img || !img.data) continue;
      parts.push({ inline_data: { mime_type: img.media_type || "image/jpeg", data: String(img.data).split(",").pop() } });
    }
    const genCfg: any = { temperature: 0.3, maxOutputTokens: 8192 };
    if (!isText) genCfg.responseMimeType = "application/json";
    const reqBody = JSON.stringify({ contents: [{ parts }], generationConfig: genCfg });
    const MODELS = isText ? MODELS_TEXT : MODELS_JSON;

    let lastErr = "sem resposta";
    for (const model of MODELS) {
      for (let attempt = 0; attempt < 3; attempt++) {
        let resp: Response;
        try {
          resp = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
            method: "POST",
            headers: { "content-type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
            body: reqBody,
          });
        } catch (e) { lastErr = "fetch falhou (" + model + "): " + String(e); await sleep(700 * (attempt + 1)); continue; }
        if (resp.ok) {
          const data = await resp.json();
          const cands = data.candidates || [];
          let text = "";
          if (cands[0] && cands[0].content && Array.isArray(cands[0].content.parts)) {
            text = cands[0].content.parts.map((p: any) => p.text || "").join("");
          }
          if (isText) return J({ text: text.trim() });
          const s = text.indexOf("{"), e = text.lastIndexOf("}");
          let out: any = { itens: [] };
          if (s >= 0 && e >= 0) { try { out = JSON.parse(text.slice(s, e + 1)); } catch (_) {} }
          if (!out.itens && Array.isArray(out.items)) out.itens = out.items;
          if (!out.itens) out = { itens: [] };
          return J(out);
        }
        const t = await resp.text();
        lastErr = "gemini " + resp.status + " (" + model + "): " + t.slice(0, 200);
        if (resp.status === 503 || resp.status === 429 || resp.status === 500) { await sleep(800 * (attempt + 1)); continue; }
        break;
      }
    }
    return J(isText ? { text: "", error: lastErr } : { itens: [], error: lastErr }, 502);
  } catch (err) {
    return J({ itens: [], text: "", error: String(err) }, 500);
  }
});
