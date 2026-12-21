// Um Clube de Leitura: site estático (GitHub Pages) com dados no Supabase.
const MESES = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
const CORES = [["#1a4a8c","#0b2a55"],["#e0443a","#9c1f1b"],["#4a86d6","#24579e"],["#f29a2e","#c2620f"],["#2c3e66","#141e36"],["#7d2a3c","#46121f"]];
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
let codeOk = false, isAdmin = false;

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

// null = a base de dados ainda não tem códigos separados (antes da Migration 02)
async function checkAdmin(c) {
  if (!db) return false;
  const { data, error } = await db.rpc("check_admin", { code: c });
  if (error) return null;
  return !!data;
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
const pagesN = (b) => { const m = String(b.pages || "").replace(/[.\s](?=\d{3})/g, "").match(/\d+/); return m ? Number(m[0]) : null; };
const ord = (a, b) => b.year - a.year || b.month - a.month;
function timesNominated(b) {
  const k = norm(b.title);
  return S.books.filter((x) => norm(x.title) === k).length;
}
const wasRead = (b) => S.books.some((x) => x.status === "lido" && norm(x.title) === norm(b.title));
// pesquisa nas lojas: sem pontuação (a Wook não encontra nada com vírgulas) e com "+" nos espaços (a Bertrand recusa "%20")
const shopQ = (t, a) => encodeURIComponent(`${t} ${a || ""}`.replace(/[^\p{L}\p{N}\s'-]/gu, " ").replace(/\s+/g, " ").trim()).replace(/%20/g, "+");
const shops = (b) => {
  const pt = safeUrl(b.buy_pt), en = safeUrl(b.buy_en);
  const out = [[pt || "https://www.wook.pt/pesquisa?keyword=" + shopQ(b.title, b.author), "PT"]];
  if (!pt || !/bertrand/.test(pt)) out.push(["https://www.bertrand.pt/pesquisa/" + shopQ(b.title, b.author), "PT"]);
  out.push([en || "https://www.waterstones.com/books/search/term/" + shopQ(b.original_title || b.title, b.author), "EN"]);
  return out;
};
const shopName = (u, d) => /bertrand/.test(u) ? "Bertrand" : /wook/.test(u) ? "Wook" : /continente/.test(u) ? "Continente" : /fnac/.test(u) ? "Fnac" : /waterstones/.test(u) ? "Waterstones" : /amazon/.test(u) ? "Amazon" : d;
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
  if (el.classList.contains("dthumb")) { img.className = "zoomable"; img.title = "Ver capa maior"; img.tabIndex = 0; }
  img.onload = () => { if (img.naturalWidth > 2) el.classList.add("has-img"), el.replaceChildren(...[...el.children].filter((c) => c.classList.contains("mo") || c.classList.contains("now")), img); };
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

/* ---------------- prazos ---------------- */
const pad = (n) => String(n).padStart(2, "0");
function fmtDeadline(iso) {
  const d = new Date(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} às ${pad(d.getHours())}h${pad(d.getMinutes())}`;
}
function remaining(iso) {
  let t = Math.max(0, Math.floor((new Date(iso) - Date.now()) / 1000));
  if (!t) return "urnas fechadas";
  const d = Math.floor(t / 86400); t %= 86400;
  const h = Math.floor(t / 3600); t %= 3600;
  const m = Math.floor(t / 60), s = t % 60;
  return "faltam " + (d ? d + "d " : "") + `${pad(h)}h ${pad(m)}m ${pad(s)}s`;
}
const isClosed = (r) => r.closes_at && new Date(r.closes_at) <= Date.now();
setInterval(() => document.querySelectorAll("[data-cd]").forEach((el) => { el.textContent = remaining(el.dataset.cd); }), 1000);
const toLocalInput = (iso) => { if (!iso) return ""; const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fromLocalInput = (v) => v ? new Date(v).toISOString() : null;

/* próximos meses: votações abertas e o mês seguinte ainda sem livro */
function upcoming() {
  const out = S.rounds.filter((r) => r.status === "aberta").map((r) => ({ year: r.year, month: r.month, round: r }));
  const keys = S.books.filter((b) => b.status !== "nomeado").map((b) => b.year * 12 + b.month - 1)
    .concat(out.map((u) => u.year * 12 + u.month - 1));
  if (keys.length && !out.length) {
    const nk = Math.max(...keys) + 1, y = Math.floor(nk / 12), m = (nk % 12) + 1;
    if (!out.some((u) => u.year === y && u.month === m)) out.push({ year: y, month: m, round: null });
  }
  return out.sort((a, b) => b.year - a.year || b.month - a.month);
}
function futureCardHTML(u) {
  const label = MESES[u.month - 1];
  if (!u.round) return `<a class="card future" href="#/reuniao">
    <div class="cv fut"><span class="mo">${label}</span><img class="masc" src="mascote.png" alt="A mascote do clube de olhos vendados"><span class="nts">nothing to see yet</span></div>
    <div class="cb"><h3>Por decidir</h3><div class="au">${label[0].toUpperCase() + label.slice(1)} de ${u.year}</div>
    <div class="row"><span>Ainda sem livro. Toca para ir à votação.</span></div></div></a>`;
  const r = u.round, n = S.books.filter((b) => b.round_id === r.id).length;
  const status = r.closes_at
    ? (isClosed(r) ? `<span>As urnas fecharam a ${fmtDeadline(r.closes_at)}. À espera do resultado.</span>`
                   : `<span>As urnas fecham a ${fmtDeadline(r.closes_at)}</span><span class="cd" data-cd="${esc(r.closes_at)}">${remaining(r.closes_at)}</span>`)
    : `<span>Votação a decorrer</span>`;
  return `<button class="card future delib" type="button" data-round="${r.id}">
    <div class="cv fut delib"><span class="mo">${label}</span><div class="q">🗳️</div></div>
    <div class="cb"><span class="lbl">Em deliberação</span><h3>${n} livro${n === 1 ? "" : "s"} a votos</h3>
    <div class="row col">${status}</div></div></button>`;
}
function openRoundList(rid) {
  const r = S.rounds.find((x) => x.id === rid);
  if (!r) return;
  const rb = S.books.filter((b) => b.round_id === rid);
  dlgBody.innerHTML = `<button class="x" type="button" data-close aria-label="Fechar">×</button>
    <div class="db"><span class="lbl">Em deliberação · ${MESES[r.month - 1]} ${r.year}</span>
    <h2 style="margin:0;font:700 24px "Source Serif 4",Georgia,serif">Livros a votos</h2>
    ${r.proposed_by ? `<div class="muted">Proposta de ${esc(r.proposed_by)}</div>` : ""}
    ${r.closes_at ? `<div>${isClosed(r) ? `As urnas fecharam a ${fmtDeadline(r.closes_at)}.` : `As urnas fecham a ${fmtDeadline(r.closes_at)} · <b data-cd="${esc(r.closes_at)}">${remaining(r.closes_at)}</b>`}</div>` : ""}
    ${rb.length ? `<ol class="cands">${rb.map((b) => `<li><b>${esc(b.title)}</b> <span class="muted">· ${esc(b.author)}</span> <a href="${esc(goodreadsLink(b))}" target="_blank" rel="noopener" class="muted">Goodreads ↗</a></li>`).join("")}</ol>` : `<p class="muted">Ainda não há livros nesta votação.</p>`}
    <div class="btns"><a class="btn pri" href="#/reuniao" data-close style="text-decoration:none">Ir votar</a></div></div>`;
  if (!dlg.open) dlg.showModal();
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
  $("#navSocias").hidden = !isAdmin;
  ({ lidos: vLidos, nomeados: vNomeados, votacoes: vVotacoes, reuniao: vReuniao, socias: vSocias }[r] || vLidos)();
  view.querySelectorAll("[data-cover]").forEach((el) => io.observe(el));
  if (keep && document.getElementById(keep) && keep.startsWith("f_")) document.getElementById(keep).focus();
}

let popOpen = "";
const svg = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO = {
  filtro: svg('<path d="M3 5h18l-7 8.5V19l-4 2v-7.5z"/>'),
  lista: svg('<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>'),
  olho: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  olhoFechado: svg('<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a10 10 0 0 0 4.4-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
  galeria: svg('<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>'),
};
document.addEventListener("click", () => { if (popOpen) { popOpen = ""; document.querySelectorAll(".pop").forEach((p) => { p.hidden = true; }); document.querySelectorAll("[data-pop]").forEach((b) => b.setAttribute("aria-expanded", "false")); } });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && popOpen) document.body.click(); });
let fL = { q: "", ano: "", prop: "", nota: "", ord: "data", vista: localStorage.getItem("clube_vista") || "galeria" };
function vLidos() {
  const todos = S.books.filter((b) => b.status === "lido").sort(ord);
  const scored = todos.map((b) => [b, clubScore(b)]).filter((x) => x[1]);
  // empate na nota mostrada (1 casa decimal): ganha o livro com mais pontuações
  const r1 = (s) => Math.round(s.v * 10);
  const best = [...scored].sort((a, b) => r1(b[1]) - r1(a[1]) || b[1].n - a[1].n || b[1].v - a[1].v)[0];
  const anos = [...new Set(todos.map((b) => b.year))];
  const props = [...new Set(todos.map((b) => b.proposed_by).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt"));
  let lidos = todos;
  if (fL.ano) lidos = lidos.filter((b) => b.year === Number(fL.ano));
  if (fL.prop) lidos = lidos.filter((b) => b.proposed_by === fL.prop);
  if (fL.nota === "com") lidos = lidos.filter((b) => clubScore(b));
  if (fL.nota === "sem") lidos = lidos.filter((b) => !clubScore(b));
  if (fL.q) { const q = norm(fL.q); lidos = lidos.filter((b) => norm([b.title, b.original_title, b.author, b.proposed_by, b.genre].join(" ")).includes(q)); }
  const sv = (b) => clubScore(b)?.v ?? -1;
  if (fL.ord === "clube") lidos = [...lidos].sort((a, b) => sv(b) - sv(a) || ord(a, b));
  else if (fL.ord === "goodreads") lidos = [...lidos].sort((a, b) => (b.goodreads ?? -1) - (a.goodreads ?? -1) || ord(a, b));
  else if (fL.ord === "votos") lidos = [...lidos].sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1) || ord(a, b));
  else if (fL.ord === "antigos") lidos = [...lidos].sort((a, b) => ord(b, a) || a.id - b.id);
  else if (fL.ord === "titulo") lidos = [...lidos].sort((a, b) => a.title.localeCompare(b.title, "pt"));
  const filtered = fL.q || fL.ano || fL.prop || fL.nota;
  const grouped = fL.ord === "data";
  const fut = grouped && !filtered ? upcoming() : [];
  const nAct = [fL.ano, fL.prop, fL.nota].filter(Boolean).length + (fL.ord !== "data" ? 1 : 0);
  const opt = (v, t, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? "selected" : ""}>${esc(t)}</option>`;
  const pri = todos.length ? todos.reduce((a, b) => (b.year * 12 + b.month < a.year * 12 + a.month ? b : a)) : null;
  const desde = pri ? `${MESES[pri.month - 1]} ${pri.year}` : "";
  const cur = S.books.find((x) => x.id === readingNow());
  const nm = cur ? new Date(cur.year, cur.month, 1) : null; // encontro: mês a seguir ao livro que estamos a ler
  const nomeados = S.books.filter((b) => b.status === "nomeado").length;
  let h = `<div class="stats">
    ${cur ? `<div class="stat click sc-now" data-open="${cur.id}" role="button" tabindex="0" title="Abrir ${esc(cur.title)}">
      <span class="th" data-cover="${cur.id}" style="background:linear-gradient(155deg,${CORES[cur.id % CORES.length][0]},${CORES[cur.id % CORES.length][1]})"></span>
      <div><span class="hl">A ler agora</span><b class="ht">${esc(cur.title)}</b><span class="ha">${esc(cur.author)}</span></div></div>` : ""}
    <div class="stat"><b>${todos.length} <small>livros lidos</small></b><span>de ${todos.length + nomeados} nomeados${desde ? ` · desde ${desde}` : ""}</span></div>
    ${best ? `<div class="stat click" data-open="${best[0].id}" role="button" tabindex="0" title="Abrir ${esc(best[0].title)}"><b>★ ${num(best[1].v)}</b><span>melhor nota do clube: ${esc(best[0].title)}</span></div>` : ""}
    ${nm ? `<div class="stat"><span class="hl">Próximo encontro</span><b class="ht">${MESES[nm.getMonth()][0].toUpperCase() + MESES[nm.getMonth()].slice(1)} ${nm.getFullYear()}</b><span>Data a definir · <button class="linkbtn cal" type="button" disabled title="Fica disponível quando houver data">+ calendário</button></span></div>` : ""}
  </div>
  <div class="tools">
    <input type="search" id="f_lq" placeholder="Procurar título, autor, género ou quem propôs" value="${esc(fL.q)}" aria-label="Procurar">
    <div class="pop-wrap">
      <button type="button" class="popbtn ico${nAct ? " act" : ""}" data-pop="filtros" aria-expanded="${popOpen === "filtros"}" aria-label="Filtrar e ordenar" title="Filtrar e ordenar">${ICO.filtro}${nAct ? `<span class="badge">${nAct}</span>` : ""}</button>
      <div class="pop" id="pop_filtros" ${popOpen === "filtros" ? "" : "hidden"}>
        <label>Ano<select id="f_lano">${opt("", "Todos os anos", fL.ano)}${anos.map((a) => opt(a, a, fL.ano)).join("")}</select></label>
        <label>Proposta de<select id="f_lprop">${opt("", "Todas as propostas", fL.prop)}${props.map((p) => opt(p, p, fL.prop)).join("")}</select></label>
        <label>Nota do clube<select id="f_lnota">${opt("", "Com e sem nota", fL.nota)}${opt("com", "Com nota do clube", fL.nota)}${opt("sem", "Sem nota do clube", fL.nota)}</select></label>
        <label>Ordenar por<select id="f_lord">${[["data", "Data: mais recentes"], ["antigos", "Data: mais antigos"], ["clube", "Nota do clube"], ["goodreads", "Nota Goodreads"], ["votos", "Mais votados"], ["titulo", "Título"]].map(([v, t]) => opt(v, t, fL.ord)).join("")}</select></label>
        ${grouped ? `<button type="button" class="alltg" id="allYears"></button>` : ""}
        ${nAct ? `<button type="button" class="linkbtn" id="f_clear">Limpar filtros</button>` : ""}
      </div>
    </div>
    <button type="button" class="popbtn ico" id="vistaTg" aria-label="${fL.vista === "galeria" ? "Mudar para lista" : "Mudar para galeria"}" title="${fL.vista === "galeria" ? "Ver em lista" : "Ver em galeria"}">${fL.vista === "galeria" ? ICO.lista : ICO.galeria}</button>
  </div>
  ${filtered ? `<p class="muted">${lidos.length} de ${todos.length} livros.</p>` : ""}`;
  const block = (bs, fs = []) => fL.vista === "lista"
    ? `<div class="list">${fs.map(futureRowHTML).join("")}${bs.map(rowHTML).join("")}</div>`
    : `<div class="grid">${fs.map(futureCardHTML).join("")}${bs.map(cardHTML).join("")}</div>`;
  if (!lidos.length && !fut.length) h += `<p class="empty">Nenhum livro encontrado.</p>`;
  else if (!grouped) h += `<div style="margin-top:16px">${block(lidos)}</div>`;
  else {
    const years = [...new Set(fut.map((u) => u.year).concat(lidos.map((b) => b.year)))].sort((a, b) => b - a);
    for (const y of years) {
      const ys = lidos.filter((b) => b.year === y);
      const fy = fut.filter((u) => u.year === y);
      const sc = ys.map(clubScore).filter(Boolean);
      const avg = sc.length ? sc.reduce((a, s) => a + s.v, 0) / sc.length : null;
      const isOpen = yOpen(y, years);
      h += `<details class="yr" data-year="${y}" ${isOpen ? "open" : ""}><summary class="year"><span class="chev" aria-hidden="true"></span>${y} <small>${ys.length ? `${ys.length} livro${ys.length === 1 ? "" : "s"}` : "brevemente"}${avg ? ` · média do clube ★ ${num(avg)}${sc.length < ys.length ? ` (${sc.length} com nota)` : ""}` : ""}</small></summary>`;
      h += block(ys, fy);
      const livres = filtered ? [] : S.books.filter((b) => b.year === y && b.status === "livre");
      if (livres.length) h += `<p class="muted" style="margin-top:12px">Em ${MESES[livres[0].month - 1]} de ${y} cada uma escolheu a sua leitura (${livres.length} livros). <a href="#/votacoes">Ver na lista de votações</a>.</p>`;
      h += `</details>`;
    }
  }
  view.innerHTML = h;
  const keepFocus = () => { const i = $("#f_lq"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
  $("#f_lq").oninput = (e) => { fL.q = e.target.value; vLidos(); keepFocus(); };
  $("#f_lano").onchange = (e) => { fL.ano = e.target.value; vLidos(); };
  $("#f_lprop").onchange = (e) => { fL.prop = e.target.value; vLidos(); };
  $("#f_lnota").onchange = (e) => { fL.nota = e.target.value; vLidos(); };
  $("#f_lord").onchange = (e) => { fL.ord = e.target.value; vLidos(); };
  $("#vistaTg").onclick = () => { fL.vista = fL.vista === "galeria" ? "lista" : "galeria"; localStorage.setItem("clube_vista", fL.vista); vLidos(); };
  view.querySelectorAll("[data-pop]").forEach((bt) => bt.onclick = (e) => { e.stopPropagation(); popOpen = popOpen === bt.dataset.pop ? "" : bt.dataset.pop; view.querySelectorAll(".pop").forEach((p) => { p.hidden = p.id !== "pop_" + popOpen; }); view.querySelectorAll("[data-pop]").forEach((b) => b.setAttribute("aria-expanded", b.dataset.pop === popOpen)); });
  view.querySelectorAll(".pop").forEach((p) => p.onclick = (e) => e.stopPropagation());
  const clr = $("#f_clear"); if (clr) clr.onclick = () => { fL.ano = ""; fL.prop = ""; fL.nota = ""; fL.ord = "data"; vLidos(); };
  view.querySelectorAll("[data-cover]").forEach((el) => io.observe(el));
  const yrs = [...view.querySelectorAll("details.yr")];
  const allBt = $("#allYears");
  const syncAll = () => { if (allBt) allBt.textContent = yrs.some((d) => !d.open) ? "Expandir todos os anos" : "Colapsar todos os anos"; };
  const saveY = () => { if (!filteredNow()) { yrs.forEach((d) => { yState[d.dataset.year] = d.open; }); localStorage.setItem("clube_anos", JSON.stringify(yState)); } };
  yrs.forEach((d) => d.addEventListener("toggle", syncAll));
  yrs.forEach((d) => d.querySelector("summary").addEventListener("click", () => setTimeout(saveY, 0)));
  if (allBt) allBt.onclick = () => { const open = yrs.some((d) => !d.open); yrs.forEach((d) => { d.open = open; }); setTimeout(saveY, 0); };
  syncAll();
}

// anos abertos/fechados na página Lidos (guardado no browser)
let yState = {};
try { yState = JSON.parse(localStorage.getItem("clube_anos") || "{}"); } catch { yState = {}; }
const filteredNow = () => !!(fL.ano || fL.q || fL.prop || fL.nota);
function yOpen(y, years) {
  if (filteredNow()) return true;
  if (y in yState) return yState[y];
  return years.indexOf(y) < 3; // por defeito: os anos mais recentes abertos
}

function rowHTML(b) {
  const sc = clubScore(b);
  return `<button class="li book" type="button" data-open="${b.id}">
    <span class="mo2">${MESES[b.month - 1]} ${b.year}${b.id === readingNow() ? `<br>${NOW_BADGE}` : ""}</span>
    <span><b>${esc(b.title)}</b> <span class="au">· ${esc(b.author)}</span></span>
    <span class="r">${sc ? `<span><b class="sc">★ ${num(sc.v)}</b> clube</span>` : `<span>—</span>`}${b.goodreads ? `<span><b class="sc">★ ${num(b.goodreads, 2)}</b> GR</span>` : ""}${b.votes ? `<span>${b.votes} voto${b.votes === 1 ? "" : "s"}</span>` : ""}</span>
    <span class="meta">${b.genre ? `<span class="chip">${esc(b.genre)}</span>` : ""}${b.proposed_by ? `<span class="chip">proposta de ${esc(b.proposed_by)}</span>` : ""}</span></button>`;
}
function futureRowHTML(u) {
  if (!u.round) return `<a class="li book" href="#/reuniao" style="text-decoration:none"><span class="mo2">${MESES[u.month - 1]} ${u.year}</span><span><b>Por decidir</b> <span class="au">· ainda sem livro</span></span><span class="r">ir à votação →</span></a>`;
  const r = u.round, n = S.books.filter((b) => b.round_id === r.id).length;
  return `<button class="li book" type="button" data-round="${r.id}"><span class="mo2">${MESES[u.month - 1]} ${u.year}</span><span><b>🗳️ Em deliberação</b> <span class="au">· ${n} livro${n === 1 ? "" : "s"} a votos</span></span>
    <span class="r">${r.closes_at ? (isClosed(r) ? "urnas fechadas" : `<span class="cd" data-cd="${esc(r.closes_at)}">${remaining(r.closes_at)}</span>`) : "a decorrer"}</span></button>`;
}

// o livro lido mais recente é o que o clube está a ler agora
function readingNow() {
  return S.books.filter((b) => b.status === "lido").sort((a, b) => b.year - a.year || b.month - a.month || b.id - a.id)[0]?.id;
}
const NOW_BADGE = `<span class="now">A ler agora</span>`;
function cardHTML(b) {
  const sc = clubScore(b);
  return `<button class="card${b.id === readingNow() ? " reading" : ""}" data-open="${b.id}" type="button">
    ${coverHTML(b, MESES[b.month - 1]).replace("</div></div>", b.id === readingNow() ? `</div>${NOW_BADGE}</div>` : "</div></div>")}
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
  else if (fN.ord === "antigos") ls.sort((a, b) => ord(b, a));
  else if (fN.ord === "paginas") ls.sort((a, b) => (pagesN(a) ?? 1e9) - (pagesN(b) ?? 1e9) || a.title.localeCompare(b.title, "pt"));
  else if (fN.ord === "titulo") ls.sort((a, b) => a.title.localeCompare(b.title, "pt"));
  else ls.sort(ord);
  const opt = (v, t, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? "selected" : ""}>${esc(t)}</option>`;
  const nAct = (fN.ano ? 1 : 0) + (fN.ord !== "votos" ? 1 : 0);
  let h = `<div class="tools">
    <input type="search" id="f_q" placeholder="Procurar título, autor ou quem propôs" value="${esc(fN.q)}" aria-label="Procurar">
    <div class="pop-wrap">
      <button type="button" class="popbtn ico${nAct ? " act" : ""}" data-pop="nfiltros" aria-expanded="${popOpen === "nfiltros"}" aria-label="Filtrar e ordenar" title="Filtrar e ordenar">${ICO.filtro}${nAct ? `<span class="badge">${nAct}</span>` : ""}</button>
      <div class="pop" id="pop_nfiltros" ${popOpen === "nfiltros" ? "" : "hidden"}>
        <label>Ano<select id="f_ano">${opt("", "Todos os anos", fN.ano)}${anos.map((a) => opt(a, a, fN.ano)).join("")}</select></label>
        <label>Ordenar por<select id="f_ord">${[["votos", "Mais votados"], ["vezes", "Mais vezes nomeados"], ["data", "Data: mais recentes"], ["antigos", "Data: mais antigos"], ["paginas", "Número de páginas"], ["titulo", "Título"]].map(([v, t]) => opt(v, t, fN.ord)).join("")}</select></label>
        ${nAct ? `<button type="button" class="linkbtn" id="f_nclear">Limpar filtros</button>` : ""}
      </div>
    </div></div>
    <p class="muted">${ls.length === 1 ? "1 livro nomeado que não foi escolhido" : `${ls.length} livros nomeados que não foram escolhidos`}. Os que voltam a aparecer podem ser boas apostas para a próxima votação.</p>`;
  h += ls.length ? `<div class="list">` + ls.map((b) => {
    const t = timesNominated(b);
    const c = CORES[b.id % CORES.length];
    return `<button class="li nom" type="button" data-open="${b.id}">
      <span class="th" data-cover="${b.id}" style="background:linear-gradient(155deg,${c[0]},${c[1]})"></span>
      <span><b>${esc(b.title)}</b> <span class="au">· ${esc(b.author)}</span></span>
      <span class="r">${b.goodreads ? `<span><b class="sc">★ ${num(b.goodreads, 2)}</b> GR</span>` : ""}<span>${b.votes != null ? `<b class="sc">${b.votes}</b> voto${b.votes === 1 ? "" : "s"}` : "sem registo"}</span></span>
      <span class="meta"><span class="chip">${MESES[b.month - 1]} ${b.year}</span>
        ${b.pages ? `<span class="chip">${esc(b.pages)}</span>` : ""}
        ${b.proposed_by ? `<span class="chip">proposta de ${esc(b.proposed_by)}</span>` : ""}
        ${t > 1 ? `<span class="chip acc">nomeado ${t}×</span>` : ""}
        ${wasRead(b) ? `<span class="chip">lido noutro mês</span>` : ""}</span></button>`;
  }).join("") + `</div>` : `<p class="empty">Nenhum livro encontrado.</p>`;
  view.innerHTML = h;
  view.querySelectorAll("[data-cover]").forEach((el) => io.observe(el));
  $("#f_q").oninput = (e) => { fN.q = e.target.value; vNomeados(); const i = $("#f_q"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
  $("#f_ano").onchange = (e) => { fN.ano = e.target.value; vNomeados(); };
  $("#f_ord").onchange = (e) => { fN.ord = e.target.value; vNomeados(); };
  if ($("#f_nclear")) $("#f_nclear").onclick = () => { fN.ano = ""; fN.ord = "votos"; vNomeados(); };
  view.querySelectorAll("[data-pop]").forEach((bt) => bt.onclick = (e) => { e.stopPropagation(); popOpen = popOpen === bt.dataset.pop ? "" : bt.dataset.pop; view.querySelectorAll(".pop").forEach((p) => { p.hidden = p.id !== "pop_" + popOpen; }); view.querySelectorAll("[data-pop]").forEach((b) => b.setAttribute("aria-expanded", b.dataset.pop === popOpen)); });
  view.querySelectorAll(".pop").forEach((p) => p.onclick = (e) => e.stopPropagation());
}

function barsHTML(list, winnerIds) {
  const max = Math.max(1, ...list.map((b) => b.n));
  return `<div class="bars">` + list.map((b) => `
    <div class="bar ${winnerIds.includes(b.id) ? "win" : ""}">
      <a class="lb" href="#" data-open="${b.id}" title="${esc(b.title)} · ${esc(b.author)}">${winnerIds.includes(b.id) ? "★ " : ""}<span class="bt">${esc(b.title)}</span>${b.author ? ` <span class="ba">· ${esc(b.author)}</span>` : ""}</a>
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
    const tot = bs.reduce((s, b) => s + (b.votes || 0), 0);
    // leitura obrigatória ou um livro só: não houve votação
    const semVoto = bs.length === 1 || /obrigat/i.test(prop);
    h += `<section class="month"><h3>${MESES[m - 1][0].toUpperCase() + MESES[m - 1].slice(1)} ${y}</h3>
      <p class="muted">${prop ? (/obrigat/i.test(prop) ? esc(prop[0].toUpperCase() + prop.slice(1)) : "Proposta de " + esc(prop)) + " · " : ""}${bs.length} livro${bs.length === 1 ? "" : "s"}${hasVotes ? ` · ${tot} voto${tot === 1 ? "" : "s"}` : semVoto ? "" : " · sem registo de votos"}</p>`;
    if (hasVotes) h += barsHTML(bs.map((b) => ({ ...b, n: b.votes || 0 })).sort((a, b) => b.n - a.n), win.map((b) => b.id));
    else h += `<div class="bars">` + bs.sort((a, b) => (b.status === "lido") - (a.status === "lido")).map((b) => `<div class="bar ${b.status === "lido" ? "win" : ""}" style="grid-template-columns:1fr"><a class="lb" href="#" data-open="${b.id}">${b.status === "lido" ? "★ " : ""}<span class="bt">${esc(b.title)}</span>${b.author ? ` <span class="ba">· ${esc(b.author)}</span>` : ""}</a></div>`).join("") + `</div>`;
    h += `</section>`;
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
    view.innerHTML = `<div class="panel"><h2>Encontro</h2><p class="muted">A votação ao vivo fica disponível assim que a base de dados estiver ligada.</p></div>`;
    return;
  }
  if (!codeOk) {
    view.innerHTML = `<div class="panel"><h2>Encontro</h2><p class="muted">Para votar, escreve o código do clube.</p>
      <form class="form" id="codeForm" style="max-width:360px"><label>Código do clube<span class="pw"><input id="f_code" type="password" autocomplete="current-password" required><button type="button" class="eye" data-eye aria-label="Mostrar código" title="Mostrar durante 2 segundos">${ICO.olho}</button></span></label>
      <div class="btns"><button class="btn pri">Entrar</button></div></form></div>`;
    $("#codeForm").onsubmit = async (e) => { e.preventDefault(); await tryCode($("#f_code").value); };
    return;
  }
  if (!open && !isAdmin) {
    view.innerHTML = `<div class="panel"><h2>Encontro</h2><p class="muted">Ainda não há nenhuma votação aberta. Quando a administração abrir a do próximo mês, aparece aqui.</p></div>`;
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
        <label>As urnas fecham (opcional)<input id="f_c" type="datetime-local"></label>
      </div><div class="btns"><button class="btn pri">Abrir votação</button></div></form>${membersList()}</div>`;
    if (closed) h += `<div class="panel"><h2>Última votação</h2><div class="rowact"><span class="muted">${MESES[closed.month - 1]} ${closed.year}, já fechada.</span><span class="acts"><button class="btn sm" type="button" id="reopen">Reabrir</button><button class="btn sm dng" type="button" id="delClosed">Apagar</button></span></div>${barsHTML(S.books.filter((b) => b.round_id === closed.id).map((b) => ({ ...b, n: b.votes || 0 })).sort((a, b) => b.n - a.n), S.books.filter((b) => b.round_id === closed.id && b.status === "lido").map((b) => b.id))}</div>`;
    view.innerHTML = h;
    $("#newRound").onsubmit = async (e) => {
      e.preventDefault();
      await act(() => rpc("open_round", { y: Number($("#f_y").value), m: Number($("#f_m").value), who: $("#f_p").value.trim(), per_person: Number($("#f_v").value), ...($("#f_c").value ? { closes: fromLocalInput($("#f_c").value) } : {}) }), "Votação aberta");
    };
    if (closed) $("#reopen").onclick = () => act(() => rpc("reopen_round", { rid: closed.id }), "Votação reaberta");
    if (closed) $("#delClosed").onclick = () => delRound(closed);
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
    <p>${open.closes_at ? (isClosed(open) ? `As urnas fecharam a ${fmtDeadline(open.closes_at)}.` : `As urnas fecham a ${fmtDeadline(open.closes_at)} · <b data-cd="${esc(open.closes_at)}">${remaining(open.closes_at)}</b>`) : `<span class="muted">Sem hora de fecho definida.</span>`}</p>
    ${isAdmin ? `<form class="form" id="deadlineForm" style="margin-bottom:14px"><div class="two"><label>Mudar hora de fecho<input id="f_c2" type="datetime-local" value="${toLocalInput(open.closes_at)}"></label></div>
    <div class="btns"><button class="btn">Guardar hora</button></div></form>` : ""}
    <form class="form" id="addBook"><div class="two">
      <label>Título<input id="f_t" required placeholder="Título do livro"></label>
      <label>Autor<input id="f_a" placeholder="Autor"></label>
    </div><div class="btns"><button class="btn">Juntar livro</button></div></form></div>`;
  h += `<div class="panel"><h2>Votar</h2>
    <form class="form" id="voteForm"><label style="max-width:320px">O meu nome<select id="f_me" required><option value="">Escolhe o teu nome</option>${S.members.filter((m) => m.active).map((m) => `<option ${m.name === me ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label>
    <div class="pick">${rb.length ? rb.map((b) => `<label class="opt ${picks.has(b.id) ? "sel" : ""}"><input type="${open.votes_per_person > 1 ? "checkbox" : "radio"}" name="pk" value="${b.id}" ${picks.has(b.id) ? "checked" : ""}><span><b>${esc(b.title)}</b><br><span class="au">${esc(b.author)}</span></span></label>`).join("") : `<p class="muted">Ainda não há livros nesta votação.</p>`}</div>
    <div class="btns"><button class="btn pri" ${rb.length && !isClosed(open) ? "" : "disabled"}>${mine.length ? "Mudar o meu voto" : "Votar"}</button>${isClosed(open) ? `<span class="muted" style="align-self:center">As urnas já fecharam.</span>` : ""}</div></form>
    <p class="who">${voters.length ? `Já votaram (${voters.length}): ${voters.map(esc).join(", ")}` : "Ainda ninguém votou."}</p></div>`;
  h += `<div class="panel"><h2>Resultados ao vivo</h2>${tally.length ? barsHTML(tally, leaders.length === 1 ? [leaders[0].id] : []) : `<p class="muted">Sem livros.</p>`}
    ${isAdmin ? `<form class="form" id="closeForm" style="margin-top:16px"><label style="max-width:420px">Livro escolhido<select id="f_w">${tally.map((b) => `<option value="${b.id}" ${leaders[0]?.id === b.id ? "selected" : ""}>${esc(b.title)} (${b.n})</option>`).join("")}</select></label>
    ${leaders.length > 1 ? `<p class="muted">Há um empate. Escolham o livro antes de fechar.</p>` : ""}
    <div class="btns"><button class="btn pri" ${rb.length ? "" : "disabled"}>Fechar votação e guardar</button><button class="btn dng" type="button" id="delOpen">Apagar esta votação</button></div></form>` : ""}</div>`;
  view.innerHTML = h + membersList();
  if (isAdmin) $("#delOpen").onclick = () => delRound(open);
  if (isAdmin) $("#deadlineForm").onsubmit = async (e) => {
    e.preventDefault();
    await act(() => rpc("set_round_deadline", { rid: open.id, closes: fromLocalInput($("#f_c2").value) }), "Hora de fecho guardada");
  };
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
  if (isAdmin) $("#closeForm").onsubmit = async (e) => {
    e.preventDefault();
    const w = S.books.find((b) => b.id === Number($("#f_w").value));
    if (!w || !confirm(`Fechar a votação com "${w.title}" como livro de ${MESES[open.month - 1]}?`)) return;
    await act(() => rpc("close_round", { rid: open.id, winner: w.id }), "Votação fechada e guardada");
    picks = new Set();
  };
}
async function delRound(r) {
  const n = S.books.filter((b) => b.round_id === r.id).length;
  const won = S.books.find((b) => b.round_id === r.id && b.status === "lido");
  if (!confirm(`Apagar a votação de ${MESES[r.month - 1]} ${r.year}? Apaga também os ${n} livro${n === 1 ? "" : "s"} e os votos desta votação${won ? `, incluindo "${won.title}" da lista de lidos` : ""}. Não dá para desfazer.`)) return;
  await act(() => rpc("delete_round", { rid: r.id }), "Votação apagada");
  picks = new Set();
}
/* ---------------- sócias (só administração) ---------------- */
function vSocias() {
  if (!isAdmin) {
    view.innerHTML = `<div class="panel"><h2>Sócias</h2><p class="muted">Esta página é só para a administração. Toca no cadeado e escreve o código de administração.</p></div>`;
    return;
  }
  const notas = (n) => S.scores.filter((s) => s.member === n).length;
  const votos = (n) => S.votes.filter((v) => v.voter === n).length;
  const ms = [...S.members].sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, "pt"));
  const ativas = ms.filter((m) => m.active).length;
  view.innerHTML = `<div class="panel"><h2>Sócias</h2>
    <p class="muted">${ativas} ativa${ativas === 1 ? "" : "s"} de ${ms.length}. Só as ativas aparecem na lista para votar.</p>
    <div class="list">${ms.map((m) => `<div class="li soc"><span><b>${esc(m.name)}</b> <span class="au">· ${notas(m.name)} nota${notas(m.name) === 1 ? "" : "s"}${votos(m.name) ? ` · votou na votação aberta` : ""}</span></span>
      <label class="r tg"><input type="checkbox" data-ativa="${esc(m.name)}" ${m.active ? "checked" : ""}> ativa</label></div>`).join("")}</div>
    <form class="form" id="newMember" style="margin-top:16px;max-width:420px"><label>Nova sócia<input id="f_nm" required placeholder="Nome como aparece no clube"></label>
    <div class="btns"><button class="btn pri">Juntar</button></div></form></div>`;
  view.querySelectorAll("[data-ativa]").forEach((c) => c.onchange = () => act(() => rpc("save_member", { who: c.dataset.ativa, is_active: c.checked }), c.checked ? "Sócia ativa" : "Sócia inativa"));
  $("#newMember").onsubmit = async (e) => {
    e.preventDefault();
    const n = $("#f_nm").value.trim();
    if (!n) return;
    if (S.members.some((m) => m.name.toLowerCase() === n.toLowerCase())) return toast("Já existe uma sócia com esse nome");
    await act(() => rpc("save_member", { who: n, is_active: true }), "Sócia juntada");
  };
}
const membersList = () => `<datalist id="membros">${S.members.map((m) => `<option>${esc(m.name)}</option>`).join("")}</datalist>`;

/* ---------------- detalhe e edição ---------------- */
const dlg = $("#dlg"), dlgBody = $("#dlgBody");
// livros abertos a partir da ficha de outro livro, para o botão Voltar
let bookHist = [];
function openBook(id, fromId) {
  const b = S.books.find((x) => x.id === id);
  if (!b) return;
  if (fromId === "voltar") { /* já saiu do histórico */ }
  else if (fromId == null) bookHist = [];
  else if (fromId !== id) bookHist.push(fromId);
  const prev = S.books.find((x) => x.id === bookHist[bookHist.length - 1]);
  const sc = clubScore(b), list = scoresOf(b.id).sort((a, c) => a.member.localeCompare(c.member, "pt"));
  const others = monthBooks(b.year, b.month).filter((x) => x.id !== b.id).sort((x, y) => (y.status === "lido") - (x.status === "lido"));
  const cv = coverFor(b);
  dlgBody.innerHTML = `<button class="x" type="button" data-close aria-label="Fechar">×</button>
    ${prev ? `<button class="back" type="button" data-back>‹ Voltar a ${esc(prev.title)}</button>` : ""}
    <div class="dh" data-book="${b.id}">${cv ? `<img src="${esc(cv)}" alt="Capa de ${esc(b.title)}" class="zoomable" title="Ver capa maior" tabindex="0">` : `<span class="dthumb" data-cover="${b.id}"></span>`}<div>
      <span class="lbl">${b.id === readingNow() ? "A ler agora" : b.status === "lido" ? "Lido" : b.status === "livre" ? "Escolha livre" : "Nomeado"} · ${MESES[b.month - 1]} ${b.year}</span>
      <h2>${esc(b.title)}</h2><div class="au" style="font-style:italic;color:var(--mut)">${esc(b.author)}</div>
      ${b.original_title && b.original_title !== b.title ? `<div class="muted" style="font-style:italic">${esc(b.original_title)}</div>` : ""}
      ${b.genre || b.pages ? `<div class="meta" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${b.genre ? `<span class="chip">${esc(b.genre)}</span>` : ""}${b.pages ? `<span class="chip">${esc(b.pages)}</span>` : ""}</div>` : ""}</div></div>
    <div class="db">
      <div class="kpis">
        <div><span>Nota do clube</span><b class="big">${sc ? "★ " + num(sc.v, 2) : "—"}</b>${sc?.n ? `<span>${sc.n} pontuaç${sc.n === 1 ? "ão" : "ões"}</span>` : ""}</div>
        <div><span>Goodreads</span><b class="big">${b.goodreads ? "★ " + num(b.goodreads, 2) : "—"}</b><a href="${esc(goodreadsLink(b))}" target="_blank" rel="noopener" style="font-size:12.5px">ver no Goodreads ↗</a></div>
        <div><span>Votos</span><b class="big">${b.votes ?? "—"}</b></div>
      </div>
      ${b.summary ? `<div><span class="lbl">Resumo</span>${esc(b.summary)}</div>` : ""}
      ${b.readers ? `<div><span class="lbl">O que dizem os leitores</span>${esc(b.readers)}</div>` : ""}
      ${b.why ? `<div><span class="lbl">Porquê ler</span>${esc(b.why)}</div>` : ""}
      ${b.proposed_by ? `<div><span class="lbl">Proposta de</span>${esc(b.proposed_by)}</div>` : ""}
      ${b.notes ? `<div><span class="lbl">Notas</span>${esc(b.notes)}</div>` : ""}
      ${list.length ? `<div><span class="lbl">Pontuações</span><div class="scores">${list.map((s) => `<div><span>${esc(s.member)}</span><b>${num(s.score)}</b></div>`).join("")}</div></div>` : ""}
      ${others.length ? `<div><span class="lbl">Nesse mês também foram nomeados</span>${others.map((o) => `<div>${o.status === "lido" ? `<span class="star" title="Escolhido">★</span> ` : ""}<a href="#" data-open="${o.id}">${esc(o.title)}</a> <span class="muted">· ${esc(o.author)}${o.votes != null ? ` · ${o.votes} voto${o.votes === 1 ? "" : "s"}` : ""}</span></div>`).join("")}</div>` : ""}
      <div><span class="lbl">Comprar</span><div class="shops">${shops(b).map(([u, l]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${shopName(u, "Loja")} (${l})</a>`).join("")}</div></div>
      ${codeOk && (isAdmin || b.status !== "nomeado") ? `<div class="btns">${isAdmin ? `<button class="btn pri" type="button" data-edit="${b.id}">Editar</button>` : ""}${b.status !== "nomeado" ? `<button class="btn ${isAdmin ? "" : "pri"}" type="button" data-score="${b.id}">Pontuar</button>` : ""}</div>`
               : db ? `<p class="muted">Para editar ou pontuar, toca no 🔒 e escreve o código do clube.</p>` : ""}
    </div>`;
  if (!dlg.open) dlg.showModal();
  const dt = dlgBody.querySelector(".dthumb"); if (dt) { if (coverFor(b)) paintCover(dt, b); else wantCover(b, dt); }
  dlg.scrollTop = 0;
}

function editBook(id) {
  const b = id ? S.books.find((x) => x.id === id) : { year: new Date().getFullYear(), month: new Date().getMonth() + 1, status: "lido" };
  const f = (k, label, type = "text", extra = "") => `<label>${label}<input id="e_${k}" type="${type}" value="${esc(b[k] ?? "")}" ${extra}></label>`;
  dlgBody.innerHTML = `<button class="x" type="button" data-close aria-label="Fechar">×</button>
    <div class="db"><h2 style="margin:6px 0 0;font:700 22px "Source Serif 4",Georgia,serif">${id ? "Editar livro" : "Novo livro"}</h2>
    <form class="form" id="editForm">
      ${f("title", "Título", "text", "required")}${f("author", "Autor")}${f("original_title", "Título original")}
      <div class="two">
        <label>Mês<select id="e_month">${MESES.map((m, i) => `<option value="${i + 1}" ${b.month === i + 1 ? "selected" : ""}>${m}</option>`).join("")}</select></label>
        ${f("year", "Ano", "number", 'min="2000" max="2100" required')}
        <label>Estado<select id="e_status">${[["lido", "Lido"], ["nomeado", "Nomeado, não escolhido"], ["livre", "Escolha livre"]].map(([v, t]) => `<option value="${v}" ${b.status === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        ${f("proposed_by", "Proposta de", "text", 'list="membros"')}
        ${f("votes", "Votos", "number", 'min="0" max="99"')}
        ${f("club_score", "Nota do clube (sem pontuações)", "number", 'min="0" max="5" step="0.01"')}
        ${f("goodreads", "Nota Goodreads", "number", 'min="0" max="5" step="0.01"')}
      </div>
      <div class="two">${f("genre", "Género")}${f("pages", "Páginas")}</div>
      <label>Resumo<textarea id="e_summary">${esc(b.summary ?? "")}</textarea></label>
      <label>O que dizem os leitores<textarea id="e_readers">${esc(b.readers ?? "")}</textarea></label>
      <label>Porquê ler<textarea id="e_why">${esc(b.why ?? "")}</textarea></label>
      <div class="two">${f("buy_pt", "Link loja PT", "url", 'placeholder="https://www.wook.pt/…"')}${f("buy_en", "Link loja EN", "url", 'placeholder="https://www.waterstones.com/…"')}</div>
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
      goodreads_url: v("goodreads_url"), cover_url: v("cover_url"), notes: v("notes"),
      original_title: v("original_title"), genre: v("genre"), pages: v("pages"), summary: v("summary"), readers: v("readers"), why: v("why"), buy_pt: v("buy_pt"), buy_en: v("buy_en") };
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
    <div class="db"><h2 style="margin:6px 0 0;font:700 22px "Source Serif 4",Georgia,serif">Pontuar ${esc(b.title)}</h2>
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
    const adm = await checkAdmin(c); isAdmin = adm === null ? true : adm;
    toast(isAdmin ? "Código de administração certo. Podes editar tudo." : "Código certo. Já podes votar e pontuar.");
    render();
    return true;
  }
  toast(db ? "Código errado" : "A base de dados ainda não está ligada");
  return false;
}
$("#lockBtn").onclick = () => {
  if (codeOk) {
    dlgBody.innerHTML = `<button class="x" type="button" data-close aria-label="Fechar">×</button><div class="db">
      <h2 style="margin:6px 0 0;font:700 22px "Source Serif 4",Georgia,serif">${isAdmin ? "Administração" : "Sócia do clube"}</h2>
      <p>${isAdmin ? "Podes editar qualquer livro abrindo-o, juntar um livro novo, abrir, fechar e apagar votações." : "Podes votar nos encontros, juntar livros a uma votação aberta e pontuar os livros lidos."}</p>
      <div class="btns">${isAdmin ? `<button class="btn pri" type="button" id="newBook">Juntar livro</button>` : ""}<button class="btn" type="button" id="logout">Sair</button></div></div>`;
    dlg.showModal();
    if (isAdmin) $("#newBook").onclick = () => editBook(null);
    $("#logout").onclick = () => { code = ""; codeOk = false; isAdmin = false; localStorage.removeItem("clube_code"); dlg.close(); render(); };
    return;
  }
  dlgBody.innerHTML = `<button class="x" type="button" data-close aria-label="Fechar">×</button><div class="db">
    <h2 style="margin:6px 0 0;font:700 22px "Source Serif 4",Georgia,serif">Código do clube</h2>
    <p class="muted">Com o código do clube podes votar nos encontros e pontuar os livros.</p>
    <form class="form" id="lockForm"><label>Código<span class="pw"><input id="l_code" type="password" autocomplete="current-password" required><button type="button" class="eye" data-eye aria-label="Mostrar código" title="Mostrar durante 2 segundos">${ICO.olho}</button></span></label>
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

// mostra o código durante 2 segundos e volta a escondê-lo
document.addEventListener("click", (e) => {
  const bt = e.target.closest("[data-eye]"); if (!bt) return;
  const inp = bt.parentElement.querySelector("input");
  const hide = () => { clearTimeout(bt._t); inp.type = "password"; bt.innerHTML = ICO.olho; bt.setAttribute("aria-label", "Mostrar código"); };
  if (inp.type === "text") { hide(); return; }
  inp.type = "text"; bt.innerHTML = ICO.olhoFechado; bt.setAttribute("aria-label", "Esconder código");
  bt._t = setTimeout(hide, 2000);
});
document.addEventListener("click", (e) => {
  const o = e.target.closest("[data-open]");
  if (o) { e.preventDefault(); const cur = dlg.open && o.closest("#dlg") ? dlgBody.querySelector("[data-book]") : null; openBook(Number(o.dataset.open), cur ? Number(cur.dataset.book) : undefined); return; }
  if (e.target.closest("[data-back]")) { openBook(bookHist.pop(), "voltar"); return; }
  if (e.target.closest("[data-close]")) { dlg.close(); return; }
  const ed = e.target.closest("[data-edit]"); if (ed) { editBook(Number(ed.dataset.edit)); return; }
  const sc = e.target.closest("[data-score]"); if (sc) { scoreBook(Number(sc.dataset.score)); return; }
  const rd = e.target.closest("[data-round]"); if (rd) { openRoundList(Number(rd.dataset.round)); return; }
  const mo = e.target.closest("[data-month]");
  if (mo) { const k = Number(mo.dataset.month); const bs = monthBooks(Math.floor(k / 100), k % 100); const w = bs.find((b) => b.status === "lido") || bs[0]; if (w) openBook(w.id); }
});
dlg.addEventListener("click", (e) => {
  const z = dlg.querySelector(".zoom");
  if (z) { e.stopPropagation(); z.remove(); return; }
  if (e.target.matches("img.zoomable")) { openZoom(e.target); return; }
  if (e.target === dlg) dlg.close();
});
dlg.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches("img.zoomable")) { e.preventDefault(); openZoom(e.target); } });
dlg.addEventListener("cancel", (e) => { const z = dlg.querySelector(".zoom"); if (z) { e.preventDefault(); z.remove(); } });
function openZoom(img) {
  const src = img.currentSrc.replace(/-M\.jpg$/, "-L.jpg");
  const z = document.createElement("div");
  z.className = "zoom";
  z.innerHTML = `<button class="x zx" type="button" aria-label="Fechar capa">×</button><img alt="">`;
  z.querySelector("img").src = src;
  z.querySelector("img").alt = img.alt;
  dlg.appendChild(z);
  z.querySelector("button").focus();
}
window.addEventListener("hashchange", () => { if (dlg.open) dlg.close(); render(); window.scrollTo(0, 0); });

(async () => {
  try {
    await initBackend();
    await loadAll();
    if (code && db) { codeOk = await checkCode(code); if (codeOk) { const adm = await checkAdmin(code); isAdmin = adm === null ? true : adm; } }
    render();
    subscribe();
  } catch (e) {
    view.innerHTML = `<p class="empty">Não foi possível carregar os livros. Tenta outra vez daqui a pouco.</p>`;
    console.error(e);
  }
})();
$("#ano").textContent = new Date().getFullYear();
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".stat.click")) { e.preventDefault(); openBook(Number(e.target.dataset.open)); }
});
