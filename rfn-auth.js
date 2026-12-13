/* rfn-auth.js: login do RFN Finanças (Supabase Auth, link mágico ou código por e-mail).
 *
 * Sem dependências: fala direto com a API REST do Supabase Auth (GoTrue).
 * Uso nas páginas:
 *   <script src="rfn-auth.js"></script>
 *   RFN.ready().then(load);                       // mostra a tela de login se não houver sessão
 *   RFN.fetch(url, {method:"POST", body:...});    // injeta apikey + Authorization: Bearer <token do usuário>
 *
 * A sessão fica no localStorage deste aparelho e é renovada automaticamente (refresh token).
 * A chave anon abaixo é pública por design: quem protege os dados é o RLS + as funções.
 */
(function () {
  var SB = "https://lckyrmhlrvuprkbqapez.supabase.co";
  var ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imxja3lybWhscnZ1cHJrYnFhcGV6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ0MTg3NDEsImV4cCI6MjA5OTk5NDc0MX0.Mou5NqTynvHPj5g1C2DT_lx8PyZ-353JBSL0K80bJK4";
  var LS = "rfn.auth.v1";
  var refreshing = null;

  function now() { return Math.floor(Date.now() / 1000); }
  function load() { try { return JSON.parse(localStorage.getItem(LS) || "null"); } catch (e) { return null; } }
  function save(s) { try { if (s) localStorage.setItem(LS, JSON.stringify(s)); else localStorage.removeItem(LS); } catch (e) {} }
  function jwtExp(t) { try { return JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp || 0; } catch (e) { return 0; } }
  function store(access, refresh, email) {
    var s = { access_token: access, refresh_token: refresh, expires_at: jwtExp(access), email: email || (load() || {}).email || "" };
    save(s); return s;
  }

  async function gotrue(path, body) {
    var r = await fetch(SB + "/auth/v1/" + path, {
      method: "POST",
      headers: { apikey: ANON, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    var d = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(d.msg || d.error_description || d.message || ("auth " + r.status));
    return d;
  }

  // Volta do link mágico: a URL chega com #access_token=...&refresh_token=...
  function captureFromUrl() {
    var h = location.hash || "";
    if (h.indexOf("access_token=") < 0 && h.indexOf("error") < 0) return null;
    var p = new URLSearchParams(h.slice(1));
    history.replaceState(null, "", location.pathname + location.search);
    if (p.get("error")) return { error: p.get("error_description") || p.get("error") };
    return store(p.get("access_token"), p.get("refresh_token"));
  }

  async function refresh(s) {
    if (refreshing) return refreshing;
    refreshing = (async function () {
      try {
        var d = await gotrue("token?grant_type=refresh_token", { refresh_token: s.refresh_token });
        return store(d.access_token, d.refresh_token, d.user && d.user.email);
      } catch (e) { save(null); return null; }
      finally { refreshing = null; }
    })();
    return refreshing;
  }

  async function token() {
    var s = load();
    if (!s || !s.access_token) return null;
    if (s.expires_at - now() < 90) { s = await refresh(s); if (!s) return null; }
    return s.access_token;
  }

  async function authHeaders(extra) {
    var t = await token();
    if (!t) { showLogin(); throw new Error("sessão expirada"); }
    return Object.assign({ apikey: ANON, Authorization: "Bearer " + t, "Content-Type": "application/json" }, extra || {});
  }

  async function rfnFetch(url, opts) {
    opts = opts || {};
    opts.headers = await authHeaders(opts.headers);
    var r = await fetch(url, opts);
    if (r.status === 401) { save(null); showLogin(); }
    return r;
  }

  /* ---------- tela de login (identidade RFN: dark + vermelho) ---------- */
  var readyResolve = null;
  function showLogin(initialMsg) {
    if (document.getElementById("rfn-login")) return;
    var last = (load() || {}).email || localStorage.getItem("rfn.auth.email") || "";
    var d = document.createElement("div");
    d.id = "rfn-login";
    d.innerHTML =
      '<style>#rfn-login{position:fixed;inset:0;z-index:99999;background:#050608;color:#F2F4F8;display:grid;place-items:center;font-family:"Space Grotesk",system-ui,-apple-system,sans-serif;padding:24px}' +
      '#rfn-login .bx{width:100%;max-width:360px;text-align:center}' +
      '#rfn-login .lg{width:64px;height:64px;margin:0 auto 14px;border-radius:18px;background:linear-gradient(135deg,#FF3B3B,#8a0f0f);display:grid;place-items:center;font-weight:800;font-size:18px;box-shadow:0 0 32px rgba(255,59,59,.35)}' +
      '#rfn-login h2{margin:0 0 4px;font-size:20px}#rfn-login p{margin:0 0 18px;color:#8b93a1;font-size:13px;line-height:1.5}' +
      '#rfn-login input{width:100%;box-sizing:border-box;background:#121419;border:1px solid #262B34;border-radius:12px;padding:14px;color:#F2F4F8;font-size:15px;outline:0;margin-bottom:10px;text-align:center}' +
      '#rfn-login input:focus{border-color:#FF3B3B}' +
      '#rfn-login button{width:100%;border:0;border-radius:12px;padding:14px;font-weight:800;font-size:15px;background:#FF3B3B;color:#fff;cursor:pointer}' +
      '#rfn-login button.gh{background:none;color:#8b93a1;font-weight:600;font-size:12.5px;text-decoration:underline;padding:10px}' +
      '#rfn-login button:disabled{opacity:.5}#rfn-login .m{min-height:20px;font-size:13px;margin-top:12px}#rfn-login .ok{color:#25E39B}#rfn-login .er{color:#FF6B6B}' +
      '#rfn-login .code{display:none}#rfn-login .code input{letter-spacing:8px;font-family:"JetBrains Mono",ui-monospace,monospace;font-size:22px}</style>' +
      '<div class="bx"><div class="lg">RFN</div><h2>Entrar no RFN Finanças</h2>' +
      '<p>Enviamos um link de acesso para o seu e-mail.<br>Sem senha.</p>' +
      '<div class="em"><input id="rl-email" type="email" autocomplete="email" inputmode="email" placeholder="seu@email.com">' +
      '<button id="rl-send">Enviar link de acesso</button></div>' +
      '<div class="code"><p id="rl-sent"></p><input id="rl-code" inputmode="numeric" maxlength="10" placeholder="código">' +
      '<button id="rl-verify">Entrar com o código</button><button class="gh" id="rl-back">Usar outro e-mail / reenviar</button></div>' +
      '<div class="m" id="rl-msg"></div></div>';
    document.body.appendChild(d);
    var $ = function (id) { return document.getElementById(id); };
    var em = $("rl-email"); em.value = last;
    function msg(t, cls) { $("rl-msg").textContent = t || ""; $("rl-msg").className = "m " + (cls || ""); }
    if (initialMsg) msg(initialMsg, "er");

    $("rl-send").onclick = async function () {
      var email = em.value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg("Digite um e-mail válido.", "er"); return; }
      var last = +localStorage.getItem("rfn.auth.sentAt") || 0;
      if (Date.now() - last < 60000) { msg("Link já enviado. Veja o e-mail mais recente (aguarde 1 min para pedir outro).", "er"); return; }
      localStorage.setItem("rfn.auth.sentAt", String(Date.now()));
      this.disabled = true; msg("Enviando…");
      try {
        await gotrue("otp?redirect_to=" + encodeURIComponent(location.origin + location.pathname), { email: email, create_user: true });
        localStorage.setItem("rfn.auth.email", email);
        d.querySelector(".em").style.display = "none"; d.querySelector(".code").style.display = "block";
        $("rl-sent").innerHTML = "Link enviado para <b>" + email.replace(/</g, "&lt;") + "</b>.<br>Abra o e-mail <b>mais recente</b> (\"Your sign-in link\") <b>neste aparelho</b> e toque em <b>Sign in</b>.<br>Links antigos não funcionam.";
        msg("");
      } catch (e) { localStorage.removeItem("rfn.auth.sentAt"); msg("Não consegui enviar: " + e.message, "er"); }
      this.disabled = false;
    };
    $("rl-verify").onclick = async function () {
      var email = em.value.trim().toLowerCase(), code = $("rl-code").value.trim();
      if (!code) { msg("Digite o código do e-mail.", "er"); return; }
      this.disabled = true; msg("Verificando…");
      try {
        var r = await gotrue("verify", { type: "email", email: email, token: code });
        store(r.access_token, r.refresh_token, email); finish();
      } catch (e) { msg("Código inválido ou expirado.", "er"); }
      this.disabled = false;
    };
    $("rl-back").onclick = function () { d.querySelector(".code").style.display = "none"; d.querySelector(".em").style.display = "block"; msg(""); };
  }
  function finish() {
    var el = document.getElementById("rfn-login"); if (el) el.remove();
    if (readyResolve) { var r = readyResolve; readyResolve = null; r(); }
  }

  function ready() {
    return new Promise(async function (resolve) {
      var cap = captureFromUrl();
      var t = await token();
      if (t) { resolve(); return; }
      readyResolve = resolve;
      var start = function () { showLogin(cap && cap.error ? ("Link inválido ou expirado. Peça outro.") : ""); };
      if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
    });
  }

  async function logout() {
    var t = await token().catch(function () { return null; });
    if (t) { try { await fetch(SB + "/auth/v1/logout", { method: "POST", headers: { apikey: ANON, Authorization: "Bearer " + t } }); } catch (e) {} }
    save(null); location.reload();
  }

  window.RFN = Object.assign(window.RFN || {}, {
    SB: SB, ANON: ANON, ready: ready, fetch: rfnFetch, authHeaders: authHeaders, token: token, logout: logout,
    email: function () { return (load() || {}).email || ""; }
  });
})();
