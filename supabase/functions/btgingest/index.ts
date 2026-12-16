import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { authorize, AuthError, corsHeaders } from "../_shared/auth.ts";
// v4 · Fase 0 (12/12/2026): autorização por token de dispositivo/sessão (chave fixa só em transição);
// chave Gemini só via secret. Regras de ingestão BTG idênticas à v3.

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";
const MODELS = ["gemini-flash-lite-latest", "gemini-3.6-flash", "gemini-flash-latest"];
const CATS = ["Mercado","Alimentação","Transporte","Combustível","Farmácia","Lazer","Contas de casa","Compras","Assinatura","Cartão de crédito","Saúde","Educação","Vestuário","Outros"];
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ROWS: Record<string,string> = { casa:"rfn7-cofre-a7Fk29Lm4Qx8", pessoal:"rfn7-pessoal-Zx91Kd4mQ8v7" };
let CORS: Record<string,string> = {};
function j(o:unknown,s=200){ return new Response(JSON.stringify(o),{status:s,headers:{...CORS,"Content-Type":"application/json"}}); }
function newId(){ return Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
function today(){ return new Date(Date.now()-3*3600*1000).toISOString().slice(0,10); }
function isDate(s:any){ return typeof s==="string" && /^\d{4}-\d{2}-\d{2}$/.test(s); }
function parseAmt(a:any){ if(typeof a==="string") a=parseFloat(a.replace(/[^0-9,.-]/g,"").replace(/\./g,"").replace(",",".")); return Number(a); }
async function getRow(id:string){ const r=await fetch(`${SB_URL}/rest/v1/ledger?id=eq.${id}&select=data`,{headers:{apikey:SB_SVC,Authorization:`Bearer ${SB_SVC}`}}); const a=await r.json(); return Array.isArray(a)&&a[0]?a[0].data:null; }
async function putRow(id:string,data:any){ data.updatedAt=Math.max(Number(data.updatedAt)||0,Date.now())+1; const r=await fetch(`${SB_URL}/rest/v1/ledger?on_conflict=id`,{method:"POST",headers:{apikey:SB_SVC,Authorization:`Bearer ${SB_SVC}`,"Content-Type":"application/json",Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify([{id,data,updated_at:data.updatedAt}])}); return r.status; }

// limpa o nome escrito no Pix/débito -> vira uma descrição bonita
function cleanDesc(s:string){
  let n=String(s||"").replace(/\b(ltda|ltda\.|s\/?a|s\.a\.?|me|epp|eireli|mei|instituicao de pagamento|instituicao|pagamento|para veiculos|online|comercio de|comercio|agencia de|distribuidora de|distribuidora|servicos|servico)\b/gi," ");
  n=n.replace(/[*_]+/g," ").replace(/\s+/g," ").trim();
  // tira conectores pendurados no fim (…Da, …De, …Dos, …E)
  n=n.replace(/\s+(da|de|do|das|dos|e|di)$/i,"").trim();
  n=n.split(" ").slice(0,4).join(" ").replace(/\s+(da|de|do|das|dos|e|di)$/i,"").trim();
  if(!n) return "BTG";
  return n.split(" ").map(w=> w.length>2 ? w.charAt(0).toUpperCase()+w.slice(1).toLowerCase() : w.toLowerCase()).join(" ");
}
function normCat(c:string){ if(!c) return "Outros"; const f=CATS.find(x=>x.toLowerCase()===String(c).toLowerCase()); return f||"Outros"; }
async function gemini(prompt:string){
  if(!GEMINI_API_KEY) return "";
  const body=JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{temperature:0.1,maxOutputTokens:80,responseMimeType:"application/json"}});
  for(const m of MODELS){ try{ const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+m+":generateContent",{method:"POST",headers:{"content-type":"application/json","x-goog-api-key":GEMINI_API_KEY},body}); if(r.ok){ const d=await r.json(); const c=d.candidates||[]; let t=""; if(c[0]&&c[0].content&&Array.isArray(c[0].content.parts)) t=c[0].content.parts.map((p:any)=>p.text||"").join(""); return t; } }catch(_){} }
  return "";
}
function extractJson(t:string){ const s=t.indexOf("{"),e=t.lastIndexOf("}"); if(s>=0&&e>=0){ try{ return JSON.parse(t.slice(s,e+1)); }catch(_){} } return null; }
// usa IA pra direcionar o gasto pela descrição escrita no Pix/débito
async function aiCat(desc:string){
  const p=`Você classifica um gasto pessoal. O texto é o nome do estabelecimento ou pessoa que recebeu um Pix/débito: "${desc}". Categorias possíveis: ${CATS.join(", ")}. Regras: se for claramente uma loja/serviço, escolha a categoria certa (ex.: iFood/restaurante/lanchonete=Alimentação; posto/combustível=Combustível; farmácia/drogaria=Farmácia; mercado/supermercado=Mercado; Uber/99=Transporte; Netflix/Spotify/operadora de celular (Claro/Vivo/Tim/Oi)=Assinatura; academia=Saúde; escola/faculdade=Educação; loja de roupa=Vestuário). Se for nome de PESSOA FÍSICA (transferência comum), responda "Outros". Responda só JSON {"cat":"..."}.`;
  const out=extractJson(await gemini(p))||{};
  return normCat(out.cat);
}

Deno.serve(async (req)=>{
  CORS = corsHeaders(req);
  if(req.method==="OPTIONS") return new Response("ok",{headers:CORS});
  try{
    const inp=await req.json().catch(()=>({}));
    const cofre=(inp.cofre==="casa")?"casa":"pessoal";
    const action=inp.action||"ingest";
    try{ await authorize(req,"btgingest",cofre,action==="check"?"read":"write"); }
    catch(e){ if(e instanceof AuthError) return j({error:e.message},e.status); throw e; }

    const rowId=ROWS[cofre];
    const data=await getRow(rowId);
    if(!data) return j({error:"cofre nao encontrado"},404);
    if(!Array.isArray(data.entries)) data.entries=[];
    if(action==="check"){
      const ext=String(inp.ext||"");
      return j({ ok:true, dup: !!ext && (data.entries.some((e:any)=>e.ext===ext) || (Array.isArray(data.transfers) && data.transfers.some((t:any)=>t.ext===ext))) });
    }
    const items = Array.isArray(inp.items) ? inp.items : [inp];
    const results:any[]=[]; let added=0;
    for(const it of items){
      const amount=parseAmt(it.amount);
      if(!amount||amount<=0||isNaN(amount)){ results.push({ext:it.ext||null,ok:false,error:"valor invalido"}); continue; }
      const ext=String(it.ext||"").slice(0,100);
      if(!Array.isArray(data.transfers)) data.transfers=[];
      if(ext && (data.entries.some((e:any)=>e.ext===ext) || data.transfers.some((t:any)=>t.ext===ext))){ results.push({ext,ok:true,dup:true}); continue; }
      const type=(it.type==="in")?"in":"out";
      // 16/12/2026: Pix entre as contas do próprio dono vai para data.transfers (aparece no painel, não soma em ganho nem gasto)
      if(it.kind==="transf"){
        const t:any={ id:newId(), date:isDate(it.date)?it.date:today(), desc:cleanDesc(it.desc||"Transferência"), type, amount, src:"btg" };
        if(ext) t.ext=ext;
        data.transfers.push(t); added++;
        results.push({ext:ext||null,ok:true,dup:false,id:t.id,kind:"transf",desc:t.desc,amount:t.amount,type:t.type});
        continue;
      }
      const desc=cleanDesc(it.desc||it.cat||"BTG");
      let cat=(it.cat||"").toString().slice(0,40);
      // DIRECIONA pelo que está escrito: IA decide a categoria das saídas sem categoria clara
      if(type==="out" && (!cat || cat==="Outros")){ try{ cat = await aiCat(desc); }catch(_){ cat = cat||"Outros"; } }
      if(!cat) cat="Outros";
      const entry:any={ id:newId(), date:isDate(it.date)?it.date:today(), desc, cat, parc:Math.max(1,Math.min(60,parseInt(it.parc)||1)), type, amount, fixed:!!it.fixed, src:"btg" };
      if(ext) entry.ext=ext;
      if(["pix","boleto","conta","tef","ted"].includes(it.meio)) entry.meio=it.meio;
      // 16/12/2026: lançamento manual (sem ext) de mesmo valor e tipo até 2 dias antes/depois = possível duplicata; vai para "Pix a revisar"
      const dia=(d:string)=>Date.parse(d+"T12:00:00Z")/86400000;
      if(data.entries.some((e:any)=>!e.ext && (e.type==="in"?"in":"out")===type && Number(e.amount)===amount && isDate(e.date) && Math.abs(dia(e.date)-dia(entry.date))<=2)) entry.dupSusp=true;
      data.entries.push(entry); added++;
      results.push({ext:ext||null,ok:true,dup:false,id:entry.id,cat:entry.cat,desc:entry.desc,amount:entry.amount,type:entry.type,dupSusp:!!entry.dupSusp});
    }
    if(added>0){ const st=await putRow(rowId,data); if(st>=300) return j({error:"falha ao salvar",st},500); }
    return j({ ok:true, cofre, added, total:data.entries.length, results });
  }catch(e){ return j({error:String(e)},500); }
});
