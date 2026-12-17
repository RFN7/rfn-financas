// Pergunte ao RFN (Fase 5.3): a pergunta digitada no "🤖 Assistente RFN" vai para a IA, que consulta só as
// ferramentas somente leitura do cofre (edge function `assistente`, action "pergunta"). Cada número da resposta
// é conferido no servidor contra as consultas; se não conferir, o painel mostra só os dados das consultas.
// Os botões rápidos (Meus gastos, Caixinhas, Saldo, Maior gasto) continuam locais, grátis e instantâneos.
// Histórico: só neste aparelho (localStorage, últimas 20 por cofre). O servidor não guarda pergunta nem resposta.
// Fase 5.4: respostas sobre documentos oficiais (CVM, B3 Fundos.NET, atas do Copom) trazem os links dos documentos
// (abrem no site oficial, em nova aba) e o aviso "conteúdo educacional".
// Usa do painel: SB, cofre, RFN, addBub. Expõe window.RFNpergunte.
(function () {
  "use strict";
  var send = document.getElementById("sendBtn"), input = document.getElementById("msg"), chat = document.getElementById("chat");
  if (!send || !input || !chat) return;
  chat.style.maxHeight = "340px";
  input.placeholder = "Pergunte sobre gastos, contas, ações, Copom…";
  input.maxLength = 500;

  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var NOME = { resumo_do_mes: "Resumo do mês", gastos_por_categoria: "Gastos por categoria", maiores_gastos: "Maiores gastos", contas_do_mes: "Contas do mês", caixinhas: "Caixinhas", patrimonio: "Patrimônio", indicadores: "Indicadores", tesouro_direto: "Tesouro Direto", acoes_e_fundos: "Watchlist", buscar_documentos: "Documentos oficiais", documentos_recentes: "Documentos oficiais" };
  var OFICIAL = /^https:\/\/(www\.rad\.cvm\.gov\.br|fnet\.bmfbovespa\.com\.br|www\.bcb\.gov\.br)\//;
  var ABRIR = { patrimonio: function () { window.RFNpat && RFNpat.open(); }, indicadores: function () { window.RFNind && RFNind.open(); }, acoes_e_fundos: function () { window.RFNwatch && RFNwatch.open(); }, contas_do_mes: function () { typeof openContas === "function" && openContas(); } };
  var dma = function (d) { return typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : ""; };
  var chave = function () { return "rfn.pergunte." + (typeof cofre === "undefined" ? "x" : cofre); };

  function bolha(html, quem) {
    var b = document.createElement("div");
    b.className = "bub " + (quem === "me" ? "me" : "aim");
    b.innerHTML = html;
    chat.appendChild(b); chat.scrollTop = chat.scrollHeight;
    return b;
  }

  function rodape(r) {
    var fs = (r.fontes || []).map(function (f) {
      var d = dma(f.data);
      return '<a href="#" data-f="' + esc(f.ferramenta) + '" title="' + esc(f.fonte || "") + '" style="color:inherit">' + esc(NOME[f.ferramenta] || f.ferramenta) + (d ? " (" + d + ")" : "") + "</a>";
    });
    var ds = (r.documentos || []).filter(function (d) { return OFICIAL.test(d.link || ""); }).map(function (d) {
      var dt = dma(d.data);
      return '<a href="' + esc(d.link) + '" target="_blank" rel="noopener noreferrer" style="color:inherit">📄 ' + esc(d.titulo) + (dt ? " (" + dt + ")" : "") + "</a>";
    });
    return '<div style="font-size:10px;color:var(--mut);margin-top:6px;line-height:1.5">' +
      (r.validado ? "✓ números conferidos" : "⚠️ resposta da IA descartada") +
      (fs.length ? " · Fonte: " + fs.join(", ") : "") +
      (ds.length ? "<br>Documentos consultados:<br>" + ds.join("<br>") : "") +
      (r.aviso ? "<br><i>" + esc(r.aviso) + "</i>" : "") + "</div>";
  }

  // Quando a resposta da IA não confere, mostra os números das consultas, sem texto da IA.
  function dadosCrus(dados) {
    var linhas = [];
    (dados || []).forEach(function (d) {
      var s = d.saida || {}, campos = [];
      Object.keys(s).forEach(function (k) {
        var v = s[k];
        if (["ok", "fonte", "data", "cofre", "hoje"].indexOf(k) >= 0) return;
        if (typeof v === "number") campos.push(esc(k.replace(/_brl$/, " (R$)").replace(/_/g, " ")) + ": <b>" + v.toLocaleString("pt-BR") + "</b>");
      });
      if (campos.length) linhas.push("<b>" + esc(NOME[d.ferramenta] || d.ferramenta) + "</b><br>" + campos.join("<br>"));
    });
    return linhas.length ? linhas.join("<br><br>") : "Não consegui uma resposta conferida. Tente perguntar de outro jeito.";
  }

  function render(r) {
    if (r.validado) return esc(r.texto).replace(/\n/g, "<br>") + rodape(r);
    return '<div style="font-size:11px;margin-bottom:6px">Não consegui conferir todos os números da resposta. Estes são os dados das consultas:</div>' + dadosCrus(r.dados) + rodape(r);
  }

  function ligarFontes(b) {
    b.querySelectorAll("a[data-f]").forEach(function (a) {
      a.onclick = function (ev) { ev.preventDefault(); var f = ABRIR[a.dataset.f]; if (f) f(); };
    });
  }

  function historico() { try { return JSON.parse(localStorage.getItem(chave()) || "[]"); } catch (e) { return []; } }
  function guardar(q, r) {
    var h = historico(); h.push({ q: q, r: r, em: Date.now() });
    try { localStorage.setItem(chave(), JSON.stringify(h.slice(-20))); } catch (e) { /* sem espaço: segue sem histórico */ }
  }

  var ocupado = false;
  async function perguntar(q) {
    if (ocupado) return;
    ocupado = true; send.disabled = true;
    bolha(esc(q), "me");
    var esp = bolha("Consultando seus dados…", "ai");
    try {
      var resp = await RFN.fetch(SB + "/functions/v1/assistente", { method: "POST", body: JSON.stringify({ action: "pergunta", cofre: cofre, pergunta: q }) });
      var r = await resp.json();
      if (!resp.ok || !r.ok) {
        esp.innerHTML = r.codigo === "teto" ? "Limite de gasto do assistente neste mês atingido. Os botões rápidos acima continuam funcionando."
          : esc(r.error || "O assistente não respondeu. Tente de novo em instantes.");
        return;
      }
      esp.innerHTML = render(r); ligarFontes(esp);
      guardar(q, { validado: r.validado, texto: r.texto, fontes: r.fontes, documentos: r.documentos, aviso: r.aviso, dados: r.validado ? undefined : r.dados });
    } catch (e) {
      esp.textContent = "Sem conexão com o assistente. Tente de novo.";
    } finally {
      ocupado = false; send.disabled = false; chat.scrollTop = chat.scrollHeight;
    }
  }

  send.onclick = function () {
    var v = input.value.trim();
    if (!v) return;
    input.value = "";
    perguntar(v);
  };

  // Mostra as últimas perguntas deste aparelho ao abrir o painel.
  var mostrouHist = false;
  function mostrarHistorico() {
    if (mostrouHist) return; mostrouHist = true;
    historico().slice(-3).forEach(function (h) { bolha(esc(h.q), "me"); ligarFontes(bolha(render(h.r), "ai")); });
  }
  mostrarHistorico();

  // Fase 5.5: resumo escrito do mês (📤 Relatório do mês). A IA escreve só com os números do relatório e o servidor
  // confere cada um. Fica guardado só nesta aba (sessionStorage) enquanto os números não mudam; o servidor não guarda.
  async function resumoMes(numeros) {
    var k = "rfn.resumo." + (typeof cofre === "undefined" ? "x" : cofre) + "." + numeros;
    try { var c = sessionStorage.getItem(k); if (c) return JSON.parse(c); } catch (e) {}
    var resp = await RFN.fetch(SB + "/functions/v1/assistente", { method: "POST", body: JSON.stringify({ action: "resumo", cofre: cofre }) });
    var r = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !r.ok) throw new Error(r.error || "não foi possível escrever o resumo agora");
    var c0 = (r.cofres || [])[0] || null;
    var out = { texto: c0 && c0.validado ? c0.texto : null, vazio: !!(c0 && c0.vazio), nome_mes: r.nome_mes || "" };
    try { sessionStorage.setItem(k, JSON.stringify(out)); } catch (e) {}
    return out;
  }

  window.RFNpergunte = {
    perguntar: perguntar,
    resumoMes: resumoMes,
    limparHistorico: function () { localStorage.removeItem(chave()); }
  };
})();
