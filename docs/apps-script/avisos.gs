// RFN Finanças · avisos de vencimento, alertas de mercado, coletas com problema, movimentações de ontem e lançamentos a revisar por e-mail (Fases 3.5, 4.7, 4.8; 16/12/2026).
// Fase 5.5 (17/12/2026): no dia 1º, um e-mail a mais com o resumo escrito do mês que fechou (rfnResumoMensal).
// Arquivo "avisos.gs" do Apps Script que já lê os e-mails do BTG ("Projeto sem título").
// Precisa da propriedade do script RFN_AVISOS_TOKEN (token de dispositivo com escopo avisos:*;
// o valor fica no Chaves do Mac como "RFN token Apps Script Avisos", nunca neste arquivo).
// Gatilho: rfnAvisosDiario, todo dia entre 8h e 9h (instale uma vez com instalarGatilhoAvisos).
// O script só lê a lista e manda um e-mail para o próprio dono; não paga nem marca nada.

var RFN_AVISOS_URL = 'https://lckyrmhlrvuprkbqapez.supabase.co/functions/v1/avisos';

function rfnAvisosChamar_(action) {
  var tok = PropertiesService.getScriptProperties().getProperty('RFN_AVISOS_TOKEN');
  if (!tok) throw new Error('Falta a propriedade do script RFN_AVISOS_TOKEN');
  var r = UrlFetchApp.fetch(RFN_AVISOS_URL, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-rfn-device': tok }, payload: JSON.stringify({ action: action })
  });
  if (r.getResponseCode() !== 200) throw new Error('avisos ' + action + ': HTTP ' + r.getResponseCode() + ' ' + r.getContentText());
  return JSON.parse(r.getContentText());
}

function rfnAvisosDiario() {
  try { rfnResumoMensal(); } catch (e) { console.error('resumo do mês: ' + e); } // dia 1º; não impede os avisos
  // 1) prévia (não registra) → 2) envia o e-mail → 3) só então registra, para não perder aviso se o envio falhar
  var d = rfnAvisosChamar_('previa');
  if (!d.itens || !d.itens.length) return;
  var brl = function (v) { return 'R$ ' + Number(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var linhas = d.itens.map(function (i) {
    if (i.tipo === 'coleta') return '<li>⚠️ ' + esc(i.texto) + '</li>';
    var cofre = i.cofre === 'casa' ? '🏠 Casa' : '👤 Pessoal';
    if (i.tipo === 'mercado') return '<li>' + cofre + ' · 📈 ' + esc(i.texto) + '</li>';
    if (i.tipo === 'movimentos') return '<li>' + cofre + ' · 💸 ' + esc(i.texto) + '</li>';
    if (i.tipo === 'revisar') return '<li>' + cofre + ' · 🔎 <b>' + esc(i.texto) + '</b></li>';
    if (!i.vence) return '<li>' + cofre + ' · ' + esc(i.texto || i.nome || '') + '</li>';
    if (i.tipo === 'meta') return '<li>' + cofre + ' · 🎯 <b>' + esc(i.nome) + '</b>: ' + i.pct + '% do limite do mês (' + brl(i.valor) + ')</li>';
    var q = i.dias === 0 ? 'vence <b>hoje</b>' : i.dias === 1 ? 'vence <b>amanhã</b>' : 'vence em ' + i.dias + ' dias (' + i.vence.slice(8, 10) + '/' + i.vence.slice(5, 7) + ')';
    return '<li>' + cofre + ' · 🧾 <b>' + esc(i.nome) + '</b> · ' + brl(i.valor) + ' · ' + q + '</li>';
  });
  var n = d.itens.length;
  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(),
    subject: 'RFN Finanças: ' + n + (n === 1 ? ' aviso' : ' avisos') + ' para hoje',
    htmlBody: '<p>Olá! Seus avisos de hoje:</p><ul>' + linhas.join('') + '</ul>' +
      '<p><a href="https://rfn7.github.io/rfn-financas/painel.html">Abrir o painel</a> para marcar como pago.</p>' +
      '<p style="color:#888;font-size:12px">Contas e limites avisam uma vez por mês. Alertas de mercado (📈) descrevem só o fato e a regra que você criou; não são recomendação de compra ou venda. ⚠️ indica uma coleta automática com problema: os números dela ficam parados na última data. 💸 resume o que entrou e saiu ontem; 🔎 conta os lançamentos que pedem sua conferência. Para mudar ou desligar: Ferramentas › Contas a vencer › Avisos por e-mail.</p>'
  });
  rfnAvisosChamar_('pendentes');
}

// Fase 5.5: resumo escrito do mês anterior, só no dia 1º e uma vez por mês. A IA escreve no servidor e cada número é
// conferido lá; o que não passa não vai no e-mail. Nada é gravado: só lê e manda para o próprio dono.
function rfnResumoMensal(forcar) {
  var tz = 'America/Sao_Paulo';
  if (!forcar && Utilities.formatDate(new Date(), tz, 'd') !== '1') return;
  var props = PropertiesService.getScriptProperties();
  var r = rfnAvisosChamar_('resumo_mensal');
  if (!r.ok || !r.cofres || !r.cofres.length) return;
  if (!forcar && props.getProperty('RFN_RESUMO_ENVIADO') === r.mes) return;
  MailApp.sendEmail({ to: Session.getEffectiveUser().getEmail(), subject: 'RFN Finanças: resumo de ' + r.nome_mes, htmlBody: rfnResumoHtml_(r) });
  if (!forcar) props.setProperty('RFN_RESUMO_ENVIADO', r.mes);
}

function rfnResumoHtml_(r) {
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var blocos = r.cofres.map(function (c) {
    var nome = c.cofre === 'casa' ? '🏠 Casa' : c.cofre === 'pessoal' ? '👤 Pessoal' : esc(c.cofre);
    var txt = c.texto ? esc(c.texto) : '<i>O resumo escrito não passou na conferência dos números; veja o Relatório do mês no painel.</i>';
    return '<h3 style="margin:18px 0 6px">' + nome + '</h3><p style="margin:0;line-height:1.6">' + txt + '</p>';
  });
  return '<p>Olá! Este é o resumo de <b>' + esc(r.nome_mes) + '</b>:</p>' + blocos.join('') +
    '<p style="margin-top:18px"><a href="https://rfn7.github.io/rfn-financas/painel.html">Abrir o painel</a> para ver os números completos.</p>' +
    '<p style="color:#888;font-size:12px">Escrito pela IA a partir dos números do app; cada número foi conferido automaticamente antes do envio. Conteúdo educacional, não é recomendação de investimento.</p>';
}

function instalarGatilhoAvisos() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'rfnAvisosDiario') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('rfnAvisosDiario').timeBased().everyDays(1).atHour(8).inTimezone('America/Sao_Paulo').create();
}
