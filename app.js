/* BristonPlay Servidor — painel do administrador e dos revendedores (sem dependências) */
(function () {
  "use strict";
  var C = window.SRV_CONFIG;
  var S = { session: null, me: null, route: "", cache: {} };

  // ============================================================ utilidades
  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function h(html) { var d = document.createElement("div"); d.innerHTML = html.trim(); return d.firstChild; }
  function fmtDate(iso, withTime) {
    if (!iso) return "—";
    var d = new Date(iso), p = function (n) { return (n < 10 ? "0" : "") + n; };
    var s = p(d.getDate()) + "/" + p(d.getMonth() + 1) + "/" + d.getFullYear();
    return withTime ? s + " " + p(d.getHours()) + ":" + p(d.getMinutes()) : s;
  }
  function daysLeft(iso) { return Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000); }
  var toastT;
  function toast(msg, err) {
    var t = $("#toast"); t.textContent = msg; t.className = "show" + (err ? " err" : "");
    clearTimeout(toastT); toastT = setTimeout(function () { t.className = ""; }, err ? 6000 : 3000);
  }
  function copy(text) {
    (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text) : Promise.reject())
      .then(function () { toast("Copiado!"); })
      .catch(function () { var ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); toast("Copiado!"); } catch (e) { /* */ } ta.remove(); });
  }
  function statusTag(l) {
    if (l.status === "disabled") return '<span class="tag bad">Bloqueado</span>';
    if (l.status === "expired") return '<span class="tag bad">Vencido</span>';
    if (l.is_trial) return '<span class="tag warn">Teste</span>';
    var d = daysLeft(l.expires_at);
    return d <= 5 ? '<span class="tag warn">Vence em ' + d + 'd</span>' : '<span class="tag ok">Ativo</span>';
  }
  function debounce(fn, ms) { var t; return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, ms); }; }

  // ============================================================ sessão e API
  function saveSession(s) { S.session = s; try { localStorage.setItem("srv.session", JSON.stringify(s)); } catch (e) { /* */ } }
  function loadSession() { try { return JSON.parse(localStorage.getItem("srv.session") || "null"); } catch (e) { return null; } }
  function authFetch(grant, body) {
    return fetch(C.supabaseUrl + "/auth/v1/token?grant_type=" + grant, {
      method: "POST", headers: { apikey: C.anonKey, "Content-Type": "application/json" }, body: JSON.stringify(body),
    }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error_description || j.msg || j.message || "Falha no login"); return j; }); })
      .then(function (j) { var s = { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in - 60) * 1000 }; saveSession(s); return s; });
  }
  function token() {
    var s = S.session;
    if (!s) return Promise.reject(new Error("login"));
    if (Date.now() < s.exp) return Promise.resolve(s.access);
    return authFetch("refresh_token", { refresh_token: s.refresh }).then(function (n) { return n.access; });
  }
  function api(action, body, raw) {
    return token().then(function (tk) {
      var b = Object.assign({ action: action }, body || {});
      return fetch(C.supabaseUrl + "/functions/v1/srv-api", {
        method: "POST", headers: { apikey: C.anonKey, Authorization: "Bearer " + tk, "Content-Type": "application/json" }, body: JSON.stringify(b),
      });
    }).then(function (r) {
      if (r.status === 401) { logout(); throw new Error("Sessão expirada. Entre novamente."); }
      if (raw && r.ok) return r;
      return r.json().then(function (j) { if (!r.ok || j.error) throw new Error(j.error || ("Erro " + r.status)); return j; });
    });
  }
  function logout() { saveSession(null); try { localStorage.removeItem("srv.session"); } catch (e) { /* */ } S.me = null; render(); }

  // ============================================================ modal
  function modal(title, bodyHtml, buttons, wide) {
    var root = $("#modal-root");
    var bg = h('<div class="modal-bg"><div class="modal' + (wide ? " w" : "") + '"><h3>' + esc(title) + '</h3><div class="mb"></div><div class="foot"></div></div></div>');
    $(".mb", bg).innerHTML = bodyHtml;
    var foot = $(".foot", bg);
    var close = function () { bg.remove(); };
    (buttons || [{ label: "Fechar" }]).forEach(function (b) {
      var el = h('<button class="btn' + (b.primary ? " p" : "") + (b.danger ? " d" : "") + '">' + esc(b.label) + "</button>");
      el.addEventListener("click", function () {
        if (!b.onClick) return close();
        el.disabled = true;
        Promise.resolve(b.onClick(bg)).then(function (keep) { el.disabled = false; if (keep !== true) close(); })
          .catch(function (e) { el.disabled = false; toast(e.message || String(e), true); });
      });
      foot.appendChild(el);
    });
    bg.addEventListener("click", function (e) { if (e.target === bg) close(); });
    root.appendChild(bg);
    var f = $("input,select,textarea", bg); if (f) setTimeout(function () { f.focus(); }, 50);
    return { el: bg, close: close };
  }
  function confirmBox(title, text, okLabel, fn) {
    modal(title, '<p class="muted">' + text + "</p>", [{ label: "Cancelar" }, { label: okLabel || "Confirmar", primary: true, onClick: fn }]);
  }
  function val(el, name) { var f = $('[name="' + name + '"]', el); if (!f) return undefined; return f.type === "checkbox" ? f.checked : f.value.trim(); }

  // ============================================================ login
  function renderLogin() {
    $("#app").innerHTML =
      '<form class="login"><img src="logo.png" alt=""><h1>' + esc(C.brand) + ' Servidor</h1><p>Painel de clientes e revendas</p>' +
      '<label>E-mail</label><input name="email" type="email" autocomplete="username" required>' +
      '<label>Senha</label><input name="password" type="password" autocomplete="current-password" required>' +
      '<div style="margin-top:16px"><button class="btn p" style="width:100%">Entrar</button></div></form>';
    $(".login").addEventListener("submit", function (e) {
      e.preventDefault();
      var btn = $("button", e.target); btn.disabled = true;
      authFetch("password", { email: val(e.target, "email"), password: $('[name="password"]', e.target).value })
        .then(loadMe).then(function () { location.hash = "#inicio"; render(); })
        .catch(function (er) { btn.disabled = false; toast(/invalid/i.test(er.message) ? "E-mail ou senha incorretos" : er.message, true); });
    });
  }
  function loadMe() { return api("me").then(function (m) { S.me = m; return m; }); }

  // ============================================================ estrutura
  var APP_URL = "https://bristonplay-debug.github.io/bristonplay-servidor/BristonPlay-1.1.3.apk";
  var IC = {
    dash: '<path d="M12 4a9 9 0 0 0-9 9c0 2.4.9 4.6 2.5 6.2h13A9 9 0 0 0 12 4zm1 10.7a1.7 1.7 0 1 1-2.2-1.6L14.5 7l-1.5 7.7z"/>',
    info: '<path d="M4 5h16v14H4zM6 8v3h5V8zm7 0v1h5V8zm0 2v1h5v-1zm-7 3v1h12v-1zm0 2v1h12v-1z"/>',
    bell: '<path d="M3 10v4h3l6 4V6L6 10zm13.5 2a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/>',
    play: '<path d="M7 4v16l13-8z"/>',
    test: '<path d="M10 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm0 10c1.2 0 2.3.1 3.3.4A6 6 0 0 0 13 20H2v-2c0-2.7 5.3-4 8-4zm7 0a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm-.6 1.5V18.5l2.4 1.4.6-1-1.8-1.1v-2.3z"/>',
    user: '<path d="M10 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm0 10c2.7 0 8 1.3 8 4v2H2v-2c0-2.7 5.3-4 8-4zm6.3-5.8 1.4 1.4 3.9-3.9 1 1-4.9 4.9-2.4-2.4z"/>',
    users: '<path d="M9 5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zm7.5 1a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM9 13.5c2.7 0 7 1.3 7 3.8V20H2v-2.7c0-2.5 4.3-3.8 7-3.8zm7.6.1c2.4.3 5.4 1.4 5.4 3.7V20h-4.5v-2.7c0-1.5-.3-2.7-.9-3.7z"/>',
    add: '<path d="M10 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm0 10c2.7 0 8 1.3 8 4v2H2v-2c0-2.7 5.3-4 8-4zm8-6h2v2.5h2.5v2H20V15h-2v-2.5h-2.5v-2H18z"/>',
    tv: '<path d="M3 5h18v12H3zm5 14h8v1.5H8z"/>',
    film: '<path d="M4 4h16v16H4zm2 2v2h2V6zm10 0v2h2V6zM6 10v4h12v-4zm0 6v2h2v-2zm10 0v2h2v-2z"/>',
    tag: '<path d="M3 3h8l10 10-8 8L3 11zm4 2.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/>',
    link: '<path d="M10.6 13.4a1 1 0 0 0 1.4 1.4l4.9-4.9a3.5 3.5 0 0 0-5-5L9.5 7.3l1.4 1.4 2.4-2.4a1.5 1.5 0 0 1 2.2 2.2zm2.8-2.8a1 1 0 0 0-1.4-1.4l-4.9 4.9a3.5 3.5 0 0 0 5 5l2.4-2.4-1.4-1.4-2.4 2.4a1.5 1.5 0 0 1-2.2-2.2z"/>',
    gear: '<path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm8.5 3.5-.1-1.2 2-1.6-2-3.4-2.4.9a8 8 0 0 0-2-1.2L15.6 3h-4l-.4 2.5a8 8 0 0 0-2 1.2L6.8 5.8l-2 3.4 2 1.6a8 8 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-.9a8 8 0 0 0 2 1.2l.4 2.5h4l.4-2.5a8 8 0 0 0 2-1.2l2.4.9 2-3.4-2-1.6z"/>',
    key: '<path d="M7 9a5 5 0 1 1 4.6 7H11l-1.5 1.5H8V19H6.5v1.5H3v-3.4l4.4-4.4A5 5 0 0 1 7 9zm5-1.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/>',
  };
  function ico(n) { return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + (IC[n] || "") + "</svg>"; }
  // [rota, nome, ícone] · "Título de seção" · {g: grupo, kids: [[rota, nome]]}
  function navItems(admin) {
    var n = ["Informações", ["inicio", "Dashboard", "dash"], ["info", "Informações", "info"], ["avisos", "Notificações", "bell"], ["novos", "Conteúdo Novo", "play"],
      "Clientes IPTV",
      { g: "Criar Teste", i: "test", kids: [["teste-rapido", "Teste rápido"], ["teste-novo", "Novo teste"], ["testes", "Listar testes"]] },
      { g: "Cliente IPTV", i: "user", kids: [["cliente-novo", "Novo cliente"], ["clientes", "Listar clientes"], ["vencidos", "Vencidos"]] }];
    if (admin) n = n.concat([["revendedores", "Revendedores", "users"], "Conteúdo", ["canais", "Canais", "tv"], ["filmes", "Filmes", "film"], ["series", "Séries", "film"], ["categorias", "Categorias", "tag"],
      "Fornecedor", ["fornecedor", "Listas do fornecedor", "link"], ["estoque", "Estoque de listas", "link"], "Sistema", ["ajustes", "Ajustes", "gear"]]);
    else n = n.concat(["Conta", ["conta", "Minha conta", "key"]]);
    return n;
  }

  function renderShell() {
    var admin = S.me.role === "admin";
    var nav = navItems(admin).map(function (n) {
      if (typeof n === "string") return '<div class="sep">' + esc(n) + "</div>";
      if (n.g) return '<div class="grp"><a href="#" class="gh">' + ico(n.i) + "<span>" + esc(n.g) + '</span><i class="chev">‹</i></a><div class="kids">' +
        n.kids.map(function (k) { return '<a href="#' + k[0] + '" data-r="' + k[0] + '"><span class="dot"></span>' + esc(k[1]) + "</a>"; }).join("") + "</div></div>";
      return '<a href="#' + n[0] + '" data-r="' + n[0] + '">' + ico(n[2]) + "<span>" + esc(n[1]) + "</span>" + (n[0] === "avisos" ? '<b class="nb" hidden></b>' : "") + "</a>";
    }).join("");
    $("#app").innerHTML =
      '<div class="shell"><div class="veil"></div><aside class="side"><div class="brand"><img src="logo.png" alt=""><div><b>' + esc((S.me.settings && S.me.settings.server_name) || C.brand) +
      '</b><small>' + (admin ? "Administrador" : "Revendedor") + '</small></div></div><div class="hello">Bem-vindo, <b>' + esc(S.me.name || S.me.email) + '</b></div><nav class="nav">' + nav + '</nav>' +
      '<div class="who"><a href="#" class="out">Sair</a></div></aside>' +
      '<div class="col"><header class="topbar"><button class="tb-btn tg" aria-label="Menu">☰</button><button class="btn p tq">Teste Rápido</button><span class="sp"></span>' +
      (admin ? '<span class="pill">Administrador</span>' : '<span class="pill">Créditos: <b class="cr">' + (S.me.credits || 0) + "</b></span>") +
      '</header><main class="main"></main></div></div>';
    $(".out").addEventListener("click", function (e) { e.preventDefault(); logout(); });
    $(".tg").addEventListener("click", function () {
      if (window.innerWidth <= 820) $(".shell").classList.toggle("open"); else $(".shell").classList.toggle("mini");
    });
    $(".veil").addEventListener("click", function () { $(".shell").classList.remove("open"); });
    $(".tq").addEventListener("click", quickTest);
    $$(".gh").forEach(function (g) { g.addEventListener("click", function (e) { e.preventDefault(); g.parentNode.classList.toggle("on"); }); });
    loadStats().catch(function () { /* */ });
  }
  function page(title, actionsHtml) {
    var m = $(".main");
    m.innerHTML = '<div class="top"><div class="ttl"><h2>' + esc(title) + '</h2><div class="crumb"><a href="#inicio">Início</a> / ' + esc(title) + "</div></div>" + (actionsHtml || "") + '</div><div class="pg"></div>';
    return $(".pg", m);
  }
  function refreshCredits() {
    loadStats().catch(function () { /* */ });
    if (S.me.role === "admin") return Promise.resolve();
    return api("me").then(function (m) { S.me = m; var c = $(".cr"); if (c) c.textContent = m.credits; });
  }
  /** números do painel (guardados para o dashboard e o contador de notificações) */
  function loadStats() {
    return api("stats").then(function (s) { S.stats = s; var b = $(".nb"); if (b) { var n = avisos(s).filter(function (a) { return a.t !== "ok"; }).length; b.textContent = n; b.hidden = !n; } return s; });
  }
  function avisos(s) {
    var out = [], admin = S.me.role === "admin";
    if (admin) {
      var free = s.accounts_total - s.accounts_used;
      if (!s.accounts_total) out.push({ t: "bad", h: "Nenhum acesso do fornecedor", p: 'Cadastre uma lista em <a href="#fornecedor">Listas do fornecedor</a> para poder criar clientes e testes.' });
      else if (free <= 0) out.push({ t: "bad", h: "Acessos do fornecedor esgotados", p: "Todos os " + s.accounts_total + " acessos estão em uso. Novos clientes e testes vão falhar até você cadastrar mais." });
      else if (free <= Math.max(2, s.accounts_total * 0.1)) out.push({ t: "warn", h: "Poucos acessos livres", p: "Restam só " + free + " de " + s.accounts_total + " acessos livres do fornecedor." });
    } else if ((S.me.credits || 0) < 3) out.push({ t: "warn", h: "Poucos créditos", p: "Você tem " + (S.me.credits || 0) + " crédito(s). Fale com o administrador para recarregar." });
    var ex = s.expiring || [];
    if (ex.length) out.push({ t: "warn", h: ex.length + " cliente(s) vencendo em até 7 dias", p: 'Renove antes de vencer para o cliente não ficar sem sinal. <a href="#inicio">Ver lista</a>' });
    if (s.expired) out.push({ t: "info", h: s.expired + " cliente(s) vencido(s)", p: 'Ofereça a renovação. <a href="#vencidos">Ver vencidos</a>' });
    var nv = s.novos || {}, nn = (nv.movies || []).filter(rec).length + (nv.series || []).filter(rec).length;
    if (nn) out.push({ t: "info", h: nn + " título(s) novo(s) nos últimos 7 dias", p: 'Avise seus clientes. <a href="#novos">Ver conteúdo novo</a>' });
    if (!out.length) out.push({ t: "ok", h: "Tudo certo por aqui", p: "Nenhum aviso no momento." });
    return out;
  }
  function rec(x) { return x.created_at && Date.now() - new Date(x.created_at).getTime() < 7 * 86400000; }
  /** cria um teste com as opções padrão em um clique */
  function quickTest() {
    var defH = Math.min(4, Math.max(1, +S.me.settings.trial_hours || 4));
    confirmBox("Teste rápido", "Criar um teste grátis de <b>" + defH + (defH === 1 ? " hora" : " horas") + "</b>, 1 tela, com usuário e senha automáticos?", "Criar teste", function () {
      return api("lines.create", { trial: true, trial_hours: defH, max_connections: 1, allow_adult: true, notes: "" }).then(function (r) {
        refreshCredits(); showAccess(r.line, "Teste criado");
        if (S.route === "testes" || S.route === "clientes") ROUTES[S.route]();
      });
    });
  }

  // ============================================================ dashboard
  function viewInicio() {
    var admin = S.me.role === "admin";
    var pg = page("Dashboard", '<a class="btn" href="#clientes">Meus clientes</a>');
    pg.innerHTML = '<div class="empty">Carregando…</div>';
    loadStats().then(function (s) {
      var html = "";
      avisos(s).filter(function (a) { return a.t === "bad"; }).forEach(function (a) { html += '<div class="alert bad"><b>' + a.h + "</b> — " + a.p + "</div>"; });
      var big = [["total", "Total de clientes", "users", "c1", "clientes"], ["active", "Clientes ativos", "user", "c2", "clientes"],
        ["trials", "Testes ativos", "test", "c3", "testes"], ["new30", "Novos clientes (30 dias)", "add", "c4", "clientes"]];
      html += '<div class="stats">' + big.map(function (c) {
        return '<a class="stat" href="#' + c[4] + '"><span class="si ' + c[3] + '">' + ico(c[2]) + '</span><span><span class="sl">' + c[1] + '</span><b class="sn">' + esc(s[c[0]] == null ? 0 : s[c[0]]) + "</b></span></a>";
      }).join("") + "</div>";
      var small = [["expired", "Vencidos"]];
      if (admin) { s.accfree = (s.accounts_total - s.accounts_used) + " / " + s.accounts_total; small.push(["accfree", "Acessos livres"], ["resellers", "Revendedores"], ["live", "Canais"], ["movies", "Filmes"], ["series", "Séries"]); }
      else { s.credits = S.me.credits; small.unshift(["credits", "Seus créditos"]); }
      html += '<div class="cards">' + small.map(function (c) { return '<div class="card"><div class="n">' + esc(s[c[0]]) + '</div><div class="l">' + c[1] + "</div></div>"; }).join("") + "</div>";
      var ex = s.expiring || [];
      html += '<div class="box pad0"><div class="bh">Clientes com vencimento próximo <span class="muted small">(7 dias)</span></div><div class="tw flat"><table><thead><tr><th>Usuário</th><th>Vencimento</th>' + (admin ? "<th>Revendedor</th>" : "") + "<th>Ações</th></tr></thead><tbody>" +
        (ex.length ? ex.map(function (l) {
          var d = daysLeft(l.expires_at);
          return '<tr><td class="mono">' + esc(l.username) + "</td><td>" + fmtDate(l.expires_at, true) + ' <span class="tag ' + (d <= 2 ? "bad" : "warn") + '">' + (d <= 1 ? "amanhã" : d + " dias") + "</span></td>" + (admin ? "<td>" + esc(l.reseller_name) + "</td>" : "") +
            '<td><a class="btn s" href="#clientes" data-q="' + esc(l.username) + '">Renovar</a></td></tr>';
        }).join("") : '<tr><td colspan="4" class="empty">Nenhum cliente próximo do vencimento</td></tr>') + "</tbody></table></div></div>";
      html += novosHtml(s.novos, 6);
      pg.innerHTML = html;
      $$("[data-q]", pg).forEach(function (a) { a.addEventListener("click", function () { S.prefQ = a.getAttribute("data-q"); }); });
    }).catch(function (e) { pg.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }
  function novosHtml(nv, max) {
    nv = nv || {};
    var sec = function (title, rows, img, vert) {
      if (!rows || !rows.length) return "";
      return '<div class="box"><div class="bh">' + title + (max ? ' <a class="small" href="#novos">ver tudo</a>' : "") + '</div><div class="posters' + (vert ? "" : " h") + '">' + rows.slice(0, max || 99).map(function (x) {
        var im = x[img] ? '<img loading="lazy" src="' + esc(x[img]) + '" alt="" onerror="this.remove()">' : "";
        return '<div class="pst"><div class="pi">' + im + "</div><b>" + esc(x.name) + "</b>" + '<small class="muted">' + (x.year ? esc(x.year) + " · " : "") + (rec(x) ? '<span class="new">NOVO</span>' : fmtDate(x.created_at)) + "</small></div>";
      }).join("") + "</div></div>";
    };
    var h = sec("Filmes adicionados", nv.movies, "logo", true) + sec("Séries adicionadas", nv.series, "cover", true) + (max ? "" : sec("Canais adicionados", nv.live, "logo", false));
    return h || (max ? "" : '<div class="empty">Nenhum conteúdo cadastrado ainda.</div>');
  }
  function viewNovos() {
    var pg = page("Conteúdo Novo");
    pg.innerHTML = '<div class="empty">Carregando…</div>';
    loadStats().then(function (s) { pg.innerHTML = '<p class="muted small" style="margin-top:0">Os últimos títulos que entraram no servidor. Use para avisar seus clientes das novidades.</p>' + novosHtml(s.novos, 0); })
      .catch(function (e) { pg.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }
  function viewAvisos() {
    var pg = page("Notificações");
    pg.innerHTML = '<div class="empty">Carregando…</div>';
    loadStats().then(function (s) {
      pg.innerHTML = avisos(s).map(function (a) { return '<div class="note ' + a.t + '">' + ico(a.t === "ok" ? "user" : "bell") + "<div><b>" + a.h + "</b><p>" + a.p + "</p></div></div>"; }).join("");
    }).catch(function (e) { pg.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
  }
  function viewInfo() {
    var pg = page("Informações");
    var srv = (S.me.server || "").replace(/\/+$/, ""), name = (S.me.settings && S.me.settings.server_name) || C.brand;
    var plans = (S.me.settings.credit_plans || []);
    pg.innerHTML =
      '<div class="box"><div class="bh">Dados do servidor</div><label>Nome</label><div class="copy"><input readonly value="' + esc(name) + '"></div>' +
      (srv && S.me.role === "admin" ? '<label>Servidor (Xtream Codes)</label><div class="copy"><input readonly value="' + esc(srv) + '"><button class="btn s" data-copy="' + esc(srv) + '">Copiar</button></div>' +
        '<label>Formato do link M3U</label><div class="copy"><input readonly value="' + esc(srv + "/get.php?username=USUARIO&password=SENHA&type=m3u_plus&output=ts") + '"></div>' : "") +
      '<p class="muted small">Os dados certos de cada cliente aparecem no botão <b>Dados</b> da lista de clientes.</p></div>' +
      '<div class="box"><div class="bh">Como o cliente usa</div><ol class="steps">' +
      '<li><b>App BristonPlay</b> (TV Box, celular, Fire Stick, TV Android): instale o app, anote o <b>MAC</b> e a <b>chave</b> que aparecem na tela e envie para ativar.</li>' +
      '<li><b>IPTV Smarters, XCIPTV e parecidos</b>: escolha "Xtream Codes" e use o <b>servidor</b>, <b>usuário</b> e <b>senha</b> do cliente.</li>' +
      '<li><b>Apps que aceitam lista</b>: cole o <b>link M3U</b> do cliente.</li></ol>' +
      '<label>Download do app BristonPlay (Android)</label><div class="copy"><input readonly value="' + APP_URL + '"><button class="btn s" data-copy="' + APP_URL + '">Copiar</button></div></div>' +
      (plans.length ? '<div class="box"><div class="bh">Planos</div><div class="tw flat"><table><thead><tr><th>Plano</th>' + (S.me.role === "admin" ? "" : "<th>Créditos por tela</th>") + "</tr></thead><tbody>" +
        plans.map(function (p) { return "<tr><td>" + p.months + (p.months == 1 ? " mês" : " meses") + "</td>" + (S.me.role === "admin" ? "" : "<td>" + p.credits + "</td>") + "</tr>"; }).join("") +
        '</tbody></table></div><p class="muted small">Testes grátis: até ' + (S.me.settings.trial_hours || 4) + " horas, 1 tela.</p></div>" : "");
    $$("[data-copy]", pg).forEach(function (b) { b.addEventListener("click", function () { copy(b.getAttribute("data-copy")); }); });
  }

  // ============================================================ clientes
  function accessHtml(l) {
    var a = l.access;
    var row = function (label, v) { return '<label>' + label + '</label><div class="copy"><input readonly value="' + esc(v) + '"><button class="btn s" data-copy="' + esc(v) + '">Copiar</button></div>'; };
    if (S.me.role !== "admin")
      return '<p><b>Bem-vindo ao BristonPlay!</b></p>' + row("Usuário", a.username) + row("Senha", a.password) + row("Código do aplicativo YWK", "2109") +
        '<p class="muted small">Vencimento: <b>' + fmtDate(l.expires_at, true) + "</b> · Telas: <b>" + (l.max_connections || 1) + "</b></p>";
    return row("Usuário", a.username) + row("Senha", a.password) + row("Servidor (Xtream)", a.server) + row("Link M3U", a.m3u) +
      '<p class="muted small">Vence em: <b>' + fmtDate(l.expires_at, true) + "</b> · Telas: <b>" + (l.max_connections || 1) + "</b></p>";
  }
  function waText(l) {
    var a = l.access, name = (S.me.settings && S.me.settings.server_name) || C.brand;
    if (S.me.role !== "admin")
      return "*Bem-vindo ao BristonPlay!*\n\nUsuário: " + a.username + "\nSenha: " + a.password + "\nCódigo do aplicativo YWK: 2109\n\nVencimento: " + fmtDate(l.expires_at, true) + "\nTelas: " + (l.max_connections || 1);
    return "*" + name + "*\n\nUsuário: " + a.username + "\nSenha: " + a.password + "\nServidor: " + a.server +
      "\n\nLink M3U:\n" + a.m3u + "\n\nVencimento: " + fmtDate(l.expires_at, true) + "\nTelas: " + (l.max_connections || 1);
  }
  function showAccess(l, title) {
    var m = modal(title || "Dados do cliente", accessHtml(l), [
      { label: "Copiar tudo", onClick: function () { copy(waText(l)); return true; } },
      { label: "Enviar no WhatsApp", onClick: function () { window.open("https://wa.me/?text=" + encodeURIComponent(waText(l)), "_blank"); return true; } },
      { label: "Fechar", primary: true },
    ]);
    $$("[data-copy]", m.el).forEach(function (b) { b.addEventListener("click", function () { copy(b.getAttribute("data-copy")); }); });
  }
  function plansOptions() {
    return (S.me.settings.credit_plans || []).map(function (p) {
      return '<option value="' + p.months + '">' + p.months + (p.months == 1 ? " mês" : " meses") + (S.me.role === "admin" ? "" : " — " + p.credits + " crédito(s) por tela") + "</option>";
    }).join("");
  }

  /** Mostra o custo em créditos (plano x telas) para revendedores */
  function bindCost(el) {
    if (S.me.role === "admin") return;
    var ms = $('[name="months"]', el), cs = $('[name="max_connections"]', el); if (!ms || !cs) return;
    var out = document.createElement("p"); out.className = "muted small"; ms.parentNode.insertBefore(out, cs.nextSibling);
    function upd() {
      var p = (S.me.settings.credit_plans || []).filter(function (x) { return String(x.months) === ms.value; })[0];
      var t = p ? p.credits * (+cs.value || 1) : 0;
      out.innerHTML = "Custo: <b>" + t + " crédito(s)</b>" + (+cs.value > 1 ? " (" + (p ? p.credits : 0) + " x " + cs.value + " telas)" : "");
    }
    ms.addEventListener("change", upd); cs.addEventListener("change", upd); upd();
  }
  function adultSelect(cur) {
    return '<label>Conteúdo</label><select name="allow_adult"><option value="1"' + (cur !== false ? " selected" : "") + '>Lista completa (com adultos)</option><option value="0"' + (cur === false ? " selected" : "") + ">Sem adultos</option></select>";
  }
  function connsSelect(cur, trial) {
    if (trial) return '<label>Conexões (telas)</label><select name="max_connections" disabled><option value="1">1 tela (teste)</option></select>';
    var max = S.me.role === "admin" ? 10 : 2;
    var o = ""; for (var i = 1; i <= max; i++) o += '<option value="' + i + '"' + (i === (cur || 1) ? " selected" : "") + ">" + i + (i === 1 ? " tela" : " telas") + "</option>";
    return '<label>Conexões (telas ao mesmo tempo)</label><select name="max_connections">' + o + "</select>";
  }
  function viewClientes(o) {
    o = o || {};
    var admin = S.me.role === "admin";
    var pg = page(o.title || "Clientes", '<button class="btn" data-a="trial">+ Teste grátis</button><button class="btn p" data-a="new">+ Novo cliente</button>');
    var st = { page: 0, per: 50, q: S.prefQ || "", filter: o.filter || "", reseller_id: "" }; S.prefQ = "";
    pg.innerHTML = '<div class="bar"><input placeholder="Buscar usuário ou observação" class="q"><select class="f"><option value="">Todos</option><option value="active">Ativos</option><option value="trial">Testes</option><option value="expired">Vencidos</option><option value="disabled">Bloqueados</option></select>' +
      (admin ? '<select class="r"><option value="">Todos os donos</option><option value="admin">Administrador</option></select>' : "") +
      '</div><div class="tw"></div><div class="pager"></div>';
    if (admin) api("resellers.list").then(function (r) { $(".r", pg).innerHTML += r.rows.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + "</option>"; }).join(""); });
    function load() {
      $(".tw", pg).innerHTML = '<div class="empty">Carregando…</div>';
      api("lines.list", st).then(function (r) {
        if (!r.rows.length) { $(".tw", pg).innerHTML = '<div class="empty">Nenhum cliente encontrado.</div>'; $(".pager", pg).innerHTML = ""; return; }
        $(".tw", pg).innerHTML = "<table><thead><tr><th>Usuário</th><th>Senha</th><th>Vencimento</th><th>Telas</th><th>Status</th>" + (admin ? "<th>Dono</th>" : "") + "<th>Obs.</th><th></th></tr></thead><tbody>" +
          r.rows.map(function (l, i) {
            return "<tr><td class=mono>" + esc(l.username) + "</td><td class=mono>" + esc(l.password) + "</td><td>" + fmtDate(l.expires_at, true) + "</td><td>" + (l.max_connections || 1) + (l.allow_adult === false ? ' <span class="tag">sem +18</span>' : "") + "</td><td>" + statusTag(l) + "</td>" +
              (admin ? "<td>" + esc(l.reseller_name) + "</td>" : "") + '<td class="small muted">' + esc(l.notes) + '</td><td><div class="acts">' +
              '<button class="btn s" data-i="' + i + '" data-x="dados">Dados</button><button class="btn s" data-i="' + i + '" data-x="renew">Renovar</button>' +
              '<button class="btn s" data-i="' + i + '" data-x="edit">Editar</button></div></td></tr>';
          }).join("") + "</tbody></table>";
        $$("[data-x]", pg).forEach(function (b) { b.addEventListener("click", function () { act(b.getAttribute("data-x"), r.rows[+b.getAttribute("data-i")]); }); });
        var pages = Math.ceil(r.count / st.per);
        $(".pager", pg).innerHTML = r.count + " cliente(s) · página " + (st.page + 1) + " de " + pages +
          ' <button class="btn s pv"' + (st.page ? "" : " disabled") + '>‹</button><button class="btn s nx"' + (st.page + 1 < pages ? "" : " disabled") + ">›</button>";
        $(".pv", pg).addEventListener("click", function () { st.page--; load(); });
        $(".nx", pg).addEventListener("click", function () { st.page++; load(); });
      }).catch(function (e) { $(".tw", pg).innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
    }
    function act(x, l) {
      if (x === "dados") return showAccess(l);
      if (x === "renew") {
        setTimeout(function () { var el = $$(".modal").pop(); if (el) bindCost(el); }, 0);
        return modal("Renovar " + l.username, '<label>Plano</label><select name="months">' + plansOptions() + "</select>" + connsSelect(l.max_connections) + '<p class="muted small">Os meses são somados a partir do vencimento atual (ou de hoje, se já venceu). O custo em créditos é multiplicado pelas telas.</p>',
          [{ label: "Cancelar" }, { label: "Renovar", primary: true, onClick: function (el) {
            return api("lines.renew", { id: l.id, months: +val(el, "months"), max_connections: +val(el, "max_connections") || 1 }).then(function (r) { toast("Renovado até " + fmtDate(r.line.expires_at)); refreshCredits(); load(); });
          } }]);
      }
      if (x === "edit") {
        var m = modal("Editar " + l.username,
          '<label>Observação (nome do cliente, telefone…)</label><input name="notes" value="' + esc(l.notes) + '">' +
          '<label>Nova senha (deixe em branco para manter)</label><input name="password" placeholder="' + esc(l.password) + '">' + connsSelect(l.max_connections, l.is_trial) + adultSelect(l.allow_adult) +
          (admin ? '<label>Vencimento</label><input name="expires_at" type="datetime-local" value="' + toLocalInput(l.expires_at) + '">' : "") +
          '<label style="display:flex;gap:8px;align-items:center;color:var(--text)"><input type="checkbox" class="chk" name="enabled"' + (l.enabled ? " checked" : "") + "> Ativo (desmarque para bloquear)</label>",
          [{ label: "Apagar", danger: true, onClick: function () {
            return new Promise(function (ok) { confirmBox("Apagar cliente", "Apagar " + esc(l.username) + "? Os créditos usados não voltam.", "Apagar", function () {
              return api("lines.delete", { id: l.id }).then(function () { toast("Cliente apagado"); m.close(); load(); ok(true); }); }); });
          } },
          { label: "Cancelar" },
          { label: "Salvar", primary: true, onClick: function (el) {
            var b = { id: l.id, notes: val(el, "notes"), enabled: val(el, "enabled"), max_connections: +val(el, "max_connections") || 1, allow_adult: val(el, "allow_adult") !== "0" };
            if (val(el, "password")) b.password = val(el, "password");
            if (admin && val(el, "expires_at")) b.expires_at = new Date(val(el, "expires_at")).toISOString();
            return api("lines.update", b).then(function () { toast("Salvo"); load(); });
          } }]);
      }
    }
    function create(trial) {
      var defH = Math.min(4, Math.max(1, +S.me.settings.trial_hours || 4));
      var hoursSel = '<label>Duração do teste</label><select name="trial_hours">' + [1, 2, 3, 4].map(function (h) { return '<option value="' + h + '"' + (h === defH ? " selected" : "") + ">" + h + (h === 1 ? " hora" : " horas") + "</option>"; }).join("") + "</select>";
      var body = (trial ? hoursSel : '<label>Plano</label><select name="months">' + plansOptions() + "</select>") +
        connsSelect(1, trial) + adultSelect(true) +
        '<label>Observação (nome do cliente, telefone…)</label><input name="notes">' +
        '<div class="grid2"><div><label>Usuário (opcional)</label><input name="username" placeholder="automático"></div><div><label>Senha (opcional)</label><input name="password" placeholder="automática"></div></div>';
      if (!trial) setTimeout(function () { var el = $$(".modal").pop(); if (el) bindCost(el); }, 0);
      modal(trial ? "Novo teste grátis" : "Novo cliente", body, [{ label: "Cancelar" }, { label: trial ? "Criar teste" : "Criar cliente", primary: true, onClick: function (el) {
        var b = { trial: trial, notes: val(el, "notes"), username: val(el, "username"), password: val(el, "password"), max_connections: trial ? 1 : (+val(el, "max_connections") || 1), allow_adult: val(el, "allow_adult") !== "0" };
        if (!trial) b.months = +val(el, "months"); else b.trial_hours = +val(el, "trial_hours") || defH;
        return api("lines.create", b).then(function (r) { refreshCredits(); load(); showAccess(r.line, trial ? "Teste criado" : "Cliente criado"); });
      } }]);
    }
    $('[data-a="trial"]').addEventListener("click", function () { create(true); });
    $('[data-a="new"]').addEventListener("click", function () { create(false); });
    $(".q", pg).addEventListener("input", debounce(function (e) { st.q = e.target.value; st.page = 0; load(); }, 350));
    $(".f", pg).addEventListener("change", function (e) { st.filter = e.target.value; st.page = 0; load(); });
    if (admin) $(".r", pg).addEventListener("change", function (e) { st.reseller_id = e.target.value; st.page = 0; load(); });
    $(".q", pg).value = st.q; $(".f", pg).value = st.filter;
    load();
    if (o.create) create(o.create === "trial");
  }
  function toLocalInput(iso) {
    var d = new Date(iso), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  // ============================================================ revendedores (admin)
  function viewRevendedores() {
    var pg = page("Revendedores", '<button class="btn p" data-a="new">+ Novo revendedor</button>');
    function load() {
      pg.innerHTML = '<div class="empty">Carregando…</div>';
      api("resellers.list").then(function (r) {
        if (!r.rows.length) { pg.innerHTML = '<div class="empty">Nenhum revendedor ainda.</div>'; return; }
        pg.innerHTML = '<div class="tw"><table><thead><tr><th>Nome</th><th>E-mail</th><th>Créditos</th><th>Clientes ativos</th><th>Status</th><th></th></tr></thead><tbody>' +
          r.rows.map(function (x, i) {
            return "<tr><td>" + esc(x.name) + "</td><td>" + esc(x.email) + "</td><td><b>" + x.credits + "</b></td><td>" + x.active_lines + "</td><td>" +
              (x.enabled ? '<span class="tag ok">Ativo</span>' : '<span class="tag bad">Bloqueado</span>') + '</td><td><div class="acts">' +
              '<button class="btn s" data-i="' + i + '" data-x="cred">Créditos</button><button class="btn s" data-i="' + i + '" data-x="log">Histórico</button>' +
              '<button class="btn s" data-i="' + i + '" data-x="edit">Editar</button></div></td></tr>';
          }).join("") + "</tbody></table></div>" +
          '<p class="muted small">Link do painel para os revendedores: <span class="mono">' + esc(location.origin + location.pathname) + "</span></p>";
        $$("[data-x]", pg).forEach(function (b) { b.addEventListener("click", function () { act(b.getAttribute("data-x"), r.rows[+b.getAttribute("data-i")]); }); });
      }).catch(function (e) { pg.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
    }
    function act(x, r) {
      if (x === "cred") {
        return modal("Créditos de " + r.name, '<p class="muted">Saldo atual: <b>' + r.credits + '</b></p><label>Quantidade (use número negativo para remover)</label><input name="delta" type="number" value="10"><label>Motivo</label><input name="reason" placeholder="Ex.: compra de 10 créditos">',
          [{ label: "Cancelar" }, { label: "Aplicar", primary: true, onClick: function (el) {
            return api("resellers.credits", { id: r.id, delta: +val(el, "delta"), reason: val(el, "reason") }).then(function (j) { toast("Novo saldo: " + j.credits); load(); });
          } }]);
      }
      if (x === "log") {
        return api("resellers.log", { id: r.id }).then(function (j) {
          modal("Histórico de " + r.name, j.rows.length ? '<div class="tw"><table><thead><tr><th>Data</th><th>Créditos</th><th>Motivo</th></tr></thead><tbody>' +
            j.rows.map(function (l) { return "<tr><td>" + fmtDate(l.created_at, true) + "</td><td>" + (l.delta > 0 ? "+" : "") + l.delta + "</td><td>" + esc(l.reason) + "</td></tr>"; }).join("") +
            "</tbody></table></div>" : '<div class="empty">Sem movimentação.</div>', null, true);
        });
      }
      if (x === "edit") {
        var m = modal("Editar " + r.name, '<label>Nome</label><input name="name" value="' + esc(r.name) + '"><label>Nova senha (deixe em branco para manter)</label><input name="password" type="text">' +
          '<label style="display:flex;gap:8px;align-items:center;color:var(--text)"><input type="checkbox" class="chk" name="enabled"' + (r.enabled ? " checked" : "") + "> Ativo</label>",
          [{ label: "Apagar", danger: true, onClick: function () {
            return new Promise(function (ok) { confirmBox("Apagar revendedor", "Apagar " + esc(r.name) + "? Os clientes dele continuam funcionando e passam para o administrador.", "Apagar", function () {
              return api("resellers.delete", { id: r.id }).then(function () { toast("Revendedor apagado"); m.close(); load(); ok(true); }); }); });
          } }, { label: "Cancelar" }, { label: "Salvar", primary: true, onClick: function (el) {
            var b = { id: r.id, name: val(el, "name"), enabled: val(el, "enabled") };
            if (val(el, "password")) b.password = val(el, "password");
            return api("resellers.update", b).then(function () { toast("Salvo"); load(); });
          } }]);
      }
    }
    $('[data-a="new"]').addEventListener("click", function () {
      modal("Novo revendedor", '<label>Nome</label><input name="name"><label>E-mail (login)</label><input name="email" type="email"><label>Senha inicial (mín. 8)</label><input name="password" type="text"><label>Créditos iniciais</label><input name="credits" type="number" value="0">',
        [{ label: "Cancelar" }, { label: "Criar", primary: true, onClick: function (el) {
          return api("resellers.create", { name: val(el, "name"), email: val(el, "email"), password: val(el, "password"), credits: +val(el, "credits") || 0 })
            .then(function () { toast("Revendedor criado"); load(); });
        } }]);
    });
    load();
  }

  // ============================================================ minha conta (revendedor)
  function viewConta() {
    var pg = page("Minha conta");
    pg.innerHTML = '<div class="box"><p>Nome: <b>' + esc(S.me.name) + "</b><br>E-mail: " + esc(S.me.email) + "<br>Créditos: <b>" + S.me.credits + "</b></p>" +
      '<p class="muted small">Para comprar créditos, fale com o administrador.</p></div><div class="box" style="max-width:420px"><b>Trocar senha</b><label>Nova senha (mín. 8)</label><input type="password" name="p1"><label>Repita</label><input type="password" name="p2"><div style="margin-top:12px"><button class="btn p sv">Salvar senha</button></div></div>';
    $(".sv", pg).addEventListener("click", function () {
      var p1 = val(pg, "p1"), p2 = val(pg, "p2");
      if (p1.length < 8) return toast("A senha precisa ter pelo menos 8 caracteres", true);
      if (p1 !== p2) return toast("As senhas não conferem", true);
      token().then(function (tk) {
        return fetch(C.supabaseUrl + "/auth/v1/user", { method: "PUT", headers: { apikey: C.anonKey, Authorization: "Bearer " + tk, "Content-Type": "application/json" }, body: JSON.stringify({ password: p1 }) });
      }).then(function (r) { if (!r.ok) throw new Error("Não foi possível trocar a senha"); toast("Senha alterada"); $$("input", pg).forEach(function (i) { i.value = ""; }); })
        .catch(function (e) { toast(e.message, true); });
    });
  }

  // ============================================================ acessos do fornecedor (admin)
  function viewAcessos() {
    var pg = page("Acessos do fornecedor", '<button class="btn" data-a="bulk">+ Vários de uma vez</button><button class="btn p" data-a="new">+ Novo acesso</button>');
    function load() {
      pg.innerHTML = '<div class="empty">Carregando…</div>';
      api("accounts.list").then(function (r) {
        var html = '<p class="muted small">Cada cliente ativo (ou teste) ocupa uma conexão de um destes acessos. Quando o cliente vence ou é bloqueado, a conexão volta a ficar livre.</p>';
        if (!r.rows.length) { pg.innerHTML = html + '<div class="empty">Nenhum acesso cadastrado.</div>'; return; }
        pg.innerHTML = html + '<div class="tw"><table><thead><tr><th>Nome</th><th>Servidor</th><th>Usuário</th><th>Em uso</th><th>Vence</th><th>Status</th><th></th></tr></thead><tbody>' +
          r.rows.map(function (a, i) {
            var full = a.in_use >= a.max_connections;
            return "<tr><td>" + esc(a.label || "—") + '</td><td class="small mono">' + esc(a.server_url) + '</td><td class="mono">' + esc(a.username) + "</td><td>" +
              '<span class="tag ' + (full ? "warn" : "ok") + '">' + a.in_use + " / " + a.max_connections + "</span></td><td>" + fmtDate(a.expires_at) + "</td><td>" +
              (a.enabled ? '<span class="tag ok">Ativo</span>' : '<span class="tag bad">Desativado</span>') + '</td><td><button class="btn s" data-i="' + i + '">Editar</button></td></tr>';
          }).join("") + "</tbody></table></div>";
        $$("[data-i]", pg).forEach(function (b) { b.addEventListener("click", function () { edit(r.rows[+b.getAttribute("data-i")]); }); });
      }).catch(function (e) { pg.innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
    }
    function edit(a) {
      a = a || { enabled: true, max_connections: 1 };
      setTimeout(function () {
        var su = $('.modal [name="server_url"]'); if (!su) return;
        su.addEventListener("input", function () {
          var L = parseLink(su.value); if (!L) return;
          su.value = L.server; $('.modal [name="username"]').value = L.user; $('.modal [name="password"]').value = L.pass;
          toast("Link lido: endereço, usuário e senha preenchidos");
        });
      }, 0);
      var m = modal(a.id ? "Editar acesso" : "Novo acesso",
        '<label>Nome (para você identificar)</label><input name="label" value="' + esc(a.label) + '">' +
        '<label>Endereço do servidor <b>ou cole o link completo da lista</b> (preenche usuário e senha sozinho)</label><input name="server_url" placeholder="http://servidor.com:80 ou o link da lista M3U" value="' + esc(a.server_url) + '">' +
        '<div class="grid2"><div><label>Usuário</label><input name="username" value="' + esc(a.username) + '"></div><div><label>Senha</label><input name="password" value="' + esc(a.password) + '"></div></div>' +
        '<div class="grid2"><div><label>Conexões (telas)</label><input name="max_connections" type="number" min="1" value="' + (a.max_connections || 1) + '"></div><div><label>Vence em (opcional)</label><input name="expires_at" type="date" value="' + (a.expires_at ? a.expires_at.slice(0, 10) : "") + '"></div></div>' +
        '<label>Observação</label><input name="notes" value="' + esc(a.notes) + '">' +
        '<label style="display:flex;gap:8px;align-items:center;color:var(--text)"><input type="checkbox" class="chk" name="enabled"' + (a.enabled ? " checked" : "") + "> Ativo</label>",
        (a.id ? [{ label: "Apagar", danger: true, onClick: function () {
          return new Promise(function (ok) { confirmBox("Apagar acesso", "Os clientes que usam este acesso passam para outro livre na próxima vez que assistirem.", "Apagar", function () {
            return api("accounts.delete", { id: a.id }).then(function () { m.close(); load(); ok(true); }); }); });
        } }] : []).concat([{ label: "Cancelar" }, { label: "Salvar", primary: true, onClick: function (el) {
          var L = parseLink(val(el, "server_url")), su = L ? L.server : val(el, "server_url"), us = val(el, "username") || (L ? L.user : ""), pw = val(el, "password") || (L ? L.pass : "");
          return api("accounts.save", { row: { id: a.id, label: val(el, "label"), server_url: su, username: us, password: pw,
            max_connections: +val(el, "max_connections") || 1, expires_at: val(el, "expires_at") ? new Date(val(el, "expires_at") + "T23:59:00").toISOString() : null,
            notes: val(el, "notes"), enabled: val(el, "enabled") } }).then(function () { toast("Salvo"); load(); });
        } }]));
    }
    $('[data-a="new"]').addEventListener("click", function () { edit(null); });
    $('[data-a="bulk"]').addEventListener("click", function () {
      modal("Cadastrar vários acessos", '<label>Endereço do servidor (igual para todos)</label><input name="server_url" placeholder="http://servidor.com:8080">' +
        '<label>Acessos — um por linha: <span class="mono">usuario senha</span> (ou cole os links M3U de cada acesso)</label><textarea name="text" style="min-height:160px"></textarea>' +
        '<div class="grid2"><div><label>Conexões por acesso</label><input name="max_connections" type="number" value="1" min="1"></div><div><label>Nome (opcional)</label><input name="label"></div></div>',
        [{ label: "Cancelar" }, { label: "Cadastrar", primary: true, onClick: function (el) {
          var url = val(el, "server_url"), text = $('[name="text"]', el).value;
          text = text.split(/\r?\n/).map(function (ln) { var L = parseLink(ln.trim()); if (!L) return ln; if (!url) url = L.server; return L.user + " " + L.pass; }).join("\n");
          if (!url) { var mm = text.match(/(https?:\/\/[^/\s]+)\/get\.php/i); if (mm) url = mm[1]; }
          return api("accounts.bulk", { server_url: url, text: text, max_connections: +val(el, "max_connections") || 1, label: val(el, "label") })
            .then(function (r) { toast(r.added + " acesso(s) cadastrado(s)"); load(); });
        } }]);
    });
    load();
  }

  // formato do vídeo (inclui YouTube, que abre no player do YouTube dentro do app BristonPlay)
  var YT_RE = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)[\w-]{11}/i;
  function extSelect(cur, live) {
    var opts = live ? [["ts", "TS (padrão)"], ["m3u8", "M3U8 / HLS"], ["youtube", "YouTube"]] : [["mp4", "MP4 (padrão)"], ["mkv", "MKV"], ["avi", "AVI"], ["m3u8", "M3U8 / HLS"], ["youtube", "YouTube"]];
    if (cur && !opts.some(function (o) { return o[0] === cur; })) opts.push([cur, cur.toUpperCase()]);
    return '<select name="ext">' + opts.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === (cur || opts[0][0]) ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select>";
  }
  function fixExt(row) { if (row.custom_url && YT_RE.test(row.custom_url)) row.ext = "youtube"; return row; }
  function ytHint(el) {
    var cu = $('[name="custom_url"]', el), ex = $('[name="ext"]', el);
    if (cu && ex) cu.addEventListener("input", function () { if (YT_RE.test(cu.value)) { ex.value = "youtube"; } });
  }

  // lê um link de lista (…/playlist/usuario/senha/…, …/get/usuario/senha, get.php?username=…&password=…)
  function parseLink(v) {
    v = String(v || "").trim();
    if (!/^https?:\/\/[^\s]+\/[^\s]+/i.test(v)) return null;
    var u; try { u = new URL(v); } catch (e) { return null; }
    var user = u.searchParams.get("username") || "", pass = u.searchParams.get("password") || "";
    if (!user) { var m = u.pathname.match(/\/(?:playlist|get)\/([^/]+)\/([^/]+)(?:\/|$)/i); if (m) { user = decodeURIComponent(m[1]); pass = decodeURIComponent(m[2]); } }
    if (!user || !pass) return null;
    var server = u.protocol + "//" + u.hostname + (u.port ? ":" + u.port : "");
    return { server: server, user: user, pass: pass };
  }

  // ============================================================ importar do fornecedor (admin)
  var ADULT_RE = /(adult|xxx|\+ ?18|18 ?\+|porn|hot|sexy|er[oó]tic)/i;
  var EP_RE = /^(.*?)[\s._-]*S(\d{1,3})[\s._-]*E(\d{1,4})\b/i;
  var EP2_RE = /^(.*?)[\s._-]*(\d{1,2})x(\d{1,3})\b/i;

  function parseM3U(text) {
    var lines = text.split(/\r?\n/), items = [], cur = null;
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i].trim();
      if (!ln) continue;
      if (ln.indexOf("#EXTINF") === 0) {
        var comma = ln.lastIndexOf('",') >= 0 ? ln.indexOf(",", ln.lastIndexOf('"')) : ln.indexOf(",");
        var attrs = {}, re = /([\w-]+)="([^"]*)"/g, m;
        while ((m = re.exec(ln))) attrs[m[1].toLowerCase()] = m[2];
        cur = { name: (comma >= 0 ? ln.slice(comma + 1) : "").trim() || attrs["tvg-name"] || "", logo: attrs["tvg-logo"] || "", epg: attrs["tvg-id"] || "", group: attrs["group-title"] || "Sem categoria" };
        continue;
      }
      if (ln[0] === "#") continue;
      if (!cur) continue;
      var path = ln.split("?")[0], seg = path.split("/"), file = seg[seg.length - 1], dot = file.lastIndexOf(".");
      var id = dot > 0 ? file.slice(0, dot) : file, ext = dot > 0 ? file.slice(dot + 1).toLowerCase() : "";
      var kind = /\/series\//i.test(path) ? "series" : /\/movie\//i.test(path) ? "movie" : "live";
      if (kind === "live" && /^(mp4|mkv|avi)$/.test(ext)) kind = "movie";
      cur.kind = kind; cur.psid = id; cur.ext = ext || (kind === "live" ? "ts" : "mp4");
      items.push(cur); cur = null;
    }
    return items;
  }

  function viewImportar() {
    var pg = page("Listas do fornecedor");
    pg.innerHTML = '<div class="box"><p class="muted small" style="margin-top:0"><b>Cole o link da lista M3U</b> que o fornecedor mandou (ex.: http://servidor:8080/get.php?username=…&password=… ou …/playlist/usuario/senha/m3u_plus). O painel lê a lista, você marca o que quer e salva. Itens já salvos são atualizados (não duplicam).</p>' +
      '<input class="url" placeholder="Cole aqui o link da lista do fornecedor" style="width:100%;box-sizing:border-box">' +
      '<div class="bar" style="margin-top:10px"><label class="small muted" style="display:flex;align-items:center;gap:6px">Telas (conexões) deste acesso <input class="conns" type="number" min="1" value="1" style="width:70px"></label>' +
      '<button class="btn p gourl">Ler lista</button><button class="btn dlm3u">Baixar arquivo M3U</button></div>' +
      '<p class="muted small">Se o fornecedor bloquear a leitura pelo servidor, baixe o arquivo M3U no seu aparelho e envie aqui:</p>' +
      '<input type="file" class="m3ufile" accept=".m3u,.m3u8,.txt" style="width:100%;box-sizing:border-box">' +
      '<div class="st muted small"></div></div>' +
      '<div class="res"></div>' +
      '<div class="box"><b>Listas cadastradas</b><p class="muted small" style="margin:4px 0 8px">Cada cliente ativo (ou teste) ocupa uma tela de uma destas listas.</p><div class="saved"><div class="empty">Carregando…</div></div>' +
      '<p class="muted small" style="margin:16px 0 6px"><b>Trocou de fornecedor?</b> Apague o conteúdo antigo antes de salvar a lista nova (clientes e revendedores não são apagados).</p>' +
      '<button class="btn d clear">Apagar todo o conteúdo</button></div>';
    function loadSaved() {
      api("accounts.list").then(function (r) {
        var el = $(".saved", pg);
        if (!r.rows.length) { el.innerHTML = '<div class="empty">Nenhuma lista cadastrada. Cole o link acima.</div>'; return; }
        el.innerHTML = '<div class="tw"><table><thead><tr><th>Servidor</th><th>Usuário</th><th>Telas em uso</th><th>Vence</th><th></th></tr></thead><tbody>' +
          r.rows.map(function (a, i) {
            var full = a.in_use >= a.max_connections;
            return '<tr><td class="small mono">' + esc(a.server_url) + '</td><td class="mono">' + esc(a.username) + '</td><td><span class="tag ' + (full ? "warn" : "ok") + '">' + a.in_use + " / " + a.max_connections + "</span>" + (a.enabled ? "" : ' <span class="tag bad">Desativada</span>') + "</td><td>" + fmtDate(a.expires_at) + "</td>" +
              '<td style="white-space:nowrap"><button class="btn s" data-read="' + i + '">Ler de novo</button> <button class="btn s" data-ed="' + i + '">Telas</button> <button class="btn s d" data-del="' + i + '">Excluir</button></td></tr>';
          }).join("") + "</tbody></table></div>";
        $$("[data-read]", el).forEach(function (bt) { bt.addEventListener("click", function () { readAccount(r.rows[+bt.getAttribute("data-read")]); }); });
        $$("[data-ed]", el).forEach(function (bt) { bt.addEventListener("click", function () { editConns(r.rows[+bt.getAttribute("data-ed")]); }); });
        $$("[data-del]", el).forEach(function (bt) { bt.addEventListener("click", function () {
          var a = r.rows[+bt.getAttribute("data-del")];
          confirmBox("Excluir lista", "Exclui o acesso " + a.username + " (" + a.server_url + "). O conteúdo já salvo continua; os clientes que usavam este acesso passam para outro livre.", "Excluir", function () {
            return api("accounts.delete", { id: a.id }).then(function () { toast("Lista excluída"); loadSaved(); });
          });
        }); });
      }).catch(function (e) { $(".saved", pg).innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
    }
    function editConns(a) {
      modal("Telas da lista " + a.username,
        '<div class="grid2"><div><label>Telas (conexões)</label><input name="max_connections" type="number" min="1" value="' + (a.max_connections || 1) + '"></div><div><label>Vence em (opcional)</label><input name="expires_at" type="date" value="' + (a.expires_at ? a.expires_at.slice(0, 10) : "") + '"></div></div>' +
        '<label style="display:flex;gap:8px;align-items:center;color:var(--text)"><input type="checkbox" class="chk" name="enabled"' + (a.enabled ? " checked" : "") + "> Ativa</label>",
        [{ label: "Cancelar" }, { label: "Salvar", primary: true, onClick: function (el) {
          return api("accounts.save", { row: { id: a.id, label: a.label, server_url: a.server_url, username: a.username, password: a.password, notes: a.notes,
            max_connections: +val(el, "max_connections") || 1, expires_at: val(el, "expires_at") ? new Date(val(el, "expires_at") + "T23:59:00").toISOString() : null,
            enabled: val(el, "enabled") } }).then(function () { toast("Salvo"); loadSaved(); });
        } }]);
    }
    function readAccount(a) {
      $(".st", pg).textContent = "Lendo a lista de " + a.username + " (pode levar alguns minutos)…"; $(".res", pg).innerHTML = "";
      curSrc = { account_id: a.id, source: "" };
      window.scrollTo(0, 0);
      api("provider.m3u", { account_id: a.id }, true).then(function (r) { return r.text(); }).then(gotList)
        .catch(function (e) { $(".st", pg).textContent = ""; toast(e.message, true); });
    }
    $(".gourl", pg).addEventListener("click", function () {
      var url = $(".url", pg).value.trim();
      if (!/^https?:\/\//i.test(url)) return toast("Cole o link completo da lista (começando com http)", true);
      var btn = $(".gourl", pg); btn.disabled = true; $(".st", pg).textContent = "Lendo a lista (pode levar alguns minutos)…"; $(".res", pg).innerHTML = "";
      var info = null;
      api("provider.url", { url: url, max_connections: +$(".conns", pg).value || 1 }, true).then(function (r) {
        try { info = JSON.parse(decodeURIComponent(r.headers.get("x-bp-info") || "")); } catch (e) { info = null; }
        return r.text();
      }).then(function (text) {
        btn.disabled = false;
        var L = parseLink(url);
        curSrc = { account_id: null, source: (info && info.server_url) || (L ? L.server : "") };
        if (info && info.created) { toast("Lista " + info.username + " cadastrada."); loadSaved(); }
        if (info && info.via === "api") toast("A lista veio pela API do fornecedor: canais e filmes (séries não vêm por este caminho).");
        gotList(text);
      }).catch(function (e) { btn.disabled = false; $(".st", pg).textContent = ""; toast(e.message, true); });
    });
    $(".dlm3u", pg).addEventListener("click", function () {
      var url = $(".url", pg).value.trim();
      if (!/^https?:\/\//i.test(url)) return toast("Cole o link completo da lista primeiro", true);
      var a = document.createElement("a");
      a.href = url; a.download = "lista.m3u"; a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
      toast("Baixando a lista… depois envie o arquivo aqui embaixo");
    });
    $(".m3ufile", pg).addEventListener("change", function (e) {
      var f = e.target.files && e.target.files[0]; if (!f) return;
      $(".st", pg).textContent = "Lendo o arquivo " + f.name + "…"; $(".res", pg).innerHTML = "";
      f.text().then(function (text) {
        var m = text.match(/https?:\/\/[^\/\s]+/);
        curSrc = { account_id: null, source: m ? m[0] : "" };
        gotList(text);
      }).catch(function (err) { toast(err.message, true); });
    });
    $(".clear", pg).addEventListener("click", function () {
      confirmBox("Apagar todo o conteúdo", "Apaga todos os canais, filmes, séries e categorias salvos. Clientes, revendedores e listas cadastradas continuam. Depois salve o conteúdo da lista nova.", "Apagar tudo", function () {
        return api("catalog.clear").then(function () { toast("Conteúdo apagado."); });
      });
    });
    loadSaved();
    var curSrc = { account_id: null, source: "" }; // de qual fornecedor é a lista lida
    function gotList(text) {
      {
        var items = parseM3U(text);
        if (!items.length) { $(".st", pg).textContent = "A lista veio vazia ou num formato desconhecido."; return; }
        $(".st", pg).textContent = items.length + " itens encontrados.";
        showPicker(items);
      }
    }

    function showPicker(items) {
      var groups = { live: {}, movie: {}, series: {} }, order = { live: [], movie: [], series: [] };
      items.forEach(function (it) {
        var g = groups[it.kind][it.group];
        if (!g) { g = groups[it.kind][it.group] = { name: it.group, items: [] }; order[it.kind].push(it.group); }
        g.items.push(it);
      });
      var titles = { live: "Canais ao vivo", movie: "Filmes", series: "Séries (episódios)" };
      var html = "";
      ["live", "movie", "series"].forEach(function (k) {
        if (!order[k].length) return;
        html += '<div class="box"><div class="bar" style="margin:0 0 8px"><b style="flex:1">' + titles[k] + " (" + order[k].length + ' categorias)</b><button class="btn s" data-all="' + k + '">Marcar todas</button><button class="btn s" data-none="' + k + '">Desmarcar</button></div><div class="cats">' +
          order[k].map(function (gname, i) {
            var g = groups[k][gname], adult = ADULT_RE.test(gname);
            return '<label><input type="checkbox" data-k="' + k + '" data-g="' + i + '"' + (adult ? "" : " checked") + "> " + esc(gname) + ' <span class="muted small">(' + g.items.length + ")" + (adult ? " · adulto" : "") + "</span></label>";
          }).join("") + "</div></div>";
      });
      html += '<div class="box"><button class="btn p imp">Salvar selecionados</button><div class="progress" style="margin-top:12px;display:none"><i></i></div><div class="ist muted small" style="margin-top:6px"></div></div>';
      var res = $(".res", pg); res.innerHTML = html;
      $$("[data-all]", res).forEach(function (b) { b.addEventListener("click", function () { $$('[data-k="' + b.getAttribute("data-all") + '"]', res).forEach(function (c) { c.checked = true; }); }); });
      $$("[data-none]", res).forEach(function (b) { b.addEventListener("click", function () { $$('[data-k="' + b.getAttribute("data-none") + '"]', res).forEach(function (c) { c.checked = false; }); }); });
      $(".imp", res).addEventListener("click", function () {
        var sel = { live: [], movie: [], series: [] };
        $$("input[data-k]", res).forEach(function (c) { if (c.checked) sel[c.getAttribute("data-k")].push(groups[c.getAttribute("data-k")][order[c.getAttribute("data-k")][+c.getAttribute("data-g")]]); });
        if (!sel.live.length && !sel.movie.length && !sel.series.length) return toast("Marque ao menos uma categoria", true);
        runImport(sel, res);
      });
    }

    function runImport(sel, res) {
      var cats = [], streams = [], seriesMap = {}, seriesList = [], eps = [], seen = {};
      ["live", "movie", "series"].forEach(function (k) {
        sel[k].forEach(function (g, gi) {
          cats.push({ kind: k, name: g.name, ref: g.name, sort: gi, adult: ADULT_RE.test(g.name) });
          g.items.forEach(function (it) {
            var key = k + "|" + it.psid;
            if (seen[key]) return; // o mesmo item em duas categorias do fornecedor: fica só na primeira
            seen[key] = 1;
            if (k !== "series") { streams.push({ kind: k, cat: g.name, name: it.name, logo: it.logo, epg: it.epg, psid: it.psid, ext: it.ext }); return; }
            var m = it.name.match(EP_RE) || it.name.match(EP2_RE);
            var show = m ? m[1].replace(/[\s._-]+$/, "").trim() : it.name, season = m ? +m[2] : 1, ep = m ? +m[3] : 1;
            var ref = (g.name + "|" + show).toLowerCase();
            if (!seriesMap[ref]) { seriesMap[ref] = 1; seriesList.push({ ref: ref, cat: g.name, name: show || it.name, cover: it.logo }); }
            eps.push({ series: ref, season: season, episode: ep, title: it.name, psid: it.psid, ext: it.ext, cover: it.logo });
          });
        });
      });
      var batches = [];
      batches.push({ categories: cats });
      for (var i = 0; i < streams.length; i += 500) batches.push({ streams: streams.slice(i, i + 500) });
      for (i = 0; i < seriesList.length; i += 500) batches.push({ series: seriesList.slice(i, i + 500) });
      for (i = 0; i < eps.length; i += 500) batches.push({ episodes: eps.slice(i, i + 500) });
      var bar = $(".progress", res), fill = $(".progress i", res), st = $(".ist", res), btn = $(".imp", res);
      bar.style.display = "block"; btn.disabled = true;
      var n = 0;
      (function next() {
        if (n >= batches.length) {
          st.textContent = "Pronto! " + streams.length + " canais/filmes, " + seriesList.length + " séries e " + eps.length + " episódios salvos."; btn.disabled = false; toast("Conteúdo salvo"); return;
        }
        st.textContent = "Enviando lote " + (n + 1) + " de " + batches.length + "…";
        api("import.batch", Object.assign({}, batches[n], curSrc)).then(function () { n++; fill.style.width = Math.round(n / batches.length * 100) + "%"; next(); })
          .catch(function (e) { btn.disabled = false; st.textContent = "Parou no lote " + (n + 1) + ": " + e.message + ". Clique em importar de novo para continuar (não duplica)."; toast(e.message, true); });
      })();
    }
  }

  // ============================================================ catálogo (admin)
  function loadCats(kind) {
    return api("catalog.list", { table: "categories", kind: kind, per: 500 }).then(function (r) { return r.rows; });
  }
  function catOptions(cats, sel, withAll) {
    return (withAll ? '<option value="">Todas as categorias</option><option value="none"' + (sel === "none" ? " selected" : "") + ">Sem categoria</option>" : '<option value="">— sem categoria —</option>') +
      cats.map(function (c) { return '<option value="' + c.id + '"' + (String(sel) === String(c.id) ? " selected" : "") + ">" + esc(c.name) + (c.enabled ? "" : " (oculta)") + "</option>"; }).join("");
  }

  /** Select de categoria com o botão "+ Nova" ao lado (cria a categoria na hora) */
  function catField(cats, sel) {
    return '<label>Categoria</label><div class="bar" style="margin:0;flex-wrap:nowrap"><select name="category_id" style="flex:1">' + catOptions(cats, sel) +
      '</select><button type="button" class="btn s newcat">+ Nova</button></div>';
  }
  function bindNewCat(el, kind, cats) {
    var b = $(".newcat", el); if (!b) return;
    b.addEventListener("click", function () {
      modal("Nova categoria", '<label>Nome da categoria</label><input name="cname" placeholder="Ex.: Lançamentos">', [{ label: "Cancelar" }, { label: "Criar", primary: true, onClick: function (m2) {
        var name = val(m2, "cname"); if (!name) throw new Error("Informe o nome da categoria");
        return api("catalog.save", { table: "categories", row: { kind: kind, name: name, sort: 0, enabled: true, adult: false } }).then(function (r) {
          cats.push(r.row);
          var sel = $('[name="category_id"]', el);
          sel.insertAdjacentHTML("beforeend", '<option value="' + r.row.id + '">' + esc(r.row.name) + "</option>");
          sel.value = String(r.row.id);
          toast("Categoria criada");
        });
      } }]);
    });
  }
  /** Campos para cadastrar vários episódios: temporada, primeiro episódio e um link por linha */
  function epsFields(next) {
    return '<div class="grid2"><div><label>Temporada</label><input name="b_season" type="number" min="1" value="' + ((next && next.season) || 1) + '"></div>' +
      '<div><label>Começar no episódio</label><input name="b_start" type="number" min="1" value="' + ((next && next.episode) || 1) + '"></div></div>' +
      '<label>Links dos episódios — <b>um por linha</b>, na ordem (mp4, m3u8 ou YouTube). <span class="muted b_count">0 episódio(s)</span></label>' +
      '<textarea name="b_urls" style="min-height:140px" placeholder="http://…/episodio1.mp4&#10;http://…/episodio2.mp4&#10;https://www.youtube.com/watch?v=…"></textarea>';
  }
  function bindEpsCount(el) {
    var t = $('[name="b_urls"]', el), c = $(".b_count", el); if (!t || !c) return;
    t.addEventListener("input", function () { var n = t.value.split(/\r?\n/).filter(function (x) { return /^https?:\/\//i.test(x.trim()); }).length; c.textContent = n + " episódio(s)"; });
  }
  function saveEpsBulk(el, seriesId) {
    var urls = ($('[name="b_urls"]', el) || {}).value || "";
    if (!urls.trim()) return Promise.resolve(0);
    return api("episodes.bulk", { series_id: seriesId, season: +val(el, "b_season") || 1, start: +val(el, "b_start") || 1, urls: urls }).then(function (r) { return r.added; });
  }

  function viewStreams(kind) {
    var live = kind === "live", tbl = "streams";
    var pg = page(live ? "Canais" : "Filmes", '<button class="btn p" data-a="new">+ ' + (live ? "Novo canal" : "Novo filme") + "</button>");
    var st = { page: 0, per: 50, q: "", category_id: "" }, cats = [], rows = [];
    pg.innerHTML = '<div class="bar"><input class="q" placeholder="Buscar pelo nome"><select class="c"></select></div>' +
      '<div class="bar bulk" style="display:none"><span class="muted small sel"></span><select class="mv"></select><button class="btn s mvb">Mover</button><button class="btn s on">Mostrar</button><button class="btn s off">Ocultar</button><button class="btn s d del">Apagar</button></div>' +
      '<div class="tw"></div><div class="pager"></div>';
    loadCats(kind).then(function (c) { cats = c; $(".c", pg).innerHTML = catOptions(cats, "", true); $(".mv", pg).innerHTML = '<option value="">Mover para…</option>' + catOptions(cats, ""); load(); });
    function selected() { return $$(".ck:checked", pg).map(function (c) { return rows[+c.getAttribute("data-i")].id; }); }
    function upd() { var n = selected().length; $(".bulk", pg).style.display = n ? "flex" : "none"; $(".sel", pg).textContent = n + " selecionado(s)"; }
    function load() {
      $(".tw", pg).innerHTML = '<div class="empty">Carregando…</div>';
      api("catalog.list", Object.assign({ table: tbl, kind: kind }, st)).then(function (r) {
        rows = r.rows; upd();
        var cn = {}; cats.forEach(function (c) { cn[c.id] = c.name; });
        if (!rows.length) { $(".tw", pg).innerHTML = '<div class="empty">Nada por aqui. Use "Listas do fornecedor" ou cadastre manualmente.</div>'; $(".pager", pg).innerHTML = ""; return; }
        $(".tw", pg).innerHTML = '<table><thead><tr><th><input type="checkbox" class="chk all"></th><th></th><th>Nome</th><th>Categoria</th><th>Ordem</th><th>Status</th><th></th></tr></thead><tbody>' +
          rows.map(function (s, i) {
            return '<tr><td><input type="checkbox" class="chk ck" data-i="' + i + '"></td><td>' + (s.logo ? '<img class="thumb' + (live ? "" : " v") + '" loading="lazy" src="' + esc(s.logo) + '" onerror="this.style.visibility=\'hidden\'">' : "") +
              "</td><td>" + esc(s.name) + "</td><td>" + esc(cn[s.category_id] || "—") + "</td><td>" + s.sort + "</td><td>" + (s.enabled ? '<span class="tag ok">Visível</span>' : '<span class="tag bad">Oculto</span>') +
              '</td><td><button class="btn s" data-e="' + i + '">Editar</button></td></tr>';
          }).join("") + "</tbody></table>";
        $$("[data-e]", pg).forEach(function (b) { b.addEventListener("click", function () { edit(rows[+b.getAttribute("data-e")]); }); });
        $$(".ck", pg).forEach(function (c) { c.addEventListener("change", upd); });
        $(".all", pg).addEventListener("change", function (e) { $$(".ck", pg).forEach(function (c) { c.checked = e.target.checked; }); upd(); });
        var pages = Math.ceil(r.count / st.per);
        $(".pager", pg).innerHTML = r.count + " item(ns) · página " + (st.page + 1) + " de " + pages + ' <button class="btn s pv"' + (st.page ? "" : " disabled") + '>‹</button><button class="btn s nx"' + (st.page + 1 < pages ? "" : " disabled") + ">›</button>";
        $(".pv", pg).addEventListener("click", function () { st.page--; load(); });
        $(".nx", pg).addEventListener("click", function () { st.page++; load(); });
      }).catch(function (e) { $(".tw", pg).innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
    }
    function bulk(op, patch, msg) {
      var ids = selected(); if (!ids.length) return;
      var run = function () { return api("catalog.bulk", { table: tbl, ids: ids, op: op, patch: patch }).then(function () { toast(msg); load(); }); };
      if (op === "delete") confirmBox("Apagar", "Apagar " + ids.length + " item(ns)?", "Apagar", run); else run().catch(function (e) { toast(e.message, true); });
    }
    function edit(s) {
      s = s || { kind: kind, enabled: true, sort: 0, ext: live ? "ts" : "mp4" };
      setTimeout(function () { var el = $$(".modal").pop(); if (el) { ytHint(el); bindNewCat(el, kind, cats); } }, 0);
      var m = modal(s.id ? "Editar" : (live ? "Novo canal" : "Novo filme"),
        '<label>Nome</label><input name="name" value="' + esc(s.name) + '">' +
        catField(cats, s.category_id) +
        '<label>' + (live ? "Logo (URL da imagem)" : "Capa (URL da imagem)") + '</label><input name="logo" value="' + esc(s.logo) + '">' +
        '<div class="grid2"><div><label>ID no fornecedor</label><input name="provider_stream_id" value="' + esc(s.provider_stream_id) + '"></div><div><label>Formato</label>' + extSelect(s.ext, live) + '</div></div>' +
        '<label>Ou link próprio — pode ser um link do <b>YouTube</b> (opcional; use {server}, {user} e {pass} para o acesso do cliente)</label><input name="custom_url" placeholder="https://www.youtube.com/watch?v=… ou http://…/video.mp4" value="' + esc(s.custom_url) + '">' +
        (live ? '<label>ID do guia (EPG)</label><input name="epg_id" value="' + esc(s.epg_id) + '">' :
          '<div class="grid2"><div><label>Ano</label><input name="year" value="' + esc(s.year) + '"></div><div><label>Nota (0 a 10)</label><input name="rating" value="' + esc(s.rating) + '"></div></div><label>Sinopse</label><textarea name="plot">' + esc(s.plot) + "</textarea>") +
        '<div class="grid2"><div><label>Ordem</label><input name="sort" type="number" value="' + (s.sort || 0) + '"></div><div><label>&nbsp;</label><label style="display:flex;gap:8px;align-items:center;color:var(--text);margin:8px 0"><input type="checkbox" class="chk" name="enabled"' + (s.enabled ? " checked" : "") + "> Visível</label></div></div>",
        (s.id ? [{ label: "Apagar", danger: true, onClick: function () { return api("catalog.bulk", { table: tbl, ids: [s.id], op: "delete" }).then(function () { toast("Apagado"); load(); }); } }] : [])
          .concat([{ label: "Cancelar" }, { label: "Salvar", primary: true, onClick: function (el) {
            var row = { id: s.id, kind: kind, name: val(el, "name"), category_id: val(el, "category_id") ? +val(el, "category_id") : null, logo: val(el, "logo"),
              provider_stream_id: val(el, "provider_stream_id") || null, ext: val(el, "ext") || (live ? "ts" : "mp4"), custom_url: val(el, "custom_url") || null,
              sort: +val(el, "sort") || 0, enabled: val(el, "enabled") };
            if (live) row.epg_id = val(el, "epg_id"); else { row.year = val(el, "year"); row.rating = val(el, "rating"); row.plot = $('[name="plot"]', el).value; }
            if (!row.provider_stream_id && !row.custom_url) throw new Error("Informe o ID no fornecedor ou um link próprio");
            fixExt(row);
            if (row.ext === "youtube" && !(row.custom_url && YT_RE.test(row.custom_url))) throw new Error("No formato YouTube, cole o link do vídeo do YouTube em \"link próprio\"");
            return api("catalog.save", { table: tbl, row: row }).then(function () { toast("Salvo"); load(); });
          } }]));
    }
    $(".q", pg).addEventListener("input", debounce(function (e) { st.q = e.target.value; st.page = 0; load(); }, 350));
    $(".c", pg).addEventListener("change", function (e) { st.category_id = e.target.value; st.page = 0; load(); });
    $(".mvb", pg).addEventListener("click", function () { var c = $(".mv", pg).value; if (!c) return toast("Escolha a categoria", true); bulk("update", { category_id: +c }, "Movido"); });
    $(".on", pg).addEventListener("click", function () { bulk("update", { enabled: true }, "Agora visível"); });
    $(".off", pg).addEventListener("click", function () { bulk("update", { enabled: false }, "Ocultado"); });
    $(".del", pg).addEventListener("click", function () { bulk("delete", null, "Apagado"); });
    $('[data-a="new"]').addEventListener("click", function () { edit(null); });
  }

  // ------------------------------------------------------------ séries
  function viewSeries() {
    var pg = page("Séries", '<button class="btn p" data-a="new">+ Nova série</button>');
    var st = { page: 0, per: 50, q: "", category_id: "" }, cats = [], rows = [];
    pg.innerHTML = '<div class="bar"><input class="q" placeholder="Buscar série"><select class="c"></select></div>' +
      '<div class="bar bulk" style="display:none"><span class="muted small sel"></span><select class="mv"></select><button class="btn s mvb">Mover</button><button class="btn s on">Mostrar</button><button class="btn s off">Ocultar</button><button class="btn s d del">Apagar</button></div>' +
      '<div class="tw"></div><div class="pager"></div>';
    loadCats("series").then(function (c) { cats = c; $(".c", pg).innerHTML = catOptions(cats, "", true); $(".mv", pg).innerHTML = '<option value="">Mover para…</option>' + catOptions(cats, ""); load(); });
    function selected() { return $$(".ck:checked", pg).map(function (c) { return rows[+c.getAttribute("data-i")].id; }); }
    function upd() { var n = selected().length; $(".bulk", pg).style.display = n ? "flex" : "none"; $(".sel", pg).textContent = n + " selecionada(s)"; }
    function load() {
      $(".tw", pg).innerHTML = '<div class="empty">Carregando…</div>';
      api("catalog.list", Object.assign({ table: "series" }, st)).then(function (r) {
        rows = r.rows; upd();
        var cn = {}; cats.forEach(function (c) { cn[c.id] = c.name; });
        if (!rows.length) { $(".tw", pg).innerHTML = '<div class="empty">Nenhuma série.</div>'; $(".pager", pg).innerHTML = ""; return; }
        $(".tw", pg).innerHTML = '<table><thead><tr><th><input type="checkbox" class="chk all"></th><th></th><th>Nome</th><th>Categoria</th><th>Status</th><th></th></tr></thead><tbody>' +
          rows.map(function (s, i) {
            return '<tr><td><input type="checkbox" class="chk ck" data-i="' + i + '"></td><td>' + (s.cover ? '<img class="thumb v" loading="lazy" src="' + esc(s.cover) + '" onerror="this.style.visibility=\'hidden\'">' : "") +
              "</td><td>" + esc(s.name) + "</td><td>" + esc(cn[s.category_id] || "—") + "</td><td>" + (s.enabled ? '<span class="tag ok">Visível</span>' : '<span class="tag bad">Oculta</span>') +
              '</td><td><div class="acts"><button class="btn s" data-ep="' + i + '">Episódios</button><button class="btn s" data-e="' + i + '">Editar</button></div></td></tr>';
          }).join("") + "</tbody></table>";
        $$("[data-e]", pg).forEach(function (b) { b.addEventListener("click", function () { edit(rows[+b.getAttribute("data-e")]); }); });
        $$("[data-ep]", pg).forEach(function (b) { b.addEventListener("click", function () { episodes(rows[+b.getAttribute("data-ep")]); }); });
        $$(".ck", pg).forEach(function (c) { c.addEventListener("change", upd); });
        $(".all", pg).addEventListener("change", function (e) { $$(".ck", pg).forEach(function (c) { c.checked = e.target.checked; }); upd(); });
        var pages = Math.ceil(r.count / st.per);
        $(".pager", pg).innerHTML = r.count + " série(s) · página " + (st.page + 1) + " de " + pages + ' <button class="btn s pv"' + (st.page ? "" : " disabled") + '>‹</button><button class="btn s nx"' + (st.page + 1 < pages ? "" : " disabled") + ">›</button>";
        $(".pv", pg).addEventListener("click", function () { st.page--; load(); });
        $(".nx", pg).addEventListener("click", function () { st.page++; load(); });
      }).catch(function (e) { $(".tw", pg).innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
    }
    function bulk(op, patch, msg) {
      var ids = selected(); if (!ids.length) return;
      var run = function () { return api("catalog.bulk", { table: "series", ids: ids, op: op, patch: patch }).then(function () { toast(msg); load(); }); };
      if (op === "delete") confirmBox("Apagar", "Apagar " + ids.length + " série(s) com todos os episódios?", "Apagar", run); else run().catch(function (e) { toast(e.message, true); });
    }
    function edit(s) {
      s = s || { enabled: true, sort: 0 };
      var isNew = !s.id;
      setTimeout(function () { var el = $$(".modal").pop(); if (el) { bindNewCat(el, "series", cats); bindEpsCount(el); } }, 0);
      modal(s.id ? "Editar série" : "Nova série",
        '<label>Nome</label><input name="name" value="' + esc(s.name) + '">' + catField(cats, s.category_id) +
        '<label>Capa (URL)</label><input name="cover" value="' + esc(s.cover) + '"><div class="grid2"><div><label>Ano</label><input name="year" value="' + esc(s.year) + '"></div><div><label>Nota (0 a 10)</label><input name="rating" value="' + esc(s.rating) + '"></div></div>' +
        '<label>Sinopse</label><textarea name="plot">' + esc(s.plot) + '</textarea><div class="grid2"><div><label>Ordem</label><input name="sort" type="number" value="' + (s.sort || 0) + '"></div><div><label>&nbsp;</label><label style="display:flex;gap:8px;align-items:center;color:var(--text);margin:8px 0"><input type="checkbox" class="chk" name="enabled"' + (s.enabled ? " checked" : "") + "> Visível</label></div></div>" +
        (isNew ? '<div class="box" style="margin-top:12px"><b>Episódios</b> <span class="muted small">(opcional — dá para adicionar depois em "Episódios")</span>' + epsFields() + "</div>" : ""),
        [{ label: "Cancelar" }, { label: "Salvar", primary: true, onClick: function (el) {
          return api("catalog.save", { table: "series", row: { id: s.id, name: val(el, "name"), category_id: val(el, "category_id") ? +val(el, "category_id") : null, cover: val(el, "cover"),
            year: val(el, "year"), rating: val(el, "rating"), plot: $('[name="plot"]', el).value, sort: +val(el, "sort") || 0, enabled: val(el, "enabled") } }).then(function (r) {
            return (isNew ? saveEpsBulk(el, r.row.id) : Promise.resolve(0)).then(function (n) { toast(n ? "Série salva com " + n + " episódio(s)" : "Salvo"); load(); });
          });
        } }], true);
    }
    function episodes(s) {
      var lastEp = null;
      var m = modal("Episódios — " + s.name, '<div class="eps"><div class="empty">Carregando…</div></div>', [{ label: "+ Vários episódios", onClick: function () { addMany(); return true; } }, { label: "+ Episódio", onClick: function () { editEp(null); return true; } }, { label: "Fechar", primary: true }], true);
      function addMany() {
        var next = lastEp ? { season: lastEp.season, episode: lastEp.episode + 1 } : null;
        setTimeout(function () { var el = $$(".modal").pop(); if (el) bindEpsCount(el); }, 0);
        modal("Vários episódios — " + s.name, epsFields(next), [{ label: "Cancelar" }, { label: "Adicionar", primary: true, onClick: function (el) {
          if (!($('[name="b_urls"]', el).value || "").trim()) throw new Error("Cole os links dos episódios, um por linha");
          return saveEpsBulk(el, s.id).then(function (n) { toast(n + " episódio(s) adicionado(s)"); loadEps(); });
        } }], true);
      }
      function loadEps() {
        api("catalog.list", { table: "episodes", series_id: s.id, per: 500 }).then(function (r) {
          var box = $(".eps", m.el);
          lastEp = r.rows.reduce(function (a, e) { return !a || e.season > a.season || (e.season === a.season && e.episode > a.episode) ? e : a; }, null);
          if (!r.rows.length) { box.innerHTML = '<div class="empty">Nenhum episódio. Use "+ Vários episódios" para colar os links de uma vez.</div>'; return; }
          box.innerHTML = '<div class="tw"><table><thead><tr><th>Temp.</th><th>Ep.</th><th>Título</th><th></th></tr></thead><tbody>' +
            r.rows.map(function (e, i) { return "<tr><td>" + e.season + "</td><td>" + e.episode + "</td><td>" + esc(e.title) + '</td><td><button class="btn s" data-i="' + i + '">Editar</button></td></tr>'; }).join("") + "</tbody></table></div>";
          $$("[data-i]", box).forEach(function (b) { b.addEventListener("click", function () { editEp(r.rows[+b.getAttribute("data-i")]); }); });
        });
      }
      function editEp(e) {
        e = e || { season: 1, episode: 1, ext: "mp4" };
        setTimeout(function () { var el = $$(".modal").pop(); if (el) ytHint(el); }, 0);
        modal(e.id ? "Editar episódio" : "Novo episódio",
          '<div class="grid2"><div><label>Temporada</label><input name="season" type="number" value="' + e.season + '"></div><div><label>Episódio</label><input name="episode" type="number" value="' + e.episode + '"></div></div>' +
          '<label>Título</label><input name="title" value="' + esc(e.title) + '"><div class="grid2"><div><label>ID no fornecedor</label><input name="provider_stream_id" value="' + esc(e.provider_stream_id) + '"></div><div><label>Formato</label>' + extSelect(e.ext, false) + '</div></div>' +
          '<label>Ou link próprio — pode ser um link do <b>YouTube</b> (opcional)</label><input name="custom_url" placeholder="https://www.youtube.com/watch?v=…" value="' + esc(e.custom_url) + '">',
          (e.id ? [{ label: "Apagar", danger: true, onClick: function () { return api("catalog.bulk", { table: "episodes", ids: [e.id], op: "delete" }).then(loadEps); } }] : [])
            .concat([{ label: "Cancelar" }, { label: "Salvar", primary: true, onClick: function (el) {
              var row = { id: e.id, series_id: s.id, season: +val(el, "season") || 1, episode: +val(el, "episode") || 1, title: val(el, "title"),
                provider_stream_id: val(el, "provider_stream_id") || null, ext: val(el, "ext") || "mp4", custom_url: val(el, "custom_url") || null };
              if (!row.provider_stream_id && !row.custom_url) throw new Error("Informe o ID no fornecedor ou um link próprio");
              fixExt(row);
              if (row.ext === "youtube" && !(row.custom_url && YT_RE.test(row.custom_url))) throw new Error("No formato YouTube, cole o link do vídeo do YouTube em \"link próprio\"");
              return api("catalog.save", { table: "episodes", row: row }).then(loadEps);
            } }]));
      }
      loadEps();
    }
    $(".q", pg).addEventListener("input", debounce(function (e) { st.q = e.target.value; st.page = 0; load(); }, 350));
    $(".c", pg).addEventListener("change", function (e) { st.category_id = e.target.value; st.page = 0; load(); });
    $(".mvb", pg).addEventListener("click", function () { var c = $(".mv", pg).value; if (!c) return toast("Escolha a categoria", true); bulk("update", { category_id: +c }, "Movido"); });
    $(".on", pg).addEventListener("click", function () { bulk("update", { enabled: true }, "Agora visível"); });
    $(".off", pg).addEventListener("click", function () { bulk("update", { enabled: false }, "Ocultado"); });
    $(".del", pg).addEventListener("click", function () { bulk("delete", null, "Apagado"); });
    $('[data-a="new"]').addEventListener("click", function () { edit(null); });
  }

  // ------------------------------------------------------------ categorias
  function viewCategorias() {
    var pg = page("Categorias", '<button class="btn p" data-a="new">+ Nova categoria</button>');
    var kind = "live", rows = [];
    pg.innerHTML = '<div class="bar"><select class="k"><option value="live">Canais</option><option value="movie">Filmes</option><option value="series">Séries</option></select><span class="muted small">A ordem define a posição no app (menor primeiro).</span></div><div class="tw"></div>';
    function load() {
      $(".tw", pg).innerHTML = '<div class="empty">Carregando…</div>';
      loadCats(kind).then(function (r) {
        rows = r;
        if (!rows.length) { $(".tw", pg).innerHTML = '<div class="empty">Nenhuma categoria.</div>'; return; }
        $(".tw", pg).innerHTML = '<table><thead><tr><th>Ordem</th><th>Nome</th><th>Adulto</th><th>Status</th><th></th></tr></thead><tbody>' +
          rows.map(function (c, i) {
            return "<tr><td>" + c.sort + "</td><td>" + esc(c.name) + "</td><td>" + (c.adult ? '<span class="tag warn">Sim</span>' : "—") + "</td><td>" + (c.enabled ? '<span class="tag ok">Visível</span>' : '<span class="tag bad">Oculta</span>') +
              '</td><td><div class="acts"><button class="btn s" data-m="' + i + '">' + (kind === "live" ? "Canais" : kind === "movie" ? "Filmes" : "Séries") + '</button><button class="btn s" data-i="' + i + '">Editar</button></div></td></tr>';
          }).join("") + "</tbody></table>";
        $$("[data-i]", pg).forEach(function (b) { b.addEventListener("click", function () { edit(rows[+b.getAttribute("data-i")]); }); });
        $$("[data-m]", pg).forEach(function (b) { b.addEventListener("click", function () { manage(rows[+b.getAttribute("data-m")]); }); });
      }).catch(function (e) { $(".tw", pg).innerHTML = '<div class="empty">' + esc(e.message) + "</div>"; });
    }
    function edit(c) {
      c = c || { kind: kind, enabled: true, sort: rows.length, adult: false };
      modal(c.id ? "Editar categoria" : "Nova categoria",
        '<label>Nome <span class="muted small">(o nome que você colocar fica, mesmo importando a lista do fornecedor de novo)</span></label><input name="name" value="' + esc(c.name) + '"><label>Ordem</label><input name="sort" type="number" value="' + c.sort + '">' +
        '<label style="display:flex;gap:8px;align-items:center;color:var(--text)"><input type="checkbox" class="chk" name="adult"' + (c.adult ? " checked" : "") + "> Conteúdo adulto (o app pede PIN)</label>" +
        '<label style="display:flex;gap:8px;align-items:center;color:var(--text)"><input type="checkbox" class="chk" name="enabled"' + (c.enabled ? " checked" : "") + "> Visível</label>",
        (c.id ? [{ label: "Apagar", danger: true, onClick: function () { return api("catalog.bulk", { table: "categories", ids: [c.id], op: "delete" }).then(function () { toast("Apagada (os itens ficam sem categoria)"); load(); }); } }] : [])
          .concat([{ label: "Cancelar" }, { label: "Salvar", primary: true, onClick: function (el) {
            return api("catalog.save", { table: "categories", row: { id: c.id, kind: c.kind, name: val(el, "name"), sort: +val(el, "sort") || 0, adult: val(el, "adult"), enabled: val(el, "enabled") } })
              .then(function () { toast("Salvo"); load(); });
          } }]));
    }
    /** Escolher os itens da categoria: ver os que estão nela e trazer de outras categorias */
    function manage(c) {
      var tbl = kind === "series" ? "series" : "streams", lk = kind === "series" ? null : kind;
      var word = kind === "live" ? "canais" : kind === "movie" ? "filmes" : "séries";
      var m = modal("Categoria: " + c.name,
        '<b>Nesta categoria</b> <span class="muted small cnt"></span><div class="here" style="max-height:220px;overflow:auto;margin:6px 0"></div>' +
        '<button class="btn s out">Tirar os marcados desta categoria</button>' +
        '<div style="margin-top:16px"><b>Trazer ' + word + ' de outras categorias</b></div>' +
        '<div class="bar" style="margin:6px 0"><input class="sq" placeholder="Buscar pelo nome" style="flex:1"><select class="sc"><option value="">Todas as categorias</option><option value="none">Sem categoria</option>' +
        rows.filter(function (x) { return x.id !== c.id; }).map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + "</option>"; }).join("") + "</select></div>" +
        '<div class="found" style="max-height:260px;overflow:auto"><div class="muted small">Busque pelo nome ou escolha uma categoria.</div></div>' +
        '<button class="btn p in" style="margin-top:8px">Trazer os marcados para esta categoria</button>', [{ label: "Fechar", primary: true }], true);
      var el = m.el, here = [], found = [];
      function itemRow(x, i, cls) {
        var img = x.logo || x.cover;
        return '<label style="display:flex;gap:10px;align-items:center;padding:4px 0;color:var(--text)"><input type="checkbox" class="chk ' + cls + '" data-i="' + i + '">' +
          (img ? '<img class="thumb" src="' + esc(img) + '" loading="lazy" onerror="this.style.visibility=\'hidden\'">' : "") + esc(x.name) + "</label>";
      }
      function loadHere() {
        api("catalog.list", { table: tbl, kind: lk, category_id: c.id, per: 500 }).then(function (r) {
          here = r.rows; $(".cnt", el).textContent = "(" + r.count + ")";
          $(".here", el).innerHTML = here.length ? here.map(function (x, i) { return itemRow(x, i, "h"); }).join("") : '<div class="muted small">Nenhum item nesta categoria ainda.</div>';
        });
      }
      function search() {
        var q = $(".sq", el).value.trim(), cat = $(".sc", el).value;
        if (!q && !cat) { $(".found", el).innerHTML = '<div class="muted small">Busque pelo nome ou escolha uma categoria.</div>'; return; }
        $(".found", el).innerHTML = '<div class="muted small">Buscando…</div>';
        api("catalog.list", { table: tbl, kind: lk, q: q, category_id: cat, per: 300 }).then(function (r) {
          found = r.rows.filter(function (x) { return x.category_id !== c.id; });
          $(".found", el).innerHTML = found.length ? found.map(function (x, i) { return itemRow(x, i, "f"); }).join("") + (r.count > 300 ? '<div class="muted small">Mostrando os primeiros 300 — refine a busca.</div>' : "")
            : '<div class="muted small">Nada encontrado.</div>';
        });
      }
      $(".sq", el).addEventListener("input", debounce(search, 350));
      $(".sc", el).addEventListener("change", search);
      function picked(cls, list) { return $$("." + cls + ":checked", el).map(function (b) { return list[+b.getAttribute("data-i")].id; }); }
      $(".in", el).addEventListener("click", function () {
        var ids = picked("f", found); if (!ids.length) return toast("Marque o que quer trazer", true);
        api("catalog.bulk", { table: tbl, ids: ids, op: "update", patch: { category_id: c.id } }).then(function () { toast(ids.length + " trazido(s) para " + c.name); loadHere(); search(); }).catch(function (e) { toast(e.message, true); });
      });
      $(".out", el).addEventListener("click", function () {
        var ids = picked("h", here); if (!ids.length) return toast("Marque o que quer tirar", true);
        api("catalog.bulk", { table: tbl, ids: ids, op: "update", patch: { category_id: null } }).then(function () { toast(ids.length + " tirado(s) da categoria"); loadHere(); }).catch(function (e) { toast(e.message, true); });
      });
      loadHere();
    }
    $(".k", pg).addEventListener("change", function (e) { kind = e.target.value; load(); });
    $('[data-a="new"]').addEventListener("click", function () { edit(null); });
    load();
  }

  // ------------------------------------------------------------ ajustes
  function viewAjustes() {
    var pg = page("Ajustes");
    var s = S.me.settings;
    pg.innerHTML = '<div class="box" style="max-width:560px"><label>Nome do servidor</label><input name="server_name" value="' + esc(s.server_name) + '">' +
      '<div class="grid2"><div><label>Duração do teste grátis (horas)</label><input name="trial_hours" type="number" value="' + s.trial_hours + '"></div>' +
      '<div><label>Máximo de testes por revendedor em 24 h</label><input name="trial_daily_limit" type="number" value="' + s.trial_daily_limit + '"></div></div>' +
      '<label>Planos (meses e quantos créditos custam ao revendedor)</label><div class="plans"></div><button class="btn s addp" style="margin-top:6px">+ Plano</button>' +
      '<div style="margin-top:16px"><button class="btn p sv">Salvar</button></div></div>' +
      '<div class="box" style="max-width:560px"><b>Endereço do servidor (Xtream)</b><div class="copy" style="margin-top:8px"><input readonly value="' + esc(S.me.server) + '"><button class="btn s cp">Copiar</button></div></div>';
    var plans = (s.credit_plans || []).slice();
    function drawPlans() {
      $(".plans", pg).innerHTML = plans.map(function (p, i) {
        return '<div class="grid2" style="margin-bottom:6px"><input type="number" min="1" data-m="' + i + '" value="' + p.months + '" placeholder="Meses"><div style="display:flex;gap:6px"><input type="number" min="0" data-c="' + i + '" value="' + p.credits + '" placeholder="Créditos"><button class="btn s d" data-x="' + i + '">✕</button></div></div>';
      }).join("");
      $$("[data-x]", pg).forEach(function (b) { b.addEventListener("click", function () { plans.splice(+b.getAttribute("data-x"), 1); drawPlans(); }); });
    }
    drawPlans();
    $(".addp", pg).addEventListener("click", function () { readPlans(); plans.push({ months: 1, credits: 1 }); drawPlans(); });
    function readPlans() { plans = plans.map(function (p, i) { return { months: +($('[data-m="' + i + '"]', pg).value) || 1, credits: +($('[data-c="' + i + '"]', pg).value) || 0 }; }); }
    $(".cp", pg).addEventListener("click", function () { copy(S.me.server); });
    $(".sv", pg).addEventListener("click", function () {
      readPlans();
      api("settings.save", { settings: { server_name: val(pg, "server_name"), trial_hours: +val(pg, "trial_hours"), trial_daily_limit: +val(pg, "trial_daily_limit"), credit_plans: plans } })
        .then(function (r) { S.me.settings = r.settings; toast("Ajustes salvos"); }).catch(function (e) { toast(e.message, true); });
    });
  }

  function viewEstoque() {
    var pg = page("Estoque de listas");
    pg.innerHTML = '<iframe src="pool.html" title="Estoque de listas" style="width:100%;height:calc(100vh - 170px);border:0;border-radius:12px;background:transparent"></iframe>';
  }

  // ============================================================ rotas
  var ROUTES = {
    inicio: viewInicio, info: viewInfo, avisos: viewAvisos, novos: viewNovos,
    clientes: function () { viewClientes(); }, testes: function () { viewClientes({ filter: "trial", title: "Testes" }); }, vencidos: function () { viewClientes({ filter: "expired", title: "Clientes vencidos" }); },
    "cliente-novo": function () { viewClientes({ create: "new" }); }, "teste-novo": function () { viewClientes({ filter: "trial", title: "Testes", create: "trial" }); },
    "teste-rapido": function () { viewClientes({ filter: "trial", title: "Testes" }); quickTest(); }, revendedores: viewRevendedores, conta: viewConta, fornecedor: viewImportar, acessos: viewImportar, importar: viewImportar,
    estoque: viewEstoque, canais: function () { viewStreams("live"); }, filmes: function () { viewStreams("movie"); }, series: viewSeries, categorias: viewCategorias, ajustes: viewAjustes,
  };
  var ADMIN_ONLY = { revendedores: 1, fornecedor: 1, acessos: 1, importar: 1, canais: 1, filmes: 1, series: 1, categorias: 1, ajustes: 1, estoque: 1 };

  function render() {
    if (!S.session) return renderLogin();
    if (!S.me) {
      $("#app").innerHTML = '<div class="empty" style="margin-top:20vh">Carregando…</div>';
      return loadMe().then(render).catch(function (e) { toast(e.message, true); logout(); });
    }
    var r = (location.hash || "#inicio").slice(1);
    if (!ROUTES[r] || (ADMIN_ONLY[r] && S.me.role !== "admin")) r = "inicio";
    if (!$(".shell")) renderShell();
    $$(".nav a[data-r]").forEach(function (a) { var on = a.getAttribute("data-r") === r; a.classList.toggle("on", on); if (on && a.closest(".grp")) a.closest(".grp").classList.add("on"); });
    $(".shell").classList.remove("open");
    S.route = r;
    ROUTES[r]();
  }
  window.addEventListener("hashchange", render);
  S.session = loadSession();
  render();
})();
