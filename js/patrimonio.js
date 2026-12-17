// Patrimônio e saldos (Fase 3.4, ADR 0005). Aberto pelo menu Ferramentas do painel.
// Dados: funções do banco patrimonio_resumo, conta_salvar, conta_arquivar, saldo_informar
// (security invoker: só o dono/membro do cofre lê e grava). Usa do painel: SB, cofre, RFN, brl0, toast.
(function () {
  "use strict";
  var TIPOS = [["corrente", "Conta corrente"], ["poupanca", "Poupança"], ["investimento", "Investimento"],
               ["cartao", "Cartão de crédito"], ["carteira", "Dinheiro / carteira"], ["outro", "Outro"]];
  var nomeTipo = function (t) { var f = TIPOS.find(function (x) { return x[0] === t; }); return f ? f[1] : t; };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var ddmm = function (d) { return d ? d.slice(8, 10) + "/" + d.slice(5, 7) : ""; };
  var hoje = function () { return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10); };
  var MESAB = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  function num(s) { s = String(s || "").trim().replace(/^R\$\s*/, ""); if (s.indexOf(",") >= 0) s = s.replace(/\./g, "").replace(",", "."); var v = parseFloat(s); return isNaN(v) ? null : v; }
  function moeda(v) { return (v < 0 ? "− " : "") + brl0(Math.abs(v)); }

  var ov = document.createElement("div");
  ov.className = "modal"; ov.id = "patSheet";
  ov.innerHTML = '<div class="sheet" style="max-width:440px"><div class="sheet-h"><span>🏦 Patrimônio</span><button id="patClose" aria-label="Fechar">✕</button></div><div id="patBody"></div></div>';
  document.body.appendChild(ov);
  var body = ov.querySelector("#patBody");
  ov.querySelector("#patClose").onclick = function () { ov.classList.remove("show"); };
  ov.addEventListener("click", function (ev) { if (ev.target === ov) ov.classList.remove("show"); });

  var dados = null, ref = null, titulos = null;
  var qtdTxt = function (q) { return Number(q).toLocaleString("pt-BR", { maximumFractionDigits: 4 }); };
  var brl2 = function (v) { return Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); };

  async function rpc(fn, args) {
    var r = await RFN.fetch(SB + "/rest/v1/rpc/" + fn, { method: "POST", body: JSON.stringify(args) });
    var t = await r.text();
    if (!r.ok) {
      var m = ""; try { m = JSON.parse(t).message || ""; } catch (e) {}
      if (/contas_uma_btg_por_cofre/.test(m)) m = "Já existe uma conta do BTG automático neste cofre.";
      else if (/cartao nao pode/.test(m)) m = "Cartão não pode ser a conta do BTG automático.";
      else if (/data no futuro/.test(m)) m = "A data do saldo não pode ser no futuro.";
      else if (/so em conta de investimento/.test(m)) m = "Título do Tesouro só em conta do tipo Investimento (e fora do BTG automático).";
      else if (/quantidade do titulo/.test(m)) m = "Quantidade do título inválida.";
      else if (/titulo do tesouro nao encontrado/.test(m)) m = "Título do Tesouro não encontrado.";
      else if (/ativo da B3 so em conta/.test(m)) m = "Ação/FII só em conta do tipo Investimento, sem título do Tesouro e fora do BTG automático.";
      else if (/quantidade do ativo/.test(m)) m = "Quantidade de cotas inválida.";
      else if (/codigo nao encontrado na B3/.test(m)) m = "Código não encontrado nos pregões recentes da B3.";
      throw new Error(m || "Falha (HTTP " + r.status + ")");
    }
    return t ? JSON.parse(t) : null;
  }

  function msg(html, cor) { body.innerHTML = '<div style="color:' + (cor || "var(--mut)") + ';font-size:12.5px;text-align:center;padding:20px 0">' + html + "</div>"; }

  async function abrir() {
    ov.classList.add("show");
    msg("Carregando…");
    try {
      dados = await rpc("patrimonio_resumo", { p_cofre: cofre });
      try { ref = window.RFNind ? await RFNind.resumo() : null; } catch (e) { ref = null; }
      desenhar();
    }
    catch (e) { msg("Não consegui carregar. " + esc(e.message), "var(--neg)"); }
  }

  function desenhar() {
    var d = dados, h = "";
    var cofreNome = cofre === "pessoal" ? "Pessoal" : "Casa";
    if (!d.contas.length) {
      h += '<div style="text-align:center;padding:14px 4px 6px"><div style="font-size:15px;font-weight:800;margin-bottom:6px">Cadastre sua primeira conta</div>' +
        '<div style="font-size:12.5px;color:var(--mut);line-height:1.5">Conta corrente, poupança, investimento, cartão ou dinheiro do cofre ' + cofreNome + '. Depois é só informar o saldo de vez em quando.' +
        (cofre === "pessoal" ? " A conta do BTG pode se atualizar sozinha pelos lançamentos do BTG automático." : "") + "</div></div>";
    } else {
      h += '<div style="background:var(--panel2);border:1px solid var(--bd);border-radius:14px;padding:14px;margin-bottom:10px">' +
        '<div style="font-size:11px;color:var(--mut)">Patrimônio líquido · ' + cofreNome + '</div>' +
        '<div style="font-size:28px;font-weight:800;font-family:ui-monospace,monospace;margin:4px 0 10px;color:' + (d.liquido < 0 ? "var(--neg)" : "var(--ink)") + '">' + moeda(d.liquido) + "</div>" +
        '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;font-size:11px;color:var(--mut)">' +
        "<div>Contas<br><b style=\"font-size:13px;color:var(--ink)\">" + moeda(d.ativos) + "</b></div>" +
        "<div>Faturas<br><b style=\"font-size:13px;color:var(--neg)\">" + (d.faturas ? "− " + brl0(d.faturas) : brl0(0)) + "</b></div>" +
        "<div>Dívidas<br><b style=\"font-size:13px;color:var(--neg)\">" + (d.dividas_restantes ? "− " + brl0(d.dividas_restantes) : brl0(0)) + "</b></div></div>";
      if (d.serie && d.serie.length >= 2) {
        var mx = Math.max.apply(null, d.serie.map(function (p) { return Math.abs(p.liquido); })) || 1;
        h += '<div style="display:flex;align-items:flex-end;gap:6px;height:64px;margin-top:12px">' + d.serie.map(function (p, i) {
          var alt = Math.max(4, Math.round(Math.abs(p.liquido) / mx * 48));
          var cor = p.liquido < 0 ? "var(--neg)" : (i === d.serie.length - 1 ? "var(--a1)" : "var(--bd)");
          return '<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:3px"><div title="' + moeda(p.liquido) + '" style="width:100%;height:' + alt + 'px;border-radius:5px 5px 2px 2px;background:' + cor + '"></div><span style="font-size:9.5px;color:var(--mut)">' + MESAB[+p.mes.slice(5, 7) - 1] + "</span></div>";
        }).join("") + "</div>";
      } else {
        h += '<div style="font-size:10.5px;color:var(--mut);margin-top:10px">O gráfico de evolução aparece a partir do segundo mês (uma foto por dia, às 23h55).</div>';
      }
      h += comparacao(d.serie);
      h += "</div>";
      if (d.avisos && d.avisos.length) h += d.avisos.map(function (a) { return '<div style="font-size:11.5px;color:var(--warn);margin:0 0 6px">⚠️ ' + esc(a) + "</div>"; }).join("");
      h += d.contas.map(function (c) {
        var info = c.saldo_tipo === "tesouro" ? "Estimado: " + esc(c.tesouro.tipo) + " " + c.tesouro.vencimento.slice(0, 4) + ", " + qtdTxt(c.tesouro.quantidade) + " × " + brl2(c.tesouro.pu) + " (resgate de " + ddmm(c.tesouro.pu_data) + ", antes do IR)"
          : c.saldo_tipo === "b3" ? "Calculado: " + esc(c.b3.ticker) + ", " + qtdTxt(c.b3.quantidade) + " × " + brl2(c.b3.preco) + " (fechamento B3 de " + ddmm(c.b3.preco_data) + ")"
          : c.b3 ? esc(c.b3.ticker) + " sem cotação ainda"
          : c.tesouro ? "Título " + esc(c.tesouro.tipo) + " " + c.tesouro.vencimento.slice(0, 4) + " sem preço ainda"
          : c.saldo_tipo === "estimado" ? "Estimado: saldo de " + ddmm(c.base_data) + " + lançamentos do BTG"
          : c.saldo_tipo === "informado" ? (c.tipo === "cartao" ? "Fatura em aberto, informada em " : "Informado em ") + ddmm(c.base_data)
          : "Sem saldo informado";
        var val = c.saldo == null ? "—" : (c.tipo === "cartao" ? "− " + brl0(c.saldo) : moeda(c.saldo));
        var corv = c.saldo == null ? "var(--mut)" : (c.tipo === "cartao" || c.saldo < 0 ? "var(--neg)" : "var(--ink)");
        return '<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--bd)">' +
          '<div style="flex:1;min-width:0"><b style="font-size:13.5px">' + esc(c.emoji ? c.emoji + " " : "") + esc(c.nome) + "</b>" +
          '<div style="font-size:11px;color:var(--mut);margin-top:2px">' + esc(nomeTipo(c.tipo)) + (c.banco ? " · " + esc(c.banco) : "") + "<br>" + info + "</div></div>" +
          '<b style="font-family:ui-monospace,monospace;font-size:13.5px;color:' + corv + '">' + val + "</b>" +
          '<div style="display:flex;flex-direction:column;gap:4px">' + (c.tesouro || c.b3 ? "" : '<button class="gbtn" data-saldo="' + c.id + '" style="padding:7px 10px;flex:0">Saldo</button>') +
          '<button class="gbtn" data-edit="' + c.id + '" style="padding:7px 10px;flex:0">Editar</button></div></div>';
      }).join("");
    }
    h += '<button class="gbtn save2" id="patNova" style="width:100%;margin-top:12px">＋ Adicionar conta</button>';
    body.innerHTML = h;
    body.querySelector("#patNova").onclick = function () { formConta(null); };
    body.querySelectorAll("[data-saldo]").forEach(function (b) { b.onclick = function () { formSaldo(conta(b.dataset.saldo)); }; });
    body.querySelectorAll("[data-edit]").forEach(function (b) { b.onclick = function () { formConta(conta(b.dataset.edit)); }; });
  }
  // Fase 4.3: o patrimônio ao lado do CDI e do IPCA (fonte: Banco Central, via Indicadores).
  function comparacao(serie) {
    if (!ref || (!ref.cdi_mes && !ref.ipca)) return "";
    var p = function (v) { return Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%"; };
    var M = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
    var h = '<div style="border-top:1px solid var(--bd);margin-top:12px;padding-top:10px;font-size:11.5px;line-height:1.7">';
    if (serie && serie.length >= 2) {
      var a = serie[serie.length - 2], b = serie[serie.length - 1];
      if (Math.abs(a.liquido) >= 1) {
        var v = (b.liquido - a.liquido) / Math.abs(a.liquido) * 100;
        h += "Seu patrimônio: <b style=\"color:" + (v < 0 ? "var(--neg)" : "var(--a1)") + "\">" + (v >= 0 ? "+" : "") + p(v) + "</b> de " + M[+a.mes.slice(5, 7) - 1] + " para " + M[+b.mes.slice(5, 7) - 1] +
          ' <span style="color:var(--mut)">(inclui o que entrou e saiu; não é rendimento)</span><br>';
      }
    }
    var refs = [];
    if (ref.cdi_mes) refs.push("CDI no mês " + p(ref.cdi_mes.pct));
    if (ref.cdi_12m) refs.push("CDI 12 meses " + p(ref.cdi_12m.pct));
    if (ref.ipca) refs.push("IPCA " + M[+ref.ipca.data.slice(5, 7) - 1] + " " + p(ref.ipca.valor));
    if (ref.ipca_12m) refs.push("IPCA 12 meses " + p(ref.ipca_12m.valor));
    h += '<span style="color:var(--mut)">Referência: ' + refs.join(" · ") + " · fonte Banco Central</span></div>";
    return h;
  }

  function conta(id) { return dados.contas.find(function (c) { return c.id === id; }); }

  async function carregarTitulos() {
    if (titulos) return titulos;
    try { var t = await rpc("tesouro_resumo", {}); titulos = t.titulos || []; } catch (e) { titulos = []; }
    return titulos;
  }

  async function formConta(c) {
    var ed = !!c;
    var lista = await carregarTitulos();
    var atual = ed && c.tesouro ? c.tesouro.tipo + "|" + c.tesouro.vencimento : "";
    var opts = lista.map(function (t) { return { v: t.tipo + "|" + t.vencimento, l: t.tipo.replace(/^Tesouro /, "") + " " + t.vencimento.slice(0, 4) }; });
    if (atual && !opts.some(function (o) { return o.v === atual; })) opts.unshift({ v: atual, l: c.tesouro.tipo.replace(/^Tesouro /, "") + " " + c.tesouro.vencimento.slice(0, 4) });
    body.innerHTML = '<div style="font-weight:800;margin-bottom:8px">' + (ed ? "Editar conta" : "Nova conta") + "</div>" +
      '<div class="field">Nome</div><input class="inp" id="pfNome" maxlength="40" placeholder="Ex.: BTG, Nubank, Poupança" value="' + esc(ed ? c.nome : "") + '">' +
      '<div class="field">Tipo</div><select class="inp" id="pfTipo">' + TIPOS.map(function (t) { return '<option value="' + t[0] + '"' + (ed && c.tipo === t[0] ? " selected" : "") + ">" + t[1] + "</option>"; }).join("") + "</select>" +
      '<div class="field">Banco (opcional)</div><input class="inp" id="pfBanco" maxlength="40" value="' + esc(ed ? c.banco || "" : "") + '">' +
      '<div id="pfTes" style="display:none"><div class="field">Título do Tesouro Direto (opcional)</div><select class="inp" id="pfTit"><option value="">Nenhum: informo o saldo</option>' +
      opts.map(function (o) { return '<option value="' + esc(o.v) + '"' + (o.v === atual ? " selected" : "") + ">" + esc(o.l) + "</option>"; }).join("") + "</select>" +
      '<div id="pfQtdBox"><div class="field">Quantidade de títulos</div><input class="inp" id="pfQtd" inputmode="decimal" placeholder="Ex.: 1,25" value="' + (ed && c.tesouro ? String(c.tesouro.quantidade).replace(".", ",") : "") + '">' +
      '<div style="font-size:11px;color:var(--mut);margin-top:4px">O valor vira quantidade × preço de resgate do dia (fonte: Tesouro Transparente), antes do IR e da custódia.</div></div></div>' +
      '<div id="pfB3" style="display:none"><div class="field">Ação, FII ou ETF da B3 (opcional)</div>' +
      '<div style="display:flex;gap:8px"><input class="inp" id="pfTk" maxlength="12" placeholder="Código: ITSA4" autocomplete="off" style="flex:1;text-transform:uppercase" value="' + esc(ed && c.b3 ? c.b3.ticker : "") + '">' +
      '<input class="inp" id="pfCotas" inputmode="decimal" placeholder="Cotas" style="flex:1" value="' + (ed && c.b3 ? String(c.b3.quantidade).replace(".", ",") : "") + '"></div>' +
      '<div style="font-size:11px;color:var(--mut);margin-top:4px">O valor vira cotas × fechamento do último pregão (fonte: B3), sem custos de venda nem IR. O código também entra em Minhas ações.</div></div>' +
      '<label id="pfBtgBox" style="display:flex;gap:8px;align-items:flex-start;font-size:12px;margin:12px 0 4px;cursor:pointer"><input type="checkbox" id="pfBtg"' + (ed && c.origem_auto === "btg" ? " checked" : "") + ' style="margin-top:2px">' +
      "<span>É a conta do BTG automático<br><small style=\"color:var(--mut)\">O saldo se atualiza com as entradas e saídas que o BTG automático lança" + (cofre === "pessoal" ? "" : " (o BTG automático lança no cofre Pessoal)") + ".</small></span></label>" +
      '<div class="rowbtn"><button class="gbtn" id="pfCancel">Cancelar</button><button class="gbtn save2" id="pfSave">Salvar</button></div>' +
      (ed ? '<button class="gbtn" id="pfArq" style="width:100%;margin-top:10px;color:var(--neg)">Arquivar conta</button>' : "");
    body.querySelector("#pfCancel").onclick = desenhar;
    var tipoSel = body.querySelector("#pfTipo"), titSel = body.querySelector("#pfTit"), tkInp = body.querySelector("#pfTk");
    function ajustar() {
      var inv = tipoSel.value === "investimento";
      body.querySelector("#pfTes").style.display = inv && opts.length ? "" : "none";
      body.querySelector("#pfQtdBox").style.display = titSel.value ? "" : "none";
      body.querySelector("#pfB3").style.display = inv && !titSel.value ? "" : "none";
      var comTit = inv && (!!titSel.value || !!tkInp.value.trim());
      body.querySelector("#pfBtgBox").style.display = comTit ? "none" : "";
      if (comTit) body.querySelector("#pfBtg").checked = false;
    }
    tipoSel.onchange = ajustar; titSel.onchange = ajustar; tkInp.oninput = ajustar; ajustar();
    body.querySelector("#pfSave").onclick = async function () {
      var nome = body.querySelector("#pfNome").value.trim();
      if (!nome) { toast("Dê um nome para a conta"); return; }
      var tes = null;
      if (tipoSel.value === "investimento" && titSel.value) {
        var q = num(body.querySelector("#pfQtd").value);
        if (q == null || q <= 0) { toast("Informe a quantidade de títulos"); return; }
        var partes = titSel.value.split("|");
        tes = { tipo: partes[0], vencimento: partes[1], quantidade: q };
      }
      var b3 = null;
      if (tipoSel.value === "investimento" && !tes && tkInp.value.trim()) {
        var cq = num(body.querySelector("#pfCotas").value);
        if (cq == null || cq <= 0) { toast("Informe quantas cotas você tem"); return; }
        b3 = { ticker: tkInp.value.trim().toUpperCase(), quantidade: cq };
      }
      var btn = this; btn.disabled = true; btn.textContent = "Salvando…";
      try {
        var p = { nome: nome, tipo: tipoSel.value, banco: body.querySelector("#pfBanco").value, btg: body.querySelector("#pfBtg").checked, tesouro: tes, b3: b3 };
        if (ed) p.id = c.id;
        var id = await rpc("conta_salvar", { p_cofre: cofre, p_conta: p });
        toast(ed ? "✅ Conta atualizada" : "✅ Conta criada");
        dados = await rpc("patrimonio_resumo", { p_cofre: cofre });
        if (!ed && !tes && !b3) formSaldo(conta(id)); else desenhar();
        if (b3 && window.RFNwatchHome) window.RFNwatchHome.reload();
      } catch (e) { btn.disabled = false; btn.textContent = "Salvar"; toast("⚠️ " + e.message); }
    };
    if (ed) body.querySelector("#pfArq").onclick = async function () {
      if (!confirm("Arquivar " + c.nome + "? Ela sai da lista e do total; o histórico de saldos fica guardado.")) return;
      try { await rpc("conta_arquivar", { p_conta: c.id }); toast("Conta arquivada"); abrir(); }
      catch (e) { toast("⚠️ " + e.message); }
    };
  }

  function formSaldo(c) {
    if (!c) { desenhar(); return; }
    var cartao = c.tipo === "cartao";
    body.innerHTML = '<div style="font-weight:800;margin-bottom:4px">' + esc(c.nome) + "</div>" +
      '<div style="font-size:11.5px;color:var(--mut);margin-bottom:6px">' + (cartao ? "Quanto está a fatura em aberto?" : "Qual é o saldo desta conta?") +
      (c.origem_auto === "btg" ? " Depois desta data, o app soma sozinho os lançamentos do BTG automático." : "") + "</div>" +
      '<div class="field">' + (cartao ? "Fatura em aberto" : "Saldo") + '</div><input class="inp" id="psVal" inputmode="decimal" placeholder="R$ 0,00" value="' + (c.base_valor != null && c.base_data === hoje() ? String(c.base_valor).replace(".", ",") : "") + '">' +
      '<div class="field">Data</div><input class="inp" id="psData" type="date" max="' + hoje() + '" value="' + hoje() + '">' +
      '<div class="rowbtn"><button class="gbtn" id="psCancel">Agora não</button><button class="gbtn save2" id="psSave">Salvar saldo</button></div>';
    body.querySelector("#psCancel").onclick = desenhar;
    body.querySelector("#psVal").focus();
    body.querySelector("#psSave").onclick = async function () {
      var v = num(body.querySelector("#psVal").value);
      if (v == null) { toast("Digite um valor"); return; }
      if (cartao && v < 0) { toast("Fatura é um valor positivo"); return; }
      var btn = this; btn.disabled = true; btn.textContent = "Salvando…";
      try {
        await rpc("saldo_informar", { p_conta: c.id, p_valor: v, p_data: body.querySelector("#psData").value || hoje() });
        toast("✅ Saldo salvo");
        dados = await rpc("patrimonio_resumo", { p_cofre: cofre });
        desenhar();
      } catch (e) { btn.disabled = false; btn.textContent = "Salvar saldo"; toast("⚠️ " + e.message); }
    };
  }

  window.RFNpat = { open: abrir };
})();
