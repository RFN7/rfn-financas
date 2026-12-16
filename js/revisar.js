// Pix a revisar (16/12/2026). Mostra no painel uma caixa de aviso e uma aba com:
//  - saídas classificadas como "Outros" de R$ 100 ou mais ainda não conferidas;
//  - lançamentos do BTG marcados como possível duplicata de um lançamento manual (dupSusp);
//  - transferências entre as contas do próprio dono (data.transfers), só para consulta.
// Mesma regra do e-mail das 8h (avisos_pendentes). Grava pelo quickadd (edit com rev/cat, undo para apagar).
// Usa do painel: SB, cofre, DATA, RFN, brl0, toast, render.
(function () {
  "use strict";
  var LIMITE = 100;
  var CATS = ["Mercado", "Alimentação", "Transporte", "Combustível", "Farmácia", "Lazer", "Contas de casa", "Compras",
              "Assinaturas", "Cartão de crédito", "Saúde", "Educação", "Vestuário", "Outros"];
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var brl2 = function (v) { return Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); };
  var ddmm = function (d) { return d ? d.slice(8, 10) + "/" + d.slice(5, 7) : ""; };
  var dia = function (d) { return Date.parse(d + "T12:00:00Z") / 86400000; };
  function inicio() { var h = new Date(Date.now() - 3 * 3600 * 1000); var d = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth() - 1, 1)); return d.toISOString().slice(0, 10); }

  function pendentes() {
    var ents = (DATA && Array.isArray(DATA.entries)) ? DATA.entries : [], de = inicio();
    return ents.filter(function (e) {
      if (!e || e.rev || !/^\d{4}-\d{2}-\d{2}$/.test(e.date || "") || e.date < de) return false;
      if (e.dupSusp) return true;
      return e.type !== "in" && (e.cat || "Outros") === "Outros" && Number(e.amount) >= LIMITE;
    }).sort(function (a, b) { return (b.date || "").localeCompare(a.date || ""); });
  }
  function gemeo(e) {
    return ((DATA && DATA.entries) || []).find(function (x) {
      return x !== e && !x.ext && (x.type === "in" ? "in" : "out") === (e.type === "in" ? "in" : "out") &&
        Number(x.amount) === Number(e.amount) && /^\d{4}-\d{2}-\d{2}$/.test(x.date || "") && Math.abs(dia(x.date) - dia(e.date)) <= 2;
    });
  }

  // ---- caixa de aviso (acima dos números do mês) ----
  var caixa = document.createElement("div");
  caixa.id = "revBox";
  caixa.style.cssText = "display:none;margin:0 0 14px;padding:12px 14px;border-radius:14px;border:1px solid #f5b94a;background:rgba(245,185,74,.12);cursor:pointer;font-size:13px;line-height:1.45";
  var kpis = document.getElementById("kpis");
  if (kpis && kpis.parentNode) kpis.parentNode.insertBefore(caixa, kpis);
  caixa.onclick = abrir;

  function atualizaCaixa() {
    var p = pendentes();
    if (!p.length) { caixa.style.display = "none"; return; }
    var tot = p.reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);
    var nd = p.filter(function (e) { return e.dupSusp; }).length;
    caixa.innerHTML = "⚠️ <b>" + p.length + (p.length === 1 ? " lançamento a revisar" : " lançamentos a revisar") + "</b> (" + brl2(tot) + ")" +
      (nd ? " · " + nd + " com possível duplicata" : "") +
      '<br><span style="color:var(--mut)">Pix e boletos de R$ ' + LIMITE + ' ou mais que ficaram em "Outros". Toque para escolher a categoria.</span>';
    caixa.style.display = "block";
  }

  // ---- aba ----
  var ov = document.createElement("div");
  ov.className = "modal"; ov.id = "revSheet";
  ov.innerHTML = '<div class="sheet" style="max-width:480px"><div class="sheet-h"><span>🔎 Pix a revisar</span><button id="revClose" aria-label="Fechar">✕</button></div><div id="revBody"></div></div>';
  document.body.appendChild(ov);
  var body = ov.querySelector("#revBody");
  ov.querySelector("#revClose").onclick = function () { ov.classList.remove("show"); };
  ov.addEventListener("click", function (ev) { if (ev.target === ov) ov.classList.remove("show"); });

  function desenha() {
    var p = pendentes(), h = "";
    h += '<div style="font-size:12px;color:var(--mut);margin-bottom:10px">Saídas de R$ ' + LIMITE + ' ou mais em "Outros" e possíveis duplicatas, do mês passado para cá. Escolher a categoria já tira da lista.</div>';
    if (!p.length) h += '<div style="text-align:center;padding:18px 0;color:var(--mut)">✅ Nada para revisar.</div>';
    p.forEach(function (e) {
      var g = e.dupSusp ? gemeo(e) : null;
      var sig = e.type === "in" ? "+" : "−", col = e.type === "in" ? "var(--pos)" : "var(--neg)";
      h += '<div style="border:1px solid var(--bd);border-radius:12px;padding:10px 12px;margin:10px 0">' +
        '<div style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(e.desc || "—") + '</b><b style="color:' + col + ';white-space:nowrap">' + sig + " " + brl2(e.amount) + '</b></div>' +
        '<div style="font-size:11.5px;color:var(--mut);margin:2px 0 8px">' + ddmm(e.date) + (e.meio ? " · " + esc(e.meio) : "") + (e.src === "btg" ? " · BTG" : " · manual") + '</div>' +
        (e.dupSusp ? '<div style="font-size:12px;margin-bottom:8px">⚠️ Possível duplicata' + (g ? ' de <b>' + esc(g.desc || "") + '</b> (' + ddmm(g.date) + ', lançado à mão)' : '') + '.</div>' : '') +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
        '<select data-cat="' + esc(e.id) + '" style="flex:1;min-width:150px;padding:7px;border-radius:9px;border:1px solid var(--bd);background:var(--card,transparent);color:inherit">' +
        CATS.map(function (c) { return '<option' + (c === (e.cat || "Outros") ? " selected" : "") + ">" + esc(c) + "</option>"; }).join("") + "</select>" +
        '<button class="gbtn" data-ok="' + esc(e.id) + '" style="flex:0 0 auto;padding:7px 10px">✓ Está certo</button>' +
        (e.dupSusp ? '<button class="gbtn" data-del="' + esc(e.id) + '" style="flex:0 0 auto;padding:7px 10px">🗑 Apagar duplicado</button>' : "") +
        "</div></div>";
    });
    var de = inicio();
    var tr = ((DATA && Array.isArray(DATA.transfers)) ? DATA.transfers : []).filter(function (t) { return (t.date || "") >= de; })
      .sort(function (a, b) { return (b.date || "").localeCompare(a.date || ""); });
    if (tr.length) {
      h += '<div style="margin-top:16px;font-weight:700;font-size:13px">🔁 Entre suas contas</div><div style="font-size:11.5px;color:var(--mut);margin-bottom:6px">Só para consulta: não entram em ganhos nem em gastos.</div>';
      h += tr.map(function (t) {
        return '<div style="display:flex;justify-content:space-between;font-size:12.5px;padding:5px 0;border-bottom:1px solid var(--bd)"><span>' + ddmm(t.date) + " · " + esc(t.desc || "") + "</span><span>" + (t.type === "in" ? "+ " : "− ") + brl2(t.amount) + "</span></div>";
      }).join("");
    }
    body.innerHTML = h;
    body.querySelectorAll("[data-cat]").forEach(function (s) { s.onchange = function () { salvar(s.dataset.cat, { cat: s.value, rev: true }, "Categoria: " + s.value); }; });
    body.querySelectorAll("[data-ok]").forEach(function (b) { b.onclick = function () { salvar(b.dataset.ok, { rev: true }, "✓ Conferido"); }; });
    body.querySelectorAll("[data-del]").forEach(function (b) { b.onclick = function () { apagar(b.dataset.del); }; });
  }

  async function qa(action, extra) {
    var r = await RFN.fetch(SB + "/functions/v1/quickadd", { method: "POST", body: JSON.stringify(Object.assign({ action: action, cofre: cofre }, extra)) });
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok || !j.ok) throw new Error(j.error || ("HTTP " + r.status));
    return j;
  }
  async function salvar(id, campos, msg) {
    try {
      await qa("edit", Object.assign({ id: id }, campos));
      var e = DATA.entries.find(function (x) { return x.id === id; });
      if (e) Object.assign(e, campos);
      toast(msg); desenha(); if (window.render) try { render(); } catch (_) {}
    } catch (err) { toast("Não consegui salvar: " + err.message); }
  }
  async function apagar(id) {
    var e = DATA.entries.find(function (x) { return x.id === id; });
    if (!e || !confirm("Apagar \"" + (e.desc || "") + "\" de " + brl2(e.amount) + "? O lançamento feito à mão continua.")) return;
    try {
      await qa("undo", { id: id });
      DATA.entries = DATA.entries.filter(function (x) { return x.id !== id; });
      toast("🗑 Duplicado apagado"); desenha(); if (window.render) try { render(); } catch (_) {}
    } catch (err) { toast("Não consegui apagar: " + err.message); }
  }
  function abrir() { desenha(); ov.classList.add("show"); }

  // item no menu lateral, logo depois de "Categorias"
  var cat = [].slice.call(document.querySelectorAll(".snav")).filter(function (x) { return x.textContent.indexOf("Categorias") >= 0; })[0];
  if (cat) {
    var n = document.createElement("div");
    n.className = "snav"; n.innerHTML = '<span class="e">🔎</span>Pix a revisar';
    n.onclick = function () { abrir(); var sd = document.querySelector(".side"), bk = document.getElementById("drawerBk"); setTimeout(function () { if (sd) sd.classList.remove("on"); if (bk) bk.classList.remove("on"); }, 140); };
    cat.parentNode.insertBefore(n, cat.nextSibling);
  }

  // atualiza a caixa sempre que o painel redesenha
  var original = window.render;
  if (typeof original === "function") {
    window.render = function () { var r = original.apply(this, arguments); try { atualizaCaixa(); } catch (_) {} return r; };
  }
  if (DATA) atualizaCaixa();
})();
