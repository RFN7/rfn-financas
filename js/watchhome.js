// Tela principal: o card "Caixinhas — progresso" passa a mostrar a Watchlist do cofre (preço de fechamento da B3,
// variação do dia, o alerta de preço e, desde a 4.5b, quantas cotas o cofre tem e quanto valem). As caixinhas continuam no card "🐷 Minhas caixinhas" logo abaixo.
// Se a Watchlist estiver vazia ou der erro, o card volta a ser o de caixinhas, como antes.
// Dados: watchlist_listar e alertas_listar (security invoker; só membros do cofre). Usa do painel: SB, cofre, RFN.
(function () {
  "use strict";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var brl = function (v) { return v == null ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); };
  var pct = function (v) { return v == null ? "" : (v > 0 ? "+" : "") + Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%"; };
  var cor = function (v) { return v == null ? "var(--mut)" : v < 0 ? "var(--neg)" : "var(--a1)"; };
  var ALVO = { preco_abaixo: "abaixo de ", preco_acima: "acima de ", queda_dia: "queda de ", alta_dia: "alta de " };

  var bars = document.getElementById("cbars");
  if (!bars) return;
  var card = bars.closest(".card");
  var titulo = card.querySelector(".ct");
  var tituloOriginal = titulo.innerHTML;
  var box = document.createElement("div");
  box.id = "whBody";
  box.style.display = "none";
  card.appendChild(box);

  function mostrarCaixinhas() {
    titulo.innerHTML = tituloOriginal; titulo.style.cursor = ""; titulo.onclick = null;
    box.style.display = "none"; bars.style.display = "";
  }

  async function rpc(fn, args) {
    var r = await RFN.fetch(SB + "/rest/v1/rpc/" + fn, { method: "POST", body: JSON.stringify(args) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  function alvo(a) {
    var t = ALVO[a.tipo]; if (!t) return "";
    return t + (a.tipo.indexOf("preco_") === 0 ? brl(a.valor) : String(a.valor).replace(".", ",") + "%");
  }

  var carregadoEm = 0, cofreCarregado = null, rodando = false;
  async function carregar(forcar) {
    var c = typeof cofre === "undefined" ? null : cofre;
    if (rodando || (!forcar && c === cofreCarregado && Date.now() - carregadoEm < 300000)) return;
    rodando = true;
    try {
      var res = await Promise.all([
        rpc("watchlist_listar", { p_cofre: c }),
        rpc("alertas_listar", { p_cofre: c }).catch(function () { return { itens: [] }; })
      ]);
      var w = res[0], al = (res[1] && res[1].itens) || [];
      cofreCarregado = c; carregadoEm = Date.now();
      if (!w || !w.itens || !w.itens.length) { mostrarCaixinhas(); return; }
      var porTk = {};
      al.forEach(function (a) { if (a.ticker && a.ativo !== false) (porTk[a.ticker] = porTk[a.ticker] || []).push(alvo(a)); });
      titulo.innerHTML = '📈 Minhas ações <span class="dots" style="font-size:11px">ver tudo ›</span>';
      titulo.style.cursor = "pointer";
      titulo.onclick = function () { if (window.RFNwatch) window.RFNwatch.open(); };
      box.innerHTML = w.itens.map(function (x) {
        var alvos = (porTk[x.ticker] || []).filter(Boolean);
        return '<div style="display:flex;align-items:center;gap:10px;padding:7px 0;border-top:1px solid var(--bd)">' +
          '<div style="flex:1;min-width:0"><b style="font-size:13px">' + esc(x.ticker) + "</b>" +
          '<div style="font-size:10.5px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
          (x.quantidade != null ? '<span style="color:var(--ink)">' + Number(x.quantidade).toLocaleString("pt-BR", { maximumFractionDigits: 4 }) + " cotas · " + brl(x.posicao) + "</span>" + (alvos.length ? " · " : "") : "") +
          (alvos.length ? "🔔 avisa " + esc(alvos.join(" · ")) : (x.quantidade != null ? "" : esc(x.nome || ""))) + "</div></div>" +
          '<div style="text-align:right;font-family:ui-monospace,monospace"><b style="font-size:13px">' + brl(x.fechamento) + "</b>" +
          '<div style="font-size:11px;color:' + cor(x.var_dia_pct) + '">' + (x.var_dia_pct == null ? "—" : pct(x.var_dia_pct) + ' <span style="color:var(--mut)">dia</span>') + "</div></div></div>";
      }).join("") +
        '<div style="font-size:10px;color:var(--mut);text-align:center;margin-top:6px">Fechamento da B3' +
        (w.ultimo_pregao ? " de " + w.ultimo_pregao.slice(8, 10) + "/" + w.ultimo_pregao.slice(5, 7) : "") + ", não é tempo real.</div>";
      bars.style.display = "none"; box.style.display = "";
    } catch (e) {
      mostrarCaixinhas();
    } finally { rodando = false; }
  }

  var original = window.render;
  if (typeof original === "function") {
    window.render = function () { var r = original.apply(this, arguments); try { carregar(false); } catch (_) {} return r; };
  }
  // Ao fechar a Watchlist (onde se adiciona ou remove ativo e alerta), atualiza o card.
  var sheet = document.getElementById("watchSheet");
  if (sheet) new MutationObserver(function () { if (!sheet.classList.contains("show")) carregar(true); }).observe(sheet, { attributes: true, attributeFilter: ["class"] });
  window.RFNwatchHome = { reload: function () { return carregar(true); } };
})();
