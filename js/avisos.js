// Avisos por e-mail (Fase 3.5, ADR 0003): configuração dentro de Ferramentas > Contas a vencer.
// Lê/grava com avisos_config_ler / avisos_config_salvar (só o dono altera) e mostra a prévia de hoje
// pela Edge Function `avisos` (action "previa", não registra nada). Quem envia o e-mail é o Apps Script, 1×/dia.
// Usa do painel: SB, cofre, RFN, brl0, toast.
(function () {
  "use strict";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };

  async function rpc(fn, args) {
    var r = await RFN.fetch(SB + "/rest/v1/rpc/" + fn, { method: "POST", body: JSON.stringify(args) });
    var t = await r.text();
    if (!r.ok) { var m = ""; try { m = JSON.parse(t).message || ""; } catch (e) {} throw new Error(/so o dono/.test(m) ? "Só o dono do cofre muda os avisos." : (m || "HTTP " + r.status)); }
    return t ? JSON.parse(t) : null;
  }

  function linhaItem(i) {
    if (i.tipo === "coleta") return "⚠️ " + esc(i.texto);
    if (i.tipo === "mercado") return "📈 " + esc(i.texto);
    if (i.tipo === "meta") return "🎯 " + esc(i.nome) + ": " + i.pct + "% do limite (" + brl0(i.valor) + ")";
    var q = i.dias === 0 ? "vence hoje" : i.dias === 1 ? "vence amanhã" : "vence em " + i.dias + " dias";
    return "🧾 " + esc(i.nome) + " · " + brl0(i.valor) + " · " + q;
  }

  async function montar(bd) {
    var box = document.createElement("div");
    box.style.cssText = "margin-top:16px;padding-top:14px;border-top:1px solid var(--bd)";
    box.innerHTML = '<div style="font-weight:800;font-size:13px;margin-bottom:6px">🔔 Avisos por e-mail</div><div style="font-size:12px;color:var(--mut)">Carregando…</div>';
    bd.appendChild(box);
    var c;
    try { c = await rpc("avisos_config_ler", { p_cofre: cofre }); }
    catch (e) { box.lastChild.textContent = "Não consegui carregar os avisos."; return; }
    var dis = c.pode_editar ? "" : " disabled";
    var opts = [0, 1, 2, 3, 5, 7, 10, 15].map(function (d) { return '<option value="' + d + '"' + (d === c.dias_antes ? " selected" : "") + ">" + (d === 0 ? "No dia" : d + (d === 1 ? " dia antes" : " dias antes")) + "</option>"; }).join("");
    box.innerHTML = '<div style="font-weight:800;font-size:13px;margin-bottom:4px">🔔 Avisos por e-mail</div>' +
      '<div style="font-size:11.5px;color:var(--mut);line-height:1.5;margin-bottom:8px">Um e-mail por dia, às 8h, no seu Gmail, só quando houver algo. Cada aviso sai uma vez por mês e some quando você marca a conta como paga.</div>' +
      '<label style="display:flex;gap:8px;align-items:center;font-size:13px;margin:6px 0"><input type="checkbox" id="avLig"' + (c.ligado ? " checked" : "") + dis + "> Avisar neste cofre</label>" +
      '<div class="field">Quando</div><select class="inp" id="avDias"' + dis + ">" + opts + "</select>" +
      '<label style="display:flex;gap:8px;align-items:center;font-size:12.5px;margin:10px 0 4px"><input type="checkbox" id="avContas"' + (c.contas ? " checked" : "") + dis + "> Contas do mês a vencer</label>" +
      '<label style="display:flex;gap:8px;align-items:center;font-size:12.5px;margin:4px 0"><input type="checkbox" id="avMetas"' + (c.metas ? " checked" : "") + dis + "> Limite de categoria perto de estourar (Orçamento)</label>" +
      '<label style="display:flex;gap:8px;align-items:center;font-size:12.5px;margin:4px 0"><input type="checkbox" id="avMerc"' + (c.mercado ? " checked" : "") + dis + "> Alertas de mercado (criados na Watchlist)</label>" +
      (c.pode_editar ? '<div class="rowbtn"><button class="gbtn" id="avPrev">Ver prévia de hoje</button><button class="gbtn save2" id="avSave">Salvar avisos</button></div>'
                     : '<div style="font-size:11px;color:var(--mut);margin-top:8px">Só o dono do cofre altera os avisos.</div>') +
      '<div id="avOut" style="font-size:12px;line-height:1.7;margin-top:10px"></div>';
    if (!c.pode_editar) return;
    var out = box.querySelector("#avOut");
    box.querySelector("#avSave").onclick = async function () {
      var b = this; b.disabled = true; b.textContent = "Salvando…";
      try {
        await rpc("avisos_config_salvar", { p_cofre: cofre, p_cfg: {
          ligado: box.querySelector("#avLig").checked, dias_antes: +box.querySelector("#avDias").value,
          contas: box.querySelector("#avContas").checked, metas: box.querySelector("#avMetas").checked, mercado: box.querySelector("#avMerc").checked } });
        toast(box.querySelector("#avLig").checked ? "✅ Avisos ligados" : "Avisos desligados neste cofre");
      } catch (e) { toast("⚠️ " + e.message); }
      b.disabled = false; b.textContent = "Salvar avisos";
    };
    box.querySelector("#avPrev").onclick = async function () {
      out.textContent = "Montando a prévia…";
      try {
        var r = await RFN.fetch(SB + "/functions/v1/avisos", { method: "POST", body: JSON.stringify({ action: "previa" }) });
        var d = await r.json();
        if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
        out.innerHTML = d.itens.length
          ? '<b>O e-mail de hoje teria (todos os cofres com aviso ligado, já salvos):</b><br>' + d.itens.map(function (i) { return (i.tipo === "coleta" ? "" : i.cofre === "casa" ? "🏠 " : "👤 ") + linhaItem(i); }).join("<br>")
          : '<span style="color:var(--mut)">Nada para avisar hoje com os avisos salvos. Sem itens, nenhum e-mail é enviado.</span>';
      } catch (e) { out.textContent = "⚠️ Não consegui montar a prévia: " + e.message; }
    };
  }

  window.RFNavisos = { montar: montar };
})();
