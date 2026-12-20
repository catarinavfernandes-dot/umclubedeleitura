// Clube de Leitura: site estático (GitHub Pages) com dados no Supabase.
const MESES = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
const CORES = [["#b23a48","#5c1a2b"],["#d98c1f","#7a3f0b"],["#2f6f5e","#123a30"],["#3a56b0","#1b2660"],["#7a2f6b","#3a1233"],["#4d5b6e","#1a2230"],["#c9654a","#6e2a1c"],["#6b5b2e","#2b2410"],["#3b7d8c","#123842"],["#9c2f3a","#3d1218"],["#1f3b73","#0a1330"],["#5b7f3a","#1f3010"]];
const cfg = window.CLUBE_CONFIG || {};
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v, d = 1) => (v == null || v === "" || isNaN(v)) ? null : Number(v).toFixed(d).replace(".", ",");
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const safeUrl = (u) => (typeof u === "string" && /^https:\/\//i.test(u)) ? u : null;

/* ---------------- dados ---------------- */
const S = { books: [], scores: [], members: [], rounds: [], votes: [] };
let db = null;
let code = localStorage.getItem("clube_code") || "";
let codeOk = false;

async function initBackend() {
  if (cfg.supabaseUrl && cfg.supabaseKey) {
    const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm");
    db = createClient(cfg.supabaseUrl, cfg.supabaseKey);
  }
}

async function loadAll() {
  if (!db) {
    // Sem base de dados ligada: mostra o arquivo importado, só leitura.
    const r = await fetch("data/arquivo.json");
    const j = await r.json();
    Object.assign(S, j, { rounds: [], votes: [] });
    return;
  }
  const page = async (t, sel = "*") => {
    let out = [], from = 0;
    for (;;) {
      const { data, error } = await db.from(t).select(sel).range(from, from + 999);
      if (error) throw error;
      out = out.concat(data);
      if (data.length < 1000) return out;
      from += 1000;
    }
  };
  const [books, scores, members, rounds] = await Promise.all([page("books"), page("scores"), page("members"), page("rounds")]);
  Object.assign(S, { books, scores, members, rounds });
  const open = rounds.filter((r) => r.status === "aberta").map((r) => r.id);
  S.votes = open.length ? (await db.from("live_votes").select("*").in("round_id", open)).data || [] : [];
}

async function rpc(fn, args) {
  if (!db) throw new Error("A base de dados ainda não está ligada.");
  const { data, error } = await db.rpc(fn, { code, ...args });
  if (error) throw new Error(error.message);
  return data;
}

async function checkCode(c) {
  if (!db) return false;
  const { data } = await db.rpc("check_code", { code: c });
  return !!data;
}

function subscribe() {
  if (!db) return;
  let t;
  const refresh = () => { clearTimeout(t); t = setTimeout(async () => { await loadAll(); render(); }, 250); };
  db.channel("clube")
    .on("postgres_changes", { event: "*", schema: "public", table: "live_votes" }, refresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "books" }, refresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "rounds" }, refresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "scores" }, refresh)
    .subscribe();
}

/* ---------------- cálculos ---------------- */
const scoresOf = (id) => S.scores.filter((s) => s.book_id === id);
function clubScore(b) {
  const sc = scoresOf(b.id);
  if (sc.length) return { v: sc.reduce((a, s) => a + Number(s.score), 0) / sc.length, n: sc.length };
  return b.club_score != null ? { v: Number(b.club_score), n: 0 } : null;
}
const monthBooks = (y, m) => S.books.filter((b) => b.year === y && b.month === m);
const ord = (a, b) => b.year - a.year || b.month - a.month;
function timesNominated(b) {
  const k = norm(b.title);
  return S.books.filter((x) => norm(x.title) === k).length;
}
const wasRead = (b) => S.books.some((x) => x.status === "lido" && norm(x.title) === norm(b.title));
const goodreadsLink = (b) => safeUrl(b.goodreads_url) || "https://www.goodreads.com/search?q=" + encodeURIComponent(b.title + " " + (b.author || ""));

/* ---------------- capas (Open Library) ---------------- */
const coverCache = JSON.parse(localStorage.getItem("clube_capas") || "{}");
const coverQueue = [];
let coverBusy = 0;
function coverFor(b) {
  if (safeUrl(b.cover_url)) return b.cover_url;
  const c = coverCache[norm(b.title + " " + b.author)];
  return c ? "https://covers.openlibrary.org/b/id/" + c + "-M.jpg" : null;
}
function wantCover(b, el) {
  const k = norm(b.title + " " + b.author);
  if (safeUrl(b.cover_url) || k in coverCache) return;
  coverQueue.push([b, k, el]);
  pumpCovers();
}
function pumpCovers() {
  while (coverBusy < 3 && coverQueue.length) {
    const [b, k, el] = coverQueue.shift();
    if (k in coverCache) { paintCover(el, b); continue; }
    coverBusy++;
    const q = new URLSearchParams({ title: b.title.replace(/\(.*?\)/g, ""), author: b.author || "", limit: "1", fields: "cover_i" });
    fetch("https://openlibrary.org/search.json?" + q)
      .then((r) => r.json())
      .then((j) => { coverCache[k] = j.docs?.[0]?.cover_i || 0; })
      .catch(() => {})
      .finally(() => {
        coverBusy--;
        try { localStorage.setItem("clube_capas", JSON.stringify(coverCache)); } catch {}
        paintCover(el, b);
        pumpCovers();
      });
  }
}
function paintCover(el, b) {
  const u = coverFor(b);
  if (!u || !el.isConnected) return;
  const img = new Image();
  img.alt = "Capa de " + b.title;
  img.onload = () => { if (img.naturalWidth > 2) el.replaceChildren(...[...el.children].filter((c) => c.classList.contains("mo")), img); };
  img.src = u;
}
const io = new IntersectionObserver((ents) => {
  for (const e of ents) if (e.isIntersecting) {
    io.unobserve(e.target);
    const b = S.books.find((x) => x.id === Number(e.target.dataset.cover));
    if (b) { if (coverFor(b)) paintCover(e.target, b); else wantCover(b, e.target); }
  }
}, { rootMargin: "300px" });
function coverHTML(b, label) {
  const c = CORES[b.id % CORES.length];
  return `<div class="cv" data-cover="${b.id}" style="background:linear-gradient(155deg,${c[0]},${c[1]})">
    ${label ? `<span class="mo">${esc(label)}</span>` : ""}
    <div class="ph"><span class="a">${esc(b.author)}</span><span class="t">${esc(b.title.split(":")[0])}</span></div></div>`;
}

/* ---------------- vistas ---------------- */
const view = $("#view");
function route() { return (location.hash.replace(/^#\/?/, "").split("/")[0]) || "lidos"; }

function render() {
  const r = route();
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.v === r));
  $("#liveDot").hidden = !S.rounds.some((x) => x.status === "aberta");
  $("#lockBtn").classList.toggle("on", codeOk);
  $("#lockBtn").textContent = codeOk ? "🔓" : "🔒";
  const keep = document.activeElement?.id;
  ({ lidos: vLidos, nomeados: vNomeados, votacoes: vVotacoes, reuniao: vReuniao }[r] || vLidos)();
  view.querySelectorAll("[data-cover]").forEach((el) => io.observe(el));
  if (keep && document.getElementById(keep) && keep.startsWith("f_")) document.getElementById(keep).focus();
}

function vLidos() {
  const lidos = S.books.filter((b) => b.status === "lido").sort(ord);
  const scored = lidos.map((b) => [b, clubScore(b)]).filter((x) => x[1]);
  const best = scored.sort((a, b) => b[1].v - a[1].v)[0];
  const years = [...new Set(lidos.map((b) => b.year))];
  let h = `<div class="stats">
    <div class="stat"><b>${lidos.length}</b><span>livros lidos</span></div>
    <div class="stat"><b>${S.books.filter((b) => b.status === "nomeado").length}</b><span>livros nomeados que não ganharam</span></div>
    ${best ? `<div class="stat" title="Só ${scored.length} dos ${lidos.length} livros lidos têm nota do clube registada."><b>★ ${num(best[1].v)}</b><span>melhor nota do clube: ${esc(best[0].title)}</span><span class="note">entre os ${scored.length} livros com nota registada (de ${lidos.length} lidos)</span></div>` : ""}
  </div>`;
  if (!lidos.length) h += `<p class="empty">Ainda não há livros.</p>`;
  for (const y of years) {
    const ys = lidos.filter((b) => b.year === y);
    const sc = ys.map(clubScore).filter(Boolean);
    const avg = sc.length ? sc.reduce((a, s) => a + s.v, 0) / sc.length : null;
    h += `<h2 class="year">${y} <small>${ys.length} livros${avg ? ` · média do clube ★ ${num(avg)}${sc.length < ys.length ? ` (${sc.length} com nota)` : ""}` : ""}</small></h2><div class="grid">`;
    for (const b of ys) h += cardHTML(b);
    h += `</div>`;
    const livres = S.books.filter((b) => b.year === y && b.status === "livre");
    if (livres.length) {
      const m = livres[0].month;
      h += `<p class="muted" style="margin-top:12px">Em ${MESES[m - 1]} de ${y} cada uma escolheu a sua leitura (${livres.length} livros). <a href="#/votacoes">Ver na lista de votações</a>.</p>`;
    }
  }
  view.innerHTML = h;
}

function cardHTML(b) {
  const sc = clubScore(b);
  return `<button class="card" data-open="${b.id}" type="button">
    ${coverHTML(b, MESES[b.month - 1])}
    <div class="cb"><h3>${esc(b.title)}</h3><div class="au">${esc(b.author)}</div>
      <div class="row">
        ${sc ? `<span><span class="sc">★ ${num(sc.v)}</span> clube</span>` : `<span>sem nota do clube</span>`}
        ${b.goodreads ? `<span><span class="sc">★ ${num(b.goodreads, 2)}</span> Goodreads</span>` : ""}
        ${b.votes ? `<span>${b.votes} voto${b.votes === 1 ? "" : "s"}</span>` : ""}
        ${b.proposed_by ? `<span>proposta de ${esc(b.proposed_by)}</span>` : ""}
      </div></div></button>`;
}

let fN = { q: "", ano: "", ord: "votos" };
function vNomeados() {
  let ls = S.books.filter((b) => b.status === "nomeado");
  const anos = [...new Set(ls.map((b) => b.year))].sort((a, b) => b - a);
  if (fN.ano) ls = ls.filter((b) => b.year === Number(fN.ano));
  if (fN.q) { const q = norm(fN.q); ls = ls.filter((b) => norm(b.title + " " + b.author + " " + b.proposed_by).includes(q)); }
  if (fN.ord === "votos") ls.sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1) || ord(a, b));
  else if (fN.ord === "vezes") ls.sort((a, b) => timesNominated(b) - timesNominated(a) || ord(a, b));
  else if (fN.ord === "titulo") ls.sort((a, b) => a.title.localeCompare(b.title, "pt"));
  else ls.sort(ord);
  let h = `<div class="tools">
    <input type="search" id="f_q" placeholder="Procurar título, autor ou quem propôs" value="${esc(fN.q)}" aria-label="Procurar">
    <select id="f_ano" aria-label="Ano"><option value="">Todos os anos</option>${anos.map((a) => `<option ${String(a) === fN.ano ? "selected" : ""}>${a}</option>`).join("")}</select>
    <select id="f_ord" aria-label="Ordenar">
      ${[["votos", "Mais votados"], ["vezes", "Mais vezes nomeados"], ["data", "Mais recentes"], ["titulo", "Título"]].map(([v, t]) => `<option value="${v}" ${fN.ord === v ? "selected" : ""}>${t}</option>`).join("")}
    </select></div>
    <p class="muted">${ls.length} livros nomeados que não foram escolhidos. Os que voltam a aparecer podem ser boas apostas para a próxima votação.</p>`;
  h += ls.length ? `<div class="list">` + ls.map((b) => {
    const t = timesNominated(b);
    return `<button class="li" type="button" data-open="${b.id}">
      <span><b>${esc(b.title)}</b> <span class="au">· ${esc(b.author)}</span></span>
      <span class="r">${b.votes != null ? `<b class="sc">${b.votes}</b> voto${b.votes === 1 ? "" : "s"}` : "sem registo"}</span>
      <span class="meta"><span class="chip">${MESES[b.month - 1]} ${b.year}</span>
        ${b.proposed_by ? `<span class="chip">proposta de ${esc(b.proposed_by)}</span>` : ""}
        ${t > 1 ? `<span class="chip acc">nomeado ${t}×</span>` : ""}
        ${wasRead(b) ? `<span class="chip">lido noutro mês</span>` : ""}</span></button>`;
  }).join("") + `</div>` : `<p class="empty">Nenhum livro encontrado.</p>`;
  view.innerHTML = h;
  $("#f_q").oninput = (e) => { fN.q = e.target.value; vNomeados(); const i = $("#f_q"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
  $("#f_ano").onchange = (e) => { fN.ano = e.target.value; vNomeados(); };
  $("#f_ord").onchange = (e) => { fN.ord = e.target.value; vNomeados(); };
}

function barsHTML(list, winnerIds) {
  const max = Math.max(1, ...list.map((b) => b.n));
  return `<div class="bars">` + list.map((b) => `
    <div class="bar ${winnerIds.includes(b.id) ? "win" : ""}">
      <span class="lb" title="${esc(b.title)} · ${esc(b.author)}">${winnerIds.includes(b.id) ? "★ " : ""}${esc(b.title)}</span>
      <span class="tr" role="img" aria-label="${b.n} votos"><span class="fl" style="width:${(b.n / max) * 100}%"></span></span>
      <span class="n">${b.n}</span></div>`).join("") + `</div>`;
}

function vVotacoes() {
  const keys = [...new Set(S.books.map((b) => b.year * 100 + b.month))].sort((a, b) => b - a);
  let h = `<p class="muted" style="margin-top:22px">Todas as votações, mês a mês. O livro escolhido aparece destacado com ★.</p>`;
  for (const k of keys) {
    const y = Math.floor(k / 100), m = k % 100;
    const bs = monthBooks(y, m);
    const prop = [...new Set(bs.map((b) => b.proposed_by).filter(Boolean))].join(", ");
    const win = bs.filter((b) => b.status === "lido");
    const hasVotes = bs.some((b) => b.votes != null);
    h += `<section class="month"><h3>${MESES[m - 1][0].toUpperCase() + MESES[m - 1].slice(1)} ${y}</h3>
      <p class="muted">${prop ? "Proposta de " + esc(prop) + " · " : ""}${bs.length} livro${bs.length === 1 ? "" : "s"}${hasVotes ? "" : " · sem registo de votos"}</p>`;
    if (hasVotes) h += barsHTML(bs.map((b) => ({ ...b, n: b.votes || 0 })).sort((a, b) => b.n - a.n), win.map((b) => b.id));
    else h += `<div class="bars">` + bs.sort((a, b) => (b.status === "lido") - (a.status === "lido")).map((b) => `<div class="bar ${b.status === "lido" ? "win" : ""}" style="grid-template-columns:1fr"><span class="lb">${b.status === "lido" ? "★ " : ""}${esc(b.title)} <span class="muted">· ${esc(b.author)}</span></span></div>`).join("") + `</div>`;
    h += `<div class="btns" style="margin-top:10px">${bs.map((b) => "").join("")}<button class="btn" type="button" data-month="${k}" style="padding:6px 12px;font-size:13px">Ver livros</button></div></section>`;
  }
  view.innerHTML = h;
}

/* ---------------- reunião ao vivo ---------------- */
let me = localStorage.getItem("clube_eu") || "";
let picks = new Set();
function vReuniao() {
  const open = S.rounds.filter((r) => r.status === "aberta").sort((a, b) => b.id - a.id)[0];
  let h = "";
  if (!db) {
    view.innerHTML = `<div class="panel"><h2>Reunião</h2><p class="muted">A votação ao vivo fica disponível assim que a base de dados estiver ligada.</p></div>`;
    return;
  }
  if (!codeOk) {
    view.innerHTML = `<div class="panel"><h2>Reunião</h2><p class="muted">Para votar ou abrir uma votação, escreve o código do clube.</p>
      <form class="form" id="codeForm" style="max-width:360px"><label>Código do clube<input id="f_code" type="password" autocomplete="current-password" required></label>
      <div class="btns"><button class="btn pri">Entrar</button></div></form></div>`;
    $("#codeForm").onsubmit = async (e) => { e.preventDefault(); await tryCode($("#f_code").value); };
    return;
  }
  if (!open) {
    const now = new Date(); const nx = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const closed = S.rounds.filter((r) => r.status === "fechada").sort((a, b) => b.id - a.id)[0];
    h += `<div class="panel"><h2>Nova votação</h2><p class="muted">Escolhe o mês, quem propõe os livros e quantos votos tem cada pessoa. Depois juntam-se os livros e todas votam no telemóvel.</p>
      <form class="form" id="newRound"><div class="two">
        <label>Mês<select id="f_m">${MESES.map((m, i) => `<option value="${i + 1}" ${i === nx.getMonth() ? "selected" : ""}>${m}</option>`).join("")}</select></label>
        <label>Ano<input id="f_y" type="number" value="${nx.getFullYear()}" min="2020" max="2100"></label>
        <label>Proposta de<input id="f_p" list="membros" placeholder="Nome"></label>
        <label>Votos por pessoa<input id="f_v" type="number" value="1" min="1" max="5"></label>
      </div><div class="btns"><button class="btn pri">Abrir votação</button></div></form>${membersList()}</div>`;
    if (closed) h += `<div class="panel"><h2>Última votação</h2><p class="muted">${MESES[closed.month - 1]} ${closed.year}, já fechada. <button class="btn" type="button" id="reopen" style="padding:4px 10px;font-size:13px">Reabrir</button></p>${barsHTML(S.books.filter((b) => b.round_id === closed.id).map((b) => ({ ...b, n: b.votes || 0 })).sort((a, b) => b.n - a.n), S.books.filter((b) => b.round_id === closed.id && b.status === "lido").map((b) => b.id))}</div>`;
    view.innerHTML = h;
    $("#newRound").onsubmit = async (e) => {
      e.preventDefault();
      await act(() => rpc("open_round", { y: Number($("#f_y").value), m: Number($("#f_m").value), who: $("#f_p").value.trim(), per_person: Number($("#f_v").value) }), "Votação aberta");
    };
    if (closed) $("#reopen").onclick = () => act(() => rpc("reopen_round", { rid: closed.id }), "Votação reaberta");
    return;
  }
  const rb = S.books.filter((b) => b.round_id === open.id);
  const vs = S.votes.filter((v) => v.round_id === open.id);
  const voters = [...new Set(vs.map((v) => v.voter))];
  const mine = vs.filter((v) => v.voter === me).map((v) => v.book_id);
  if (!picks.size && mine.length) picks = new Set(mine);
  const tally = rb.map((b) => ({ ...b, n: vs.filter((v) => v.book_id === b.id).length })).sort((a, b) => b.n - a.n);
  const top = tally[0]?.n || 0;
  const leaders = tally.filter((b) => b.n === top && top > 0);
  h += `<div class="panel"><h2>Votação de ${MESES[open.month - 1]} ${open.year}</h2>
    <p class="muted">${open.proposed_by ? "Proposta de " + esc(open.proposed_by) + " · " : ""}${open.votes_per_person} voto${open.votes_per_person > 1 ? "s" : ""} por pessoa · ${rb.length} livros</p>
    <form class="form" id="addBook"><div class="two">
      <label>Título<input id="f_t" required placeholder="Título do livro"></label>
      <label>Autor<input id="f_a" placeholder="Autor"></label>
    </div><div class="btns"><button class="btn">Juntar livro</button></div></form></div>`;
  h += `<div class="panel"><h2>Votar</h2>
    <form class="form" id="voteForm"><label style="max-width:320px">O meu nome<select id="f_me" required><option value="">Escolhe o teu nome</option>${S.members.filter((m) => m.active).map((m) => `<option ${m.name === me ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label>
    <div class="pick">${rb.length ? rb.map((b) => `<label class="opt ${picks.has(b.id) ? "sel" : ""}"><input type="${open.votes_per_person > 1 ? "checkbox" : "radio"}" name="pk" value="${b.id}" ${picks.has(b.id) ? "checked" : ""}><span><b>${esc(b.title)}</b><br><span class="au">${esc(b.author)}</span></span></label>`).join("") : `<p class="muted">Ainda não há livros nesta votação.</p>`}</div>
    <div class="btns"><button class="btn pri" ${rb.length ? "" : "disabled"}>${mine.length ? "Mudar o meu voto" : "Votar"}</button></div></form>
    <p class="who">${voters.length ? `Já votaram (${voters.length}): ${voters.map(esc).join(", ")}` : "Ainda ninguém votou."}</p></div>`;
  h += `<div class="panel"><h2>Resultados ao vivo</h2>${tally.length ? barsHTML(tally, leaders.length === 1 ? [leaders[0].id] : []) : `<p class="muted">Sem livros.</p>`}
    <form class="form" id="closeForm" style="margin-top:16px"><label style="max-width:420px">Livro escolhido<select id="f_w">${tally.map((b) => `<option value="${b.id}" ${leaders[0]?.id === b.id ? "selected" : ""}>${esc(b.title)} (${b.n})</option>`).join("")}</select></label>
    ${leaders.length > 1 ? `<p class="muted">Há um empate. Escolham o livro antes de fechar.</p>` : ""}
    <div class="btns"><button class="btn pri" ${rb.length ? "" : "disabled"}>Fechar votação e guardar</button></div></form></div>`;
  view.innerHTML = h + membersList();
  $("#addBook").onsubmit = async (e) => {
    e.preventDefault();
    const t = $("#f_t").value.trim(), a = $("#f_a").value.trim();
    if (!t) return;
    await act(() => rpc("add_round_book", { rid: open.id, t, a }), "Livro juntado");
  };
  $("#f_me").onchange = (e) => { me = e.target.value; localStorage.setItem("clube_eu", me); picks = new Set(); vReuniao(); };
  view.querySelectorAll('input[name="pk"]').forEach((i) => i.onchange = () => {
    if (i.type === "radio") picks = new Set([Number(i.value)]);
    else if (i.checked) { if (picks.size >= open.votes_per_person) { i.checked = false; toast(`Só tens ${open.votes_per_person} votos`); return; } picks.add(Number(i.value)); }
    else picks.delete(Number(i.value));
    view.querySelectorAll(".opt").forEach((o) => o.classList.toggle("sel", o.querySelector("input").checked));
  });
  $("#voteForm").onsubmit = async (e) => {
    e.preventDefault();
    if (!me) return toast("Escolhe o teu nome primeiro");
    if (!picks.size) return toast("Escolhe um livro");
    await act(() => rpc("cast_votes", { rid: open.id, who: me, picks: [...picks] }), "Voto registado");
  };
  $("#closeForm").onsubmit = async (e) => {
    e.preventDefault();
    const w = S.books.find((b) => b.id === Number($("#f_w").value));
    if (!w || !confirm(`Fechar a votação com "${w.title}" como livro de ${MESES[open.month - 1]}?`)) return;
    await act(() => rpc("close_round", { rid: open.id, winner: w.id }), "Votação fechada e guardada");
    picks = new Set();
  };
}
const membersList = () => `<datalist id="membros">${S.members.map((m) => `<option>${esc(m.name)}</option>`).join("")}</datalist>`;

/* ---------------- detalhe e edição ---------------- */
const dlg = $("#dlg"), dlgBody = $("#dlgBody");
function openBook(id) {
  const b = S.books.find((x) => x.id === id);
  if (!b) return;
  const sc = clubScore(b), list = scoresOf(b.id).sort((a, c) => a.member.localeCompare(c.member, "pt"));
  const others = monthBooks(b.year, b.month).filter((x) => x.id !== b.id);
  const cv = coverFor(b);
  dlgBody.innerHTML = `<button class="x" type="button" data-close aria-label="Fechar">×</button>
    <div class="dh">${cv ? `<img src="${esc(cv)}" alt="Capa de ${esc(b.title)}">` : ""}<div>
      <span class="lbl">${b.status === "lido" ? "Lido" : b.status === "livre" ? "Escolha livre" : "Nomeado"} · ${MESES[b.month - 1]} ${b.year}</span>
      <h2>${esc(b.title)}</h2><div class="au" style="font-style:italic;color:var(--mut)">${esc(b.author)}</div></div></div>
    <div class="db">
      <div class="kpis">
        <div><span>Nota do clube</span><b class="big">${sc ? "★ " + num(sc.v, 2) : "—"}</b>${sc?.n ? `<span>${sc.n} pontuaç${sc.n === 1 ? "ão" : "ões"}</span>` : ""}</div>
        <div><span>Goodreads</span><b class="big">${b.goodreads ? "★ " + num(b.goodreads, 2) : "—"}</b><a href="${esc(goodreadsLink(b))}" target="_blank" rel="noopener" style="font-size:12.5px">ver no Goodreads ↗</a></div>
        <div><span>Votos</span><b class="big">${b.votes ?? "—"}</b></div>
      </div>
      ${b.proposed_by ? `<div><span class="lbl">Proposta de</span>${esc(b.proposed_by)}</div>` : ""}
      ${b.notes ? `<div><span class="lbl">Notas</span>${esc(b.notes)}</div>` : ""}
      ${list.length ? `<div><span class="lbl">Pontuações</span><div class="scores">${list.map((s) => `<div><span>${esc(s.member)}</span><b>${num(s.score)}</b></div>`).join("")}</div></div>` : ""}
      ${others.length ? `<div><span class="lbl">Nesse mês também foram nomeados</span>${others.map((o) => `<div><a href="#" data-open="${o.id}">${esc(o.title)}</a> <span class="muted">· ${esc(o.author)}${o.votes != null ? ` · ${o.votes} voto${o.votes === 1 ? "" : "s"}` : ""}${o.status === "lido" ? " · lido" : ""}</span></div>`).join("")}</div>` : ""}
      ${codeOk ? `<div class="btns"><button class="btn pri" type="button" data-edit="${b.id}">Editar</button>${b.status !== "nomeado" ? `<button class="btn" type="button" data-score="${b.id}">Pontuar</button>` : ""}</div>`
               : db ? `<p class="muted">Para editar ou pontuar, toca no 🔒 e escreve o código do clube.</p>` : ""}
    </div>`;
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}

function editBook(id) {
  const b = id ? S.books.find((x) => x.id === id) : { year: new Date().getFullYear(), month: new Date().getMonth() + 1, status: "lido" };
  const f = (k, label, type = "text", extra = "") => `<label>${label}<input id="e_${k}" type="${type}" value="${esc(b[k] ?? "")}" ${extra}></label>`;
  dlgBody.innerHTML = `<button class="x" type="button" data-close aria-label="Fechar">×</button>
    <div class="db"><h2 style="margin:6px 0 0;font:700 22px Georgia,serif">${id ? "Editar livro" : "Novo livro"}</h2>
    <form class="form" id="editForm">
      ${f("title", "Título", "text", "required")}${f("author", "Autor")}
      <div class="two">
        <label>Mês<select id="e_month">${MESES.map((m, i) => `<option value="${i + 1}" ${b.month === i + 1 ? "selected" : ""}>${m}</option>`).join("")}</select></label>
        ${f("year", "Ano", "number", 'min="2000" max="2100" required')}
        <label>Estado<select id="e_status">${[["lido", "Lido"], ["nomeado", "Nomeado, não escolhido"], ["livre", "Escolha livre"]].map(([v, t]) => `<option value="${v}" ${b.status === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        ${f("proposed_by", "Proposta de", "text", 'list="membros"')}
        ${f("votes", "Votos", "number", 'min="0" max="99"')}
        ${f("club_score", "Nota do clube (sem pontuações)", "number", 'min="0" max="5" step="0.01"')}
        ${f("goodreads", "Nota Goodreads", "number", 'min="0" max="5" step="0.01"')}
      </div>
      ${f("goodreads_url", "Link Goodreads", "url", 'placeholder="https://www.goodreads.com/book/show/…"')}
      ${f("cover_url", "Link da capa (opcional)", "url", 'placeholder="https://…"')}
      <label>Notas<textarea id="e_notes">${esc(b.notes ?? "")}</textarea></label>
      <div class="btns"><button class="btn pri">Guardar</button>${id ? `<button class="btn dng" type="button" id="delBook">Apagar</button>` : ""}</div>
    </form></div>${membersList()}`;
  if (!dlg.open) dlg.showModal();
  $("#editForm").onsubmit = async (e) => {
    e.preventDefault();
    const v = (k) => $("#e_" + k).value.trim();
    const n = (k) => v(k) === "" ? null : Number(v(k));
    const payload = { id: id || null, title: v("title"), author: v("author"), month: n("month"), year: n("year"), status: v("status"),
      proposed_by: v("proposed_by"), votes: n("votes"), club_score: n("club_score"), goodreads: n("goodreads"),
      goodreads_url: v("goodreads_url"), cover_url: v("cover_url"), notes: v("notes") };
    const nid = await act(() => rpc("save_book", { b: payload }), "Guardado");
    if (nid != null) openBook(Number(nid));
  };
  if (id) $("#delBook").onclick = async () => {
    if (!confirm(`Apagar "${b.title}"? Isto não se pode desfazer.`)) return;
    await act(() => rpc("delete_book", { book: id }), "Apagado");
    dlg.close();
  };
}

function scoreBook(id) {
  const b = S.books.find((x) => x.id === id);
  const cur = (who) => scoresOf(id).find((s) => s.member === who)?.score ?? "";
  dlgBody.innerHTML = `<button class="x" type="button" data-close aria-label="Fechar">×</button>
    <div class="db"><h2 style="margin:6px 0 0;font:700 22px Georgia,serif">Pontuar ${esc(b.title)}</h2>
    <form class="form" id="scoreForm"><div class="two">
      <label>Sócia<select id="s_who" required><option value="">Escolhe</option>${S.members.map((m) => `<option ${m.name === me ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label>
      <label>Pontuação (0 a 5)<input id="s_val" type="number" min="0" max="5" step="0.1" value="${esc(cur(me))}"></label>
    </div><p class="muted">Deixa a pontuação vazia para apagar.</p>
    <div class="btns"><button class="btn pri">Guardar</button><button class="btn" type="button" data-open="${id}">Voltar</button></div></form></div>`;
  $("#s_who").onchange = (e) => { $("#s_val").value = cur(e.target.value); };
  $("#scoreForm").onsubmit = async (e) => {
    e.preventDefault();
    const who = $("#s_who").value, raw = $("#s_val").value;
    me = who; localStorage.setItem("clube_eu", me);
    const ok = await act(() => rpc("save_score", { book: id, who, val: raw === "" ? null : Number(raw) }), "Pontuação guardada");
    if (ok !== undefined) openBook(id);
  };
}

/* ---------------- código do clube ---------------- */
async function tryCode(c) {
  if (await checkCode(c)) {
    code = c; codeOk = true; localStorage.setItem("clube_code", c);
    toast("Código certo. Já podes editar e votar.");
    render();
    return true;
  }
  toast(db ? "Código errado" : "A base de dados ainda não está ligada");
  return false;
}
$("#lockBtn").onclick = () => {
  if (codeOk) {
    dlgBody.innerHTML = `<button class="x" type="button" data-close aria-label="Fechar">×</button><div class="db">
      <h2 style="margin:6px 0 0;font:700 22px Georgia,serif">Modo de edição</h2>
      <p>Podes editar qualquer livro abrindo-o, juntar um livro novo ou sair do modo de edição neste aparelho.</p>
      <div class="btns"><button class="btn pri" type="button" id="newBook">Juntar livro</button><button class="btn" type="button" id="logout">Sair</button></div></div>`;
    dlg.showModal();
    $("#newBook").onclick = () => editBook(null);
    $("#logout").onclick = () => { code = ""; codeOk = false; localStorage.removeItem("clube_code"); dlg.close(); render(); };
    return;
  }
  dlgBody.innerHTML = `<button class="x" type="button" data-close aria-label="Fechar">×</button><div class="db">
    <h2 style="margin:6px 0 0;font:700 22px Georgia,serif">Código do clube</h2>
    <p class="muted">Com o código podes editar livros, pontuar e votar nas reuniões.</p>
    <form class="form" id="lockForm"><label>Código<input id="l_code" type="password" autocomplete="current-password" required></label>
    <div class="btns"><button class="btn pri">Entrar</button></div></form></div>`;
  dlg.showModal();
  $("#lockForm").onsubmit = async (e) => { e.preventDefault(); if (await tryCode($("#l_code").value)) dlg.close(); };
};

/* ---------------- utilitários ---------------- */
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2600); }
let busy = false;
async function act(fn, ok) {
  if (busy) return;
  busy = true;
  try { const r = await fn(); toast(ok); await loadAll(); render(); return r ?? null; }
  catch (e) { toast(e.message || "Algo correu mal"); }
  finally { busy = false; }
}

document.addEventListener("click", (e) => {
  const o = e.target.closest("[data-open]");
  if (o) { e.preventDefault(); openBook(Number(o.dataset.open)); return; }
  if (e.target.closest("[data-close]")) { dlg.close(); return; }
  const ed = e.target.closest("[data-edit]"); if (ed) { editBook(Number(ed.dataset.edit)); return; }
  const sc = e.target.closest("[data-score]"); if (sc) { scoreBook(Number(sc.dataset.score)); return; }
  const mo = e.target.closest("[data-month]");
  if (mo) { const k = Number(mo.dataset.month); const bs = monthBooks(Math.floor(k / 100), k % 100); const w = bs.find((b) => b.status === "lido") || bs[0]; if (w) openBook(w.id); }
});
dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); });

(async () => {
  try {
    await initBackend();
    await loadAll();
    if (code && db) codeOk = await checkCode(code);
    render();
    subscribe();
  } catch (e) {
    view.innerHTML = `<p class="empty">Não foi possível carregar os livros. Tenta outra vez daqui a pouco.</p>`;
    console.error(e);
  }
})();
