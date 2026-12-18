// Watchlist (Fase 4.5): ações, FIIs e ETFs que o cofre quer acompanhar, com o fechamento oficial da B3.
// Dados: watchlist_listar / watchlist_adicionar / watchlist_remover (security invoker; só membros do cofre).
// Só acompanhamento: o app nunca compra, vende ou dá ordem. Usa do painel: SB, cofre, RFN, toast. Expõe window.RFNwatch.
// Fase 5.6: botão 📄 abre a ficha da empresa (js/ficha.js) no mesmo painel.
// Fase 4.7: seção Alertas (alertas_listar / alerta_salvar / alerta_remover). Regras fixas; o aviso sai no e-mail das 8h.
(function () {
  "use strict";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var dma = function (d) { return d ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : ""; };
  var brl = function (v) { return v == null ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); };
  var pct = function (v) { return v == null ? "—" : (v > 0 ? "+" : "") + Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%"; };
  var cor = function (v) { return v == null ? "var(--mut)" : v < 0 ? "var(--neg)" : "var(--a1)"; };
  var TIPO = { "02": "Ação", "12": "FII", "14": "ETF" };
  var n2 = function (v) { return Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };

  // Fase 4.6: indicadores do último balanço anual (CVM). P/L e P/VP usam o fechamento do dia.
  function fundamentos(f) {
    if (!f) return "";
    var partes = [];
    if (f.lucro_negativo) partes.push("P/L: prejuízo");
    else if (f.pl != null) partes.push("P/L " + n2(f.pl));
    if (f.pvp != null) partes.push("P/VP " + n2(f.pvp));
    if (f.roe_pct != null) partes.push("ROE " + n2(f.roe_pct) + "%");
    if (f.margem_liquida_pct != null) partes.push("Margem " + n2(f.margem_liquida_pct) + "%");
    if (f.dl_ebitda != null) partes.push("Dív.líq/EBITDA " + n2(f.dl_ebitda));
    if (!partes.length) return "";
    return '<div style="font-size:11px;margin-top:4px;line-height:1.5">' + partes.join(" · ") + "</div>" +
      '<div style="font-size:10px;color:var(--mut)">Balanço ' + f.exercicio.slice(0, 4) + " (CVM, " + esc(f.demonstracao) + ")" +
      (f.acoes_conferidas ? "" : " · P/L e P/VP não calculados: nº de ações não conferido") + "</div>";
  }

  var ov = document.createElement("div");
  ov.className = "modal"; ov.id = "watchSheet";
  ov.innerHTML = '<div class="sheet" style="max-width:440px"><div class="sheet-h"><span>📈 Watchlist</span><button id="watchClose" aria-label="Fechar">✕</button></div><div id="watchBody"></div></div>';
  document.body.appendChild(ov);
  var body = ov.querySelector("#watchBody");
  ov.querySelector("#watchClose").onclick = function () { ov.classList.remove("show"); };
  ov.addEventListener("click", function (ev) { if (ev.target === ov) ov.classList.remove("show"); });

  async function rpc(fn, args) {
    var r = await RFN.fetch(SB + "/rest/v1/rpc/" + fn, { method: "POST", body: JSON.stringify(args) });
    var t = await r.text();
    if (!r.ok) {
      var m = ""; try { m = JSON.parse(t).message || ""; } catch (e) {}
      if (/nao encontrado na B3/.test(m)) m = "Código não encontrado nos pregões recentes da B3.";
      else if (/limite de 50/.test(m)) m = "A watchlist já tem 50 ativos.";
      else if (/sem acesso/.test(m)) m = "Sem permissão para editar este cofre.";
      else if (/codigo nao encontrado/.test(m)) m = "Código não encontrado nos pregões recentes da B3.";
      else if (/titulo nao encontrado/.test(m)) m = "Título não encontrado nos preços recentes do Tesouro.";
      else if (/valor invalido/.test(m)) m = "Valor fora do permitido para este alerta.";
      else if (/limite de 30/.test(m)) m = "Este cofre já tem 30 alertas.";
      throw new Error(m || "Falha (HTTP " + r.status + ")");
    }
    return t ? JSON.parse(t) : null;
  }

  function msg(html, c) { body.innerHTML = '<div style="color:' + (c || "var(--mut)") + ';font-size:12.5px;text-align:center;padding:20px 0">' + html + "</div>"; }

  async function abrir() {
    ov.classList.add("show");
    msg("Carregando…");
    try { desenhar(await rpc("watchlist_listar", { p_cofre: cofre })); }
    catch (e) { msg("Não consegui carregar. " + esc(e.message), "var(--neg)"); }
  }

  function desenhar(d) {
    var h = "";
    if (d.pode_editar) {
      h += '<div style="display:flex;gap:8px;margin-bottom:10px"><input class="inp" id="wTicker" maxlength="12" placeholder="Código: PETR4, MXRF11, BOVA11" style="flex:1;text-transform:uppercase" autocomplete="off">' +
        '<button class="gbtn save2" id="wAdd" style="flex:0;padding:8px 14px">Adicionar</button></div>';
    }
    if (!d.itens.length) {
      h += '<div style="text-align:center;padding:14px 4px;font-size:12.5px;color:var(--mut);line-height:1.5">Nenhum ativo ainda. Adicione o código de uma ação, FII ou ETF para acompanhar o preço de fechamento da B3.</div>';
    }
    h += d.itens.map(function (x) {
      return '<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--bd)">' +
        '<div style="flex:1;min-width:0"><b style="font-size:13.5px">' + esc(x.ticker) + '</b> <small style="color:var(--mut)">' + esc(TIPO[x.bdi] || "") + "</small>" +
        '<div style="font-size:11px;color:var(--mut);margin-top:2px">' + esc(x.nome || "") + (x.data ? " · fechamento de " + dma(x.data).slice(0, 5) : " · sem cotação recente") +
        (x.minima != null ? "<br>Dia: " + brl(x.minima) + " a " + brl(x.maxima) : "") + "</div>" + fundamentos(x.fundamentos) + "</div>" +
        '<div style="text-align:right;font-family:ui-monospace,monospace"><b style="font-size:13.5px">' + brl(x.fechamento) + "</b>" +
        '<div style="font-size:11px;color:' + cor(x.var_dia_pct) + '">' + pct(x.var_dia_pct) + ' <span style="color:var(--mut)">dia</span></div>' +
        '<div style="font-size:11px;color:' + cor(x.var_30d_pct) + '">' + (x.var_30d_pct == null ? "" : pct(x.var_30d_pct) + ' <span style="color:var(--mut)">30d</span>') + "</div></div>" +
        '<button class="gbtn" data-ficha="' + esc(x.ticker) + '" aria-label="Ficha de ' + esc(x.ticker) + '" title="Ficha da empresa" style="padding:6px 9px;flex:0">📄</button>' +
        (d.pode_editar ? '<button class="gbtn" data-rm="' + esc(x.ticker) + '" aria-label="Remover ' + esc(x.ticker) + '" style="padding:6px 9px;flex:0">✕</button>' : "") + "</div>";
    }).join("");
    h += '<div style="font-size:10.5px;color:var(--mut);text-align:center;margin-top:10px;line-height:1.5">Fonte: ' + esc(d.fonte) +
      (d.ultimo_pregao ? " · último pregão coletado: " + dma(d.ultimo_pregao) : "") +
      ". Preço de fechamento, não em tempo real; variação não inclui dividendos." +
      (d.itens.some(function (x) { return x.fundamentos; }) ? '<details style="margin-top:6px;text-align:left"><summary style="cursor:pointer;text-align:center">O que são os indicadores?</summary>' +
        "<b>P/L</b>: preço ÷ lucro por ação do último balanço anual (quantos anos de lucro o preço paga). " +
        "<b>P/VP</b>: preço ÷ patrimônio por ação. <b>ROE</b>: lucro ÷ patrimônio. <b>Margem</b>: lucro ÷ receita. " +
        "<b>Dív.líq/EBITDA</b>: dívida menos caixa, dividida pela geração de caixa operacional (negativo = mais caixa que dívida). " +
        "Bancos e seguradoras usam outro modelo de balanço: margem e dívida não se aplicam. Fonte: " + esc(d.fonte_fundamentos || "CVM") + ".</details>" : "") +
      "<br>Só acompanhamento, não é recomendação de investimento.</div>";
    body.innerHTML = h + '<div id="wAl" style="margin-top:16px;padding-top:12px;border-top:1px solid var(--bd)"></div>';
    alertas(d.itens.map(function (x) { return x.ticker; }));
    var inp = body.querySelector("#wTicker");
    if (inp) {
      var add = async function () {
        var t = inp.value.trim().toUpperCase();
        if (!/^[A-Z0-9]{4,12}$/.test(t)) { toast("Digite um código como PETR4 ou MXRF11"); return; }
        var b = body.querySelector("#wAdd"); b.disabled = true;
        try { await rpc("watchlist_adicionar", { p_cofre: cofre, p_ticker: t }); toast("✅ " + t + " adicionado"); desenhar(await rpc("watchlist_listar", { p_cofre: cofre })); }
        catch (e) { b.disabled = false; toast("⚠️ " + e.message); }
      };
      body.querySelector("#wAdd").onclick = add;
      inp.onkeydown = function (ev) { if (ev.key === "Enter") add(); };
    }
    body.querySelectorAll("[data-ficha]").forEach(function (b) {
      b.onclick = function () { if (window.RFNficha) RFNficha.open(b.dataset.ficha, abrir); };
    });
    body.querySelectorAll("[data-rm]").forEach(function (b) {
      b.onclick = async function () {
        try { await rpc("watchlist_remover", { p_cofre: cofre, p_ticker: b.dataset.rm }); desenhar(await rpc("watchlist_listar", { p_cofre: cofre })); }
        catch (e) { toast("⚠️ " + e.message); }
      };
    });
  }

  // ---------- Alertas (Fase 4.7) ----------
  var TIPOS_AL = [
    ["queda_dia", "Queda no dia de", "%"], ["alta_dia", "Alta no dia de", "%"],
    ["preco_abaixo", "Preço fechar a R$ … ou menos", "R$"], ["preco_acima", "Preço fechar a R$ … ou mais", "R$"],
    ["tesouro_taxa_acima", "Tesouro: taxa a … % ou mais", "taxa"], ["tesouro_taxa_abaixo", "Tesouro: taxa a … % ou menos", "taxa"],
    ["selic_mudou", "A Selic mudou", ""]];
  var titulos = null, tickers = [];
  var num = function (t) { t = String(t || "").trim(); if (t.indexOf(",") >= 0) t = t.replace(/\./g, "").replace(",", "."); return t === "" ? NaN : Number(t); };

  function rotulo(a) {
    var v = a.valor != null ? n2(a.valor) : "";
    switch (a.tipo) {
      case "queda_dia": return esc(a.ticker) + " · queda de " + v + "% ou mais no dia";
      case "alta_dia": return esc(a.ticker) + " · alta de " + v + "% ou mais no dia";
      case "preco_abaixo": return esc(a.ticker) + " · fechar a " + brl(a.valor) + " ou menos";
      case "preco_acima": return esc(a.ticker) + " · fechar a " + brl(a.valor) + " ou mais";
      case "tesouro_taxa_acima": return esc(a.tesouro_tipo) + " " + a.tesouro_venc.slice(0, 4) + " · taxa a " + v + "% ou mais";
      case "tesouro_taxa_abaixo": return esc(a.tesouro_tipo) + " " + a.tesouro_venc.slice(0, 4) + " · taxa a " + v + "% ou menos";
      default: return "Selic · avisar quando mudar";
    }
  }

  async function alertas(tk) {
    if (tk) tickers = tk;
    var box = body.querySelector("#wAl"); if (!box) return;
    box.innerHTML = '<div style="font-size:12px;color:var(--mut)">Carregando alertas…</div>';
    var d;
    try { d = await rpc("alertas_listar", { p_cofre: cofre }); }
    catch (e) { box.innerHTML = '<div style="font-size:12px;color:var(--neg)">Não consegui carregar os alertas. ' + esc(e.message) + "</div>"; return; }
    var h = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><b style="flex:1;font-size:13px">🔔 Alertas de mercado</b>' +
      (d.pode_editar && d.itens.length < d.max ? '<button class="gbtn" id="alNovo" style="flex:0;padding:6px 10px">+ Novo</button>' : "") + "</div>" +
      '<div style="font-size:11px;color:var(--mut);line-height:1.5;margin-bottom:6px">Regras fixas que você define. Quando uma regra é atendida, o aviso sai no e-mail das 8h. ' +
      "Variação do dia avisa no máximo uma vez por pregão; preço-alvo e taxa avisam uma vez e se desligam até você reativar.</div>" +
      (d.email_ligado ? "" : '<div style="font-size:11.5px;color:var(--a1);margin-bottom:6px">⚠️ O e-mail de alertas está desligado neste cofre. Ligue em Ferramentas › Contas a vencer › Avisos por e-mail ("Avisar neste cofre" e "Alertas de mercado").</div>') +
      '<div id="alForm"></div>';
    if (!d.itens.length) h += '<div style="font-size:12px;color:var(--mut);padding:6px 0">Nenhum alerta ainda.</div>';
    h += d.itens.map(function (a) {
      var st = !a.ativo ? '<span style="color:var(--mut)">desligado' + (a.disparado_em ? " (avisou em " + dma(a.disparado_em).slice(0, 5) + ")" : "") + "</span>"
        : a.agora && a.agora.atendido ? '<span style="color:var(--a1)">● atendida agora</span>' : '<span style="color:var(--mut)">aguardando</span>';
      return '<div style="padding:8px 0;border-top:1px solid var(--bd);display:flex;gap:8px;align-items:flex-start">' +
        '<div style="flex:1;min-width:0;font-size:12.5px"><b>' + rotulo(a) + "</b> · <small>" + st + "</small>" +
        (a.agora ? '<div style="font-size:11px;color:var(--mut);margin-top:2px">' + esc(a.agora.texto) + "</div>" : '<div style="font-size:11px;color:var(--mut);margin-top:2px">Sem dado recente para conferir.</div>') +
        (a.ultimo_disparo ? '<div style="font-size:10.5px;color:var(--mut)">Último aviso: ' + dma(a.ultimo_disparo.em.slice(0, 10)) + "</div>" : "") + "</div>" +
        (d.pode_editar ? (!a.ativo ? '<button class="gbtn" data-re="' + a.id + '" style="flex:0;padding:5px 8px;font-size:11px">Reativar</button>' : "") +
          '<button class="gbtn" data-alrm="' + a.id + '" aria-label="Remover alerta" style="flex:0;padding:5px 8px">✕</button>' : "") + "</div>";
    }).join("");
    box.innerHTML = h;
    var nv = box.querySelector("#alNovo"); if (nv) nv.onclick = function () { form(box); };
    box.querySelectorAll("[data-alrm]").forEach(function (b) {
      b.onclick = async function () {
        try { await rpc("alerta_remover", { p_alerta: b.dataset.alrm }); toast("Alerta removido"); alertas(); } catch (e) { toast("⚠️ " + e.message); }
      };
    });
    box.querySelectorAll("[data-re]").forEach(function (b) {
      b.onclick = async function () {
        var a = d.itens.filter(function (x) { return x.id === b.dataset.re; })[0];
        try {
          await rpc("alerta_salvar", { p_cofre: cofre, p_alerta: { id: a.id, tipo: a.tipo, ticker: a.ticker, tesouro_tipo: a.tesouro_tipo, tesouro_venc: a.tesouro_venc, valor: a.valor, ativo: true } });
          toast("🔔 Alerta reativado"); alertas();
        } catch (e) { toast("⚠️ " + e.message); }
      };
    });
  }

  async function form(box) {
    var f = box.querySelector("#alForm");
    if (titulos === null) { try { titulos = (await rpc("tesouro_resumo", {})).titulos || []; } catch (e) { titulos = []; } }
    f.innerHTML = '<div style="background:var(--card2,rgba(255,255,255,.03));border:1px solid var(--bd);border-radius:10px;padding:10px;margin-bottom:8px">' +
      '<div class="field">Avisar quando</div><select class="inp" id="alTipo">' + TIPOS_AL.map(function (t) { return '<option value="' + t[0] + '">' + t[1] + "</option>"; }).join("") + "</select>" +
      '<div id="alTkBox"><div class="field">Código</div><input class="inp" id="alTk" list="alTkList" maxlength="12" placeholder="Ex.: PETR4" style="text-transform:uppercase" autocomplete="off">' +
      '<datalist id="alTkList">' + tickers.map(function (t) { return '<option value="' + esc(t) + '">'; }).join("") + "</datalist></div>" +
      '<div id="alTitBox" style="display:none"><div class="field">Título</div><select class="inp" id="alTit">' +
      titulos.map(function (t) { return '<option value="' + esc(t.tipo + "|" + t.vencimento) + '">' + esc(t.tipo.replace(/^Tesouro /, "") + " " + t.vencimento.slice(0, 4)) + "</option>"; }).join("") + "</select></div>" +
      '<div id="alValBox"><div class="field" id="alValLbl">Valor</div><input class="inp" id="alVal" inputmode="decimal" placeholder=""></div>' +
      '<div class="rowbtn"><button class="gbtn" id="alCancel">Cancelar</button><button class="gbtn save2" id="alSave">Criar alerta</button></div></div>';
    var tipo = f.querySelector("#alTipo");
    function ajustar() {
      var t = TIPOS_AL.filter(function (x) { return x[0] === tipo.value; })[0][2];
      f.querySelector("#alTkBox").style.display = t === "%" || t === "R$" ? "" : "none";
      f.querySelector("#alTitBox").style.display = t === "taxa" ? "" : "none";
      f.querySelector("#alValBox").style.display = t ? "" : "none";
      f.querySelector("#alValLbl").textContent = t === "%" ? "Variação no dia (%)" : t === "R$" ? "Preço de fechamento (R$)" : "Taxa ao ano (%), sem o indexador";
      f.querySelector("#alVal").placeholder = t === "%" ? "Ex.: 5" : t === "R$" ? "Ex.: 32,50" : "Ex.: 7,00";
    }
    tipo.onchange = ajustar; ajustar();
    f.querySelector("#alCancel").onclick = function () { f.innerHTML = ""; };
    f.querySelector("#alSave").onclick = async function () {
      var t = tipo.value, cat = TIPOS_AL.filter(function (x) { return x[0] === t; })[0][2], a = { tipo: t };
      if (cat === "%" || cat === "R$") {
        a.ticker = f.querySelector("#alTk").value.trim().toUpperCase();
        if (!/^[A-Z0-9]{4,12}$/.test(a.ticker)) { toast("Digite um código como PETR4"); return; }
      }
      if (cat === "taxa") {
        var tv = f.querySelector("#alTit").value.split("|");
        if (!tv[0]) { toast("Sem títulos do Tesouro coletados"); return; }
        a.tesouro_tipo = tv[0]; a.tesouro_venc = tv[1];
      }
      if (cat) {
        a.valor = num(f.querySelector("#alVal").value);
        if (!(a.valor > 0)) { toast("Informe um valor maior que zero"); return; }
      }
      var b = this; b.disabled = true;
      try { await rpc("alerta_salvar", { p_cofre: cofre, p_alerta: a }); toast("🔔 Alerta criado"); alertas(); }
      catch (e) { b.disabled = false; toast("⚠️ " + e.message); }
    };
  }

  window.RFNwatch = { open: abrir };
})();
