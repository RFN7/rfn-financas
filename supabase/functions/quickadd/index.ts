import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { authorize, AuthError, corsHeaders } from "../_shared/auth.ts";
// v11 · Fase 0 (12/12/2026): autorização por sessão do usuário ou token de dispositivo
// (chave fixa antiga removida em 13/12/2026). Chave Gemini só via secret.
// Ações e regras de negócio idênticas à v10.

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";
const MODELS = ["gemini-flash-lite-latest", "gemini-3.6-flash", "gemini-flash-latest"];
const CATS = ["Mercado","Alimentação","Transporte","Farmácia","Lazer","Contas de casa","Compras","Assinaturas","Cartão de crédito","Saúde","Outros"];
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ROWS: Record<string,string> = { casa:"rfn7-cofre-a7Fk29Lm4Qx8", pessoal:"rfn7-pessoal-Zx91Kd4mQ8v7" };
const READ_ACTIONS = new Set(["summary","recent","boxes","bills","csv","receipt"]);
let CORS: Record<string,string> = {};
function j(o:unknown,s=200){ return new Response(JSON.stringify(o),{status:s,headers:{...CORS,"Content-Type":"application/json"}}); }
function newId(){ return Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
function today(){ return new Date(Date.now()-3*3600*1000).toISOString().slice(0,10); }
function ym(){ return today().slice(0,7); }
function isDate(s:any){ return typeof s==="string" && /^\d{4}-\d{2}-\d{2}$/.test(s); }
function parseAmt(a:any){ if(typeof a==="string") a=parseFloat(a.replace(/[^0-9,.-]/g,"").replace(/\./g,"").replace(",",".")); return Number(a); }

async function getRow(id:string){ const r=await fetch(`${SB_URL}/rest/v1/ledger?id=eq.${id}&select=data`,{headers:{apikey:SB_SVC,Authorization:`Bearer ${SB_SVC}`}}); const a=await r.json(); return Array.isArray(a)&&a[0]?a[0].data:null; }
async function putRow(id:string,data:any){ data.updatedAt=Math.max(Number(data.updatedAt)||0,Date.now())+1; const r=await fetch(`${SB_URL}/rest/v1/ledger?on_conflict=id`,{method:"POST",headers:{apikey:SB_SVC,Authorization:`Bearer ${SB_SVC}`,"Content-Type":"application/json",Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify([{id,data,updated_at:data.updatedAt}])}); return r.status; }

async function gemini(parts:any[], jsonMode=true){
  if(!GEMINI_API_KEY) throw new Error("GEMINI_API_KEY nao configurada");
  const cfg:any={temperature:0.2,maxOutputTokens:512}; if(jsonMode)cfg.responseMimeType="application/json";
  const body=JSON.stringify({contents:[{parts}],generationConfig:cfg});
  for(const m of MODELS){ for(let a=0;a<2;a++){ let r:Response; try{ r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+m+":generateContent",{method:"POST",headers:{"content-type":"application/json","x-goog-api-key":GEMINI_API_KEY},body}); }catch(_){ await new Promise(x=>setTimeout(x,600)); continue; } if(r.ok){ const d=await r.json(); const c=d.candidates||[]; let t=""; if(c[0]&&c[0].content&&Array.isArray(c[0].content.parts)) t=c[0].content.parts.map((p:any)=>p.text||"").join(""); return t; } if([500,503,429].includes(r.status)){ await new Promise(x=>setTimeout(x,700*(a+1))); continue; } break; } }
  return "";
}
function extractJson(t:string){ const s=t.indexOf("{"),e=t.lastIndexOf("}"); if(s>=0&&e>=0){ try{ return JSON.parse(t.slice(s,e+1)); }catch(_){} } return null; }
function normCat(c:string){ if(!c) return "Outros"; const f=CATS.find(x=>x.toLowerCase()===String(c).toLowerCase()); return f||"Outros"; }

Deno.serve(async (req)=>{
  CORS = corsHeaders(req);
  if(req.method==="OPTIONS") return new Response("ok",{headers:CORS});
  try{
    const inp=await req.json().catch(()=>({}));
    const action=inp.action||"add";
    if(String(action).startsWith("gh_")) return j({error:"gone",detail:"acoes do GitHub removidas (RFN Fase 0)"},410);
    const cofre=(inp.cofre==="pessoal")?"pessoal":"casa";
    try{ await authorize(req,"quickadd",cofre,READ_ACTIONS.has(action)?"read":"write"); }
    catch(e){ if(e instanceof AuthError) return j({error:e.message},e.status); throw e; }

    const rowId=ROWS[cofre];
    const data=await getRow(rowId);
    if(!data) return j({error:"cofre nao encontrado"},404);
    if(!Array.isArray(data.entries)) data.entries=[];
    if(!Array.isArray(data.boxes)) data.boxes=[];
    if(!Array.isArray(data.bills)) data.bills=[];
    if(!Array.isArray(data.debts)) data.debts=[];
    if(!data.billsPaid || typeof data.billsPaid!=="object" || Array.isArray(data.billsPaid)) data.billsPaid={};

    if(action==="summary"){
      const mo=ym(); let spent=0,income=0;
      for(const e of data.entries){ if((e.date||"").slice(0,7)!==mo) continue; const v=Number(e.amount)||0; if(e.type==="in") income+=v; else spent+=v; }
      return j({ ok:true, month:mo, spent, income, meta:Number(data.metaMes)||0 });
    }
    if(action==="recent"){
      const n=Math.min(Number(inp.n)||3,10);
      const list=data.entries.slice(-n).reverse().map((e:any)=>({id:e.id,date:e.date,desc:e.desc,cat:e.cat||"",amount:e.amount,type:e.type,fixed:!!e.fixed}));
      return j({ ok:true, recent:list });
    }
    if(action==="undo"){
      const id=inp.id; const before=data.entries.length;
      data.entries=data.entries.filter((e:any)=>e.id!==id);
      if(data.entries.length===before) return j({error:"nao encontrado"},404);
      await putRow(rowId,data); return j({ ok:true, removed:id, total:data.entries.length });
    }
    if(action==="edit"){
      const e=data.entries.find((x:any)=>x.id===inp.id);
      if(!e) return j({error:"nao encontrado"},404);
      if(inp.amount!==undefined){ const a=parseAmt(inp.amount); if(a&&!isNaN(a)) e.amount=a; }
      if(inp.cat!==undefined) e.cat=String(inp.cat).slice(0,40);
      if(inp.desc!==undefined) e.desc=String(inp.desc).slice(0,80);
      if(inp.type!==undefined) e.type=(inp.type==="in")?"in":"out";
      if(isDate(inp.date)) e.date=inp.date;
      if(inp.parc!==undefined) e.parc=Math.max(1,Math.min(60,parseInt(inp.parc)||1));
      if(inp.fixed!==undefined) e.fixed=!!inp.fixed;
      if(inp.rev!==undefined) e.rev=!!inp.rev; // 16/12/2026: "Pix a revisar" (painel) marca como conferido
      await putRow(rowId,data); return j({ ok:true, entry:e });
    }
    if(action==="boxes"){
      return j({ ok:true, boxes:data.boxes.map((b:any)=>({id:b.id,name:b.name,emoji:b.emoji,saved:b.saved,target:b.target})) });
    }
    if(action==="box_add"){
      const amt=parseAmt(inp.amount); if(!amt||isNaN(amt)) return j({error:"valor invalido"},400);
      const b=data.boxes.find((x:any)=>x.id===inp.boxId||x.name===inp.boxName);
      if(!b) return j({error:"caixinha nao encontrada"},404);
      b.saved=Math.max(0,(Number(b.saved)||0)+amt);
      await putRow(rowId,data); return j({ ok:true, box:{id:b.id,name:b.name,saved:b.saved,target:b.target} });
    }
    if(action==="box_new"){
      const name=String(inp.name||"").slice(0,40); if(!name) return j({error:"sem nome"},400);
      const box={id:newId(),name,emoji:inp.emoji||"🐷",saved:parseAmt(inp.saved)||0,target:parseAmt(inp.target)||0};
      data.boxes.push(box); await putRow(rowId,data); return j({ ok:true, box });
    }
    if(action==="bills"){
      return j({ ok:true, bills:data.bills, billsPaid:data.billsPaid, debts:data.debts });
    }
    if(action==="bill_new"){
      const name=String(inp.name||"").slice(0,40); if(!name) return j({error:"sem nome"},400);
      const bill={id:inp.id||newId(),name,emoji:(inp.emoji||"🧾").toString().slice(0,8),amount:parseAmt(inp.amount)||0,dueDay:Math.max(1,Math.min(31,parseInt(inp.dueDay)||1)),fixed:!!inp.fixed};
      data.bills.push(bill); await putRow(rowId,data); return j({ ok:true, bill });
    }
    if(action==="bill_edit"){
      const b=data.bills.find((x:any)=>x.id===inp.id); if(!b) return j({error:"nao encontrado"},404);
      if(inp.name!==undefined) b.name=String(inp.name).slice(0,40);
      if(inp.amount!==undefined) b.amount=parseAmt(inp.amount)||0;
      if(inp.dueDay!==undefined) b.dueDay=Math.max(1,Math.min(31,parseInt(inp.dueDay)||1));
      if(inp.emoji!==undefined) b.emoji=String(inp.emoji).slice(0,8);
      if(inp.fixed!==undefined) b.fixed=!!inp.fixed;
      await putRow(rowId,data); return j({ ok:true, bill:b });
    }
    if(action==="bill_del"){
      const before=data.bills.length; data.bills=data.bills.filter((x:any)=>x.id!==inp.id);
      if(data.bills.length===before) return j({error:"nao encontrado"},404);
      for(const k of Object.keys(data.billsPaid)){ data.billsPaid[k]=(data.billsPaid[k]||[]).filter((z:string)=>z!==inp.id); }
      await putRow(rowId,data); return j({ ok:true, removed:inp.id });
    }
    if(action==="bill_toggle"){
      const mo=/^\d{4}-\d{2}$/.test(inp.ym||"")?inp.ym:ym();
      const arr=Array.isArray(data.billsPaid[mo])?data.billsPaid[mo]:[];
      const i=arr.indexOf(inp.billId);
      const want=(inp.paid!==undefined)?!!inp.paid:(i<0);
      if(want && i<0) arr.push(inp.billId);
      if(!want && i>=0) arr.splice(i,1);
      data.billsPaid[mo]=arr;
      await putRow(rowId,data); return j({ ok:true, ym:mo, billId:inp.billId, paid:want });
    }
    if(action==="debt_new"){
      const name=String(inp.name||"").slice(0,40); if(!name) return j({error:"sem nome"},400);
      const parcelas=Math.max(2,Math.min(120,parseInt(inp.parcelas)||2));
      let total=parseAmt(inp.total); let amount=parseAmt(inp.amount);
      if((!total||isNaN(total)||total<=0) && amount>0) total=amount*parcelas;
      if((!amount||isNaN(amount)||amount<=0) && total>0) amount=total/parcelas;
      if(!total||isNaN(total)||total<=0) return j({error:"valor invalido"},400);
      amount=Math.round(amount*100)/100;
      const debt={id:inp.id||newId(),name,emoji:(inp.emoji||"💳").toString().slice(0,8),cat:(inp.cat||"Cartão de crédito").toString().slice(0,40),total:Math.round(total*100)/100,parcelas,amount,start:ym(),paid:[] as string[]};
      if(inp.payFirst){ debt.paid.push(ym()); }
      data.debts.push(debt); await putRow(rowId,data); return j({ ok:true, debt });
    }
    if(action==="debt_pay"){
      const d=data.debts.find((x:any)=>x.id===inp.id); if(!d) return j({error:"nao encontrado"},404);
      if(!Array.isArray(d.paid)) d.paid=[];
      const mo=/^\d{4}-\d{2}$/.test(inp.ym||"")?inp.ym:ym();
      const i=d.paid.indexOf(mo);
      const want=(inp.paid!==undefined)?!!inp.paid:(i<0);
      if(want && i<0 && d.paid.length<d.parcelas) d.paid.push(mo);
      if(!want && i>=0) d.paid.splice(i,1);
      await putRow(rowId,data); return j({ ok:true, id:d.id, paidCount:d.paid.length, parcelas:d.parcelas });
    }
    if(action==="debt_del"){
      const before=data.debts.length; data.debts=data.debts.filter((x:any)=>x.id!==inp.id);
      if(data.debts.length===before) return j({error:"nao encontrado"},404);
      await putRow(rowId,data); return j({ ok:true, removed:inp.id });
    }
    if(action==="csv"){
      const head="data,tipo,categoria,descricao,valor,parcelas,fixo";
      const esc=(s:any)=>'"'+String(s==null?"":s).replace(/"/g,'""')+'"';
      const lines=data.entries.map((e:any)=>[e.date,e.type,e.cat||"",e.desc||"",e.amount,e.parc||1,e.fixed?"fixo":"variavel"].map(esc).join(","));
      return new Response(head+"\n"+lines.join("\n"),{headers:{...CORS,"Content-Type":"text/csv; charset=utf-8"}});
    }
    if(action==="parse"){
      const text=String(inp.text||"").slice(0,200); if(!text) return j({error:"texto vazio"},400);
      const p=[{text:`Voce e um extrator de gastos. Frase do usuario: "${text}". Categorias possiveis: ${CATS.join(", ")}. Responda SO um JSON {"amount": numero em reais, "cat": uma das categorias, "desc": breve descricao}. Se nao houver valor claro, amount=0.`}];
      const out=extractJson(await gemini(p,true))||{};
      const amount=parseAmt(out.amount);
      if(!amount||amount<=0||isNaN(amount)) return j({error:"nao entendi o valor",heard:text},400);
      const cat=normCat(out.cat); const desc=(out.desc||cat).toString().slice(0,80);
      const entry={id:newId(),date:today(),desc,cat,parc:1,type:"out",amount,fixed:false};
      data.entries.push(entry); await putRow(rowId,data);
      return j({ ok:true, entry, heard:text });
    }
    if(action==="receipt"){
      const img=inp.image||""; if(!img) return j({error:"sem imagem"},400);
      const p=[{text:`Esta e a foto de um cupom/recibo. Categorias: ${CATS.join(", ")}. Responda SO um JSON {"amount": valor TOTAL pago em reais (numero), "cat": categoria provavel, "desc": nome do estabelecimento se houver}.`},{inline_data:{mime_type:inp.mime||"image/jpeg",data:String(img).split(",").pop()}}];
      const out=extractJson(await gemini(p,true))||{};
      const amount=parseAmt(out.amount);
      return j({ ok:true, amount:(amount&&!isNaN(amount))?amount:0, cat:normCat(out.cat), desc:(out.desc||"").toString().slice(0,80) });
    }

    // default: add
    let amount=parseAmt(inp.amount);
    if(!amount||amount<=0||isNaN(amount)) return j({error:"valor invalido"},400);
    const cat=(inp.cat||"Outros").toString().slice(0,40);
    const desc=(inp.desc||cat).toString().slice(0,80);
    const type=(inp.type==="in")?"in":"out";
    const date=isDate(inp.date)?inp.date:today();
    const parc=Math.max(1,Math.min(60,parseInt(inp.parc)||1));
    const entry={id:newId(),date,desc,cat,parc,type,amount,fixed:!!inp.fixed};
    data.entries.push(entry);
    const st=await putRow(rowId,data);
    if(st>=300) return j({error:"falha ao salvar",st},500);
    return j({ ok:true, cofre, entry, total:data.entries.length });
  }catch(e){ return j({error:String(e)},500); }
});
