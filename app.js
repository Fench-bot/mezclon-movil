"use strict";
// Mezclón Móvil: auto-DJ en el navegador (Web Audio). Todo local: la música no sale del teléfono.
const $ = id => document.getElementById(id);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (p, a, b) => { const x = clamp((p - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const fmt = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const toast = (t, ms = 3500) => { const e = $("toast"); e.textContent = t; e.hidden = false; e.onclick = () => e.hidden = true; clearTimeout(toast.h); if (ms) toast.h = setTimeout(() => e.hidden = true, ms); };
const cleanName = n => n.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_]+/g, " ").trim();

// ---------------------------------------------------------------- perfiles (resumen de los de la PC)
const MOVES = {
  eq_blend: "MEZCLA CON EQ", bass_swap: "CAMBIO DE GRAVES", filter_blend: "MEZCLA CON FILTRO", slow_fade: "FUNDIDO SUAVE",
  quick_swap: "CAMBIO RÁPIDO", lp_open: "ENTRADA CON FILTRO", echo_blend: "MEZCLA CON ECO", bass_kill: "CORTE DE GRAVES", free_blend: "MEZCLA LIBRE",
};
const PROFILES = {
  general: ["General", { eq_blend: 4, bass_swap: 2, filter_blend: 2, lp_open: 1, echo_blend: 1, bass_kill: 1 }, false],
  bachata: ["Bachata", { eq_blend: 5, slow_fade: 2, filter_blend: 1, echo_blend: 1 }, true],
  cumbia: ["Cumbia", { eq_blend: 5, slow_fade: 2, bass_swap: 1, echo_blend: 1 }, true],
  salsa: ["Salsa", { eq_blend: 5, slow_fade: 2, echo_blend: 1 }, true],
  balada: ["Baladas / Lentos", { slow_fade: 5, eq_blend: 2, echo_blend: 1 }, true],
  rock: ["Rock", { eq_blend: 4, bass_swap: 2, filter_blend: 2, echo_blend: 1 }, false],
  pop: ["Pop", { eq_blend: 4, filter_blend: 2, lp_open: 2, quick_swap: 1, echo_blend: 1 }, false],
  reggaeton: ["Reggaetón", { bass_swap: 4, quick_swap: 3, eq_blend: 2, filter_blend: 1, echo_blend: 1 }, false],
  techengue: ["Techengue", { bass_swap: 4, quick_swap: 3, eq_blend: 2, bass_kill: 1, echo_blend: 1 }, false],
  hiphop: ["Hip hop / Trap", { quick_swap: 3, eq_blend: 3, bass_swap: 2, echo_blend: 2 }, false],
  cuarteto: ["Cuarteto", { eq_blend: 4, quick_swap: 3, bass_swap: 2, filter_blend: 1 }, false],
  electronica: ["Electrónica", { eq_blend: 4, bass_swap: 3, filter_blend: 2, lp_open: 2, bass_kill: 2, echo_blend: 1 }, false],
};
const LIMIT = 0.05;

// ---------------------------------------------------------------- tonalidad y energía (igual que en la PC)
function keyCost(a, b, ca = 1, cb = 1) {
  if (!a || !b || Math.min(ca, cb) < 0.5) return 0.5;
  const na = parseInt(a), nb = parseInt(b), d = Math.min((na - nb + 12) % 12, (nb - na + 12) % 12);
  if (a.slice(-1) === b.slice(-1)) return [0, 0.1, 0.4, 0.9, 1, 1, 1][d];
  return [0.1, 0.7, 1, 1, 1, 1, 1][d];
}
function arcTarget(arc, k) {
  if (arc === "ola") return 0.5 + 0.35 * Math.sin(2 * Math.PI * (k - 2.5) / 10);
  if (arc === "subida") return Math.min(0.9, 0.25 + 0.065 * k);
  if (arc === "pico") return Math.min(0.85, 0.3 + 0.08 * k) - (k >= 9 && k % 4 === 0 ? 0.15 : 0);
  return null;
}

// ---------------------------------------------------------------- almacenamiento (IndexedDB)
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("mezclon-movil", 2);
      r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains("tracks")) db.createObjectStore("tracks", { keyPath: "id" }); if (!db.objectStoreNames.contains("lists")) db.createObjectStore("lists", { keyPath: "id" }); };
      r.onsuccess = () => { DB.db = r.result; res(); }; r.onerror = () => rej(r.error);
    });
  },
  tx(mode, fn, store = "tracks") { return new Promise((res, rej) => { const t = DB.db.transaction(store, mode), s = t.objectStore(store); const q = fn(s); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); },
  all() { return DB.tx("readonly", s => s.getAll()); },
  put(o) { return DB.tx("readwrite", s => s.put(o)); },
  del(id) { return DB.tx("readwrite", s => s.delete(id)); },
  clear() { return DB.tx("readwrite", s => s.clear()); },
  lists() { return DB.tx("readonly", s => s.getAll(), "lists"); },
  putList(o) { return DB.tx("readwrite", s => s.put(o), "lists"); },
  delList(id) { return DB.tx("readwrite", s => s.delete(id), "lists"); },
  clearLists() { return DB.tx("readwrite", s => s.clear(), "lists"); },
};

// ---------------------------------------------------------------- estado
const S = {
  lib: [], lists: [], listId: "", sel: new Set(),
  genre: "general", arc: "ola", smart: true, harm: true, wake: true, theme: "auto", lsort: "az", lview: "grid", tab: "listas", detId: null,
  q: "", sort: "add", hist: [], playSec: 0, sleepAt: 0, maxTracks: 500, beats: 16, frac: 0.85, off: [], eq: [0, 0, 0],
  playing: false, played: new Set(), setN: 0, cur: null, nxt: null, planning: false, wl: null,
  slot: 0, peek: null, queue: [], back: [], lastT: null, returning: null, going: false,
};
const cfgLoad = () => { try { Object.assign(S, JSON.parse(localStorage.getItem("mm-cfg") || "{}")); } catch (e) { } };
const cfgSave = () => { try { localStorage.setItem("mm-cfg", JSON.stringify({ genre: S.genre, arc: S.arc, smart: S.smart, harm: S.harm, wake: S.wake, sort: S.sort, maxTracks: S.maxTracks, beats: S.beats, frac: S.frac, off: S.off, eq: S.eq, theme: S.theme, lsort: S.lsort, lview: S.lview })); } catch (e) { } };

// ---------------------------------------------------------------- audio
let ctx, master, echoIn, echoDelay, eqN = [], volN, keepEl, actx;
function initAudio() {
  if (ctx) return;
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "playback" });
  master = ctx.createGain();                              // entrada de la cadena (también sirve para la pausa suave)
  const mk = (type, fr, q) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = fr; n.Q.value = q; return n; };
  eqN = [mk("lowshelf", 120, 0.7), mk("peaking", 1000, 0.6), mk("highshelf", 5000, 0.7)];
  volN = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -4; comp.knee.value = 0; comp.ratio.value = 20; comp.attack.value = 0.003; comp.release.value = 0.25;
  master.connect(eqN[0]); eqN[0].connect(eqN[1]); eqN[1].connect(eqN[2]); eqN[2].connect(volN); volN.connect(comp);
  applySound();
  // La salida va por un <audio>: así el sistema lo trata como reproducción de música y no la corta al apagar la pantalla
  try {
    const sd = ctx.createMediaStreamDestination(); comp.connect(sd);
    keepEl = document.createElement("audio"); keepEl.srcObject = sd.stream; keepEl.setAttribute("playsinline", ""); keepEl.style.display = "none"; document.body.appendChild(keepEl);
    const p = keepEl.play(); if (p && p.catch) p.catch(() => { comp.connect(ctx.destination); keepEl = null; });
  } catch (e) { comp.connect(ctx.destination); keepEl = null; }
  echoIn = ctx.createGain(); echoDelay = ctx.createDelay(3); echoDelay.delayTime.value = 0.4;
  const fb = ctx.createGain(); fb.gain.value = 0.55;
  const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 3200;
  echoIn.connect(echoDelay); echoDelay.connect(lp); lp.connect(fb); fb.connect(echoDelay); lp.connect(master);
  ctx.onstatechange = () => { if (ctx.state === "interrupted" || (ctx.state === "suspended" && S.playing && !S.userPaused)) ctx.resume().catch(() => { }); };
}
function applySound() { if (!ctx) return; eqN.forEach((n, i) => n.gain.value = S.eq[i]); volN.gain.value = 0.81; }   // el volumen se maneja con los botones del teléfono

const worker = new Worker("analysis.js");
let wid = 0; const wpend = new Map();
worker.onmessage = e => { const p = wpend.get(e.data.id); if (p) { wpend.delete(e.data.id); e.data.error ? p.rej(new Error(e.data.error)) : p.res(e.data.info); } };

async function decodeBlob(blob) {
  const ab = await blob.arrayBuffer();
  return await new Promise((res, rej) => { const p = ctx.decodeAudioData(ab, res, rej); if (p && p.catch) p.catch(rej); });
}
async function analyzeBlob(blob) {
  // se decodifica directamente a 11025 Hz (4 veces menos memoria que a 44100): aguanta listas largas en celulares justos
  if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 11025 });
  const ab = await blob.arrayBuffer();
  const buf = await new Promise((res, rej) => { const p = actx.decodeAudioData(ab, res, rej); if (p && p.catch) p.catch(rej); });
  const dur = buf.duration, n = buf.length, mono = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) { const ch = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += ch[i] / buf.numberOfChannels; }
  const id = ++wid;
  return new Promise((res, rej) => { wpend.set(id, { res, rej }); worker.postMessage({ id, y: mono, dur }, [mono.buffer]); });
}

// ---------------------------------------------------------------- biblioteca
const activeLib = () => { const l = S.lists.find(x => x.id === S.listId); return l ? S.lib.filter(t => l.ids.includes(t.id)) : S.lib; };
async function addFiles(files, listId, titulo) {
  initAudio();
  const lst = S.lists.find(x => x.id === listId), added = [];
  const all = [...files];
  // audio y también los que YouTube baja como .webm/.mp4/.mka (el navegador los marca como «video» aunque solo tengan sonido)
  const isAud = f => /^(audio|video)\//.test(f.type) || /\.(mp3|m4a|m4b|aac|flac|wav|aif|aiff|caf|ogg|oga|opus|wma|weba|webm|mka|mp4|3gp)$/i.test(f.name) || !f.type;
  const list = all.filter(isAud), skipped = all.length - list.length;
  if (!list.length) return toast("No encontré canciones en lo que elegiste (" + all.length + " archivos)");
  const busy = $("busy"); busy.hidden = false;
  let ok = 0, dup = 0, bad = [], over = 0, i = 0;
  for (const f of list) {
    i++; busy.textContent = titulo || "Analizando " + i + " de " + list.length + ": " + cleanName(f.name);
    const same = S.lib.find(t => t.size === f.size && t.name === cleanName(f.name));
    if (same) { dup++; if (lst && !lst.ids.includes(same.id)) { lst.ids.push(same.id); added.push(same.id); } continue; }
    if (S.maxTracks && S.lib.length >= S.maxTracks) { over = list.length - i + 1; break; }
    let info = null, err = "";
    for (let tr = 0; tr < 2 && !info; tr++) { try { info = await analyzeBlob(f); } catch (e) { err = String(e && e.message || e); await new Promise(r => setTimeout(r, 150)); } }
    if (!info) { bad.push(cleanName(f.name) + " (" + err.slice(0, 60) + ")"); console.warn(f.name, err); continue; }
    try {
      const t = { id: Date.now() + "-" + Math.random().toString(36).slice(2, 7), name: cleanName(f.name), size: f.size, blob: f, info, added: Date.now() };
      await DB.put(t); S.lib.push(t); ok++; if (lst) lst.ids.push(t.id); added.push(t.id); renderLib();
    } catch (e) { bad.push(cleanName(f.name) + " (no se pudo guardar: " + String(e && e.message || e).slice(0, 50) + ")"); }
  }
  busy.hidden = true;
  if (lst) { try { await DB.putList(lst); } catch (e) { } }
  let msg = (lst ? added.length : ok) + " canciones agregadas" + (lst ? " a «" + lst.name + "»" : ""); if (skipped) msg += " · " + skipped + " archivos que no son música"; if (dup) msg += " · " + dup + " ya estaban en el teléfono"; if (bad.length) msg += " · " + bad.length + " con error"; if (over) msg += " · " + over + " sin agregar: llegaste al máximo de " + S.maxTracks + " (se cambia en Ajustes)";
  if (!titulo) toast(msg, 7000);
  if (bad.length) showLog("No se pudieron agregar (toca para cerrar):\n" + bad.join("\n") + (bad.some(x => /webm|opus/i.test(x)) ? "\n\nSi son .webm, es posible que este iPhone no los pueda leer; convertilos a mp3 o m4a en la PC." : ""));
  storageInfo(); renderLib();
  return added;
}
// Pregunta a qué lista van las canciones: una que ya existe o una nueva. Devuelve el id (crea la lista si hace falta) o null si cancela.
function askList(n) {
  return new Promise(res => {
    const sel = $("pk-sel"), nw = $("pk-new"); sel.innerHTML = "";
    for (const l of listsSorted()) { const o = document.createElement("option"); o.value = l.id; o.textContent = l.name; sel.appendChild(o); }
    $("pk-old").hidden = !S.lists.length; nw.value = ""; $("pk-sub").textContent = n + (n === 1 ? " archivo" : " archivos") + " para agregar";
    if (S.listId && S.lists.some(l => l.id === S.listId)) sel.value = S.listId;
    const close = v => { $("pick").hidden = true; res(v); };
    $("pk-cancel").onclick = () => close(null);
    $("pk-ok").onclick = async () => {
      const name = nw.value.trim();
      if (name) { const l = { id: "l" + Date.now(), name, ids: [], desc: "", cover: "", pin: false, last: 0 }; await DB.putList(l); S.lists.push(l); return close(l.id); }
      if (!S.lists.length) return toast("Poné un nombre para la lista");
      close(sel.value);
    };
    $("pick").hidden = false;
  });
}
async function addToList(files, listId) {
  const n = [...files].length; if (!n) return;
  const id = listId || await askList(n); if (!id) return;
  await addFiles(files, id);
}
// las canciones viven en las listas: si una ya no está en ninguna, se borra del teléfono (libera espacio)
async function pruneOrphans() {
  const used = new Set(S.lists.flatMap(l => l.ids));
  for (const t of [...S.lib]) {
    if (used.has(t.id) || (S.cur && S.cur.t === t)) continue;
    await DB.del(t.id); S.lib = S.lib.filter(x => x !== t); S.sel.delete(t.id);
  }
  storageInfo();
}
function showLog(t) { const b = $("busy"); b.hidden = false; b.style.whiteSpace = "pre-wrap"; b.textContent = t; b.onclick = () => { b.hidden = true; b.onclick = null; }; }
async function deleteListId(id) {
  const l = S.lists.find(x => x.id === id); if (!l) return;
  if (!confirm("¿Borrar la lista «" + l.name + "»? Las canciones que no estén en otra lista se borran del teléfono.")) return;
  await DB.delList(l.id); S.lists = S.lists.filter(x => x !== l); if (S.listId === id) S.listId = ""; await pruneOrphans(); showPage("lista"); renderLib();
}
async function dupList(id) {
  const l = S.lists.find(x => x.id === id); if (!l) return;
  const n = { ...l, id: "l" + Date.now(), name: l.name + " (copia)", pin: false, ids: [...l.ids] }; await DB.putList(n); S.lists.push(n); renderLib(); toast("Copia creada");
}
async function togglePin(id) {
  const l = S.lists.find(x => x.id === id); if (!l) return; l.pin = !l.pin; await DB.putList(l); renderLib();
}

// ---------------------------------------------------------------- listas que llegan y que salen
function uniqueName(n) { let x = n, i = 2; while (S.lists.some(l => l.name === x)) x = n.slice(0, 54) + " (" + i++ + ")"; return x; }
async function newListWith(name, desc, cover) {
  const l = { id: "l" + Date.now(), name: uniqueName(name), ids: [], desc: desc || "", cover: cover || "", pin: false, last: 0 };
  await DB.putList(l); S.lists.push(l); return l;
}
async function openPackage(file) {
  initAudio(); showPage("lista"); const busy = $("busy"); busy.hidden = false; busy.textContent = "Abriendo la lista…";
  let p; try { p = await PAQ.leer(file); } catch (e) { busy.hidden = true; return toast(e.message, 7000); }
  let cover = ""; if (p.portada) { try { cover = await loadCover(p.portada); } catch (e) { } }
  const l = await newListWith(p.nombre, p.desc, cover);
  let fail = 0, i = 0;
  for (const tema of p.temas) {
    i++;
    try {
      if (tema.y && S.lib.some(x => x.yt === tema.y)) { l.ids.push(S.lib.find(x => x.yt === tema.y).id); await DB.putList(l); continue; }
      const buf = await (await p.sacar(tema.f)).arrayBuffer(), ext = tema.f.slice(tema.f.lastIndexOf("."));
      const f = new File([buf], tema.t.replace(/[\\/]/g, "-") + ext, { type: "audio/" + ext.slice(1) });
      const got = await addFiles([f], l.id, "Importando «" + l.name + "»: " + i + " de " + p.temas.length);
      if (!got || !got.length) { fail++; continue; }
      const t = S.lib.find(x => x.id === got[0]); if (tema.y && t && !t.yt) { t.yt = tema.y; await DB.put(t); }
    } catch (e) { console.warn(e); fail++; }
  }
  busy.hidden = true;
  if (!l.ids.length) { await DB.delList(l.id); S.lists = S.lists.filter(x => x !== l); renderLib(); return toast("No pude guardar ninguna canción de esa lista", 7000); }
  toast("«" + l.name + "» lista: " + l.ids.length + " temas" + (fail ? " · " + fail + " no se pudieron leer" : ""), 7000);
  openDet(l.id);
}
async function shareList(id) {
  const l = listById(id), items = l.ids.map(i => S.lib.find(t => t.id === i)).filter(Boolean);
  if (!items.length) return toast("La lista está vacía");
  const busy = $("busy-d"); busy.hidden = false;
  try {
    const files = [], temas = [];
    items.forEach((t, i) => {
      const ext = (/\.(mp3|m4a|aac|wav|flac|ogg|opus|webm|mp4|aif|aiff)$/i.exec(t.blob.name || "") || [".mp3"])[0].toLowerCase();
      const dentro = "audio/" + String(i + 1).padStart(3, "0") + ext;
      files.push([dentro, t.blob]); temas.push({ f: dentro, t: t.name, y: t.yt || "" });
    });
    if (l.cover) files.push(["portada.jpg", await (await fetch(l.cover)).blob()]);
    files.push(["lista.json", new Blob([JSON.stringify({ app: "mezclon", v: 1, n: l.name, d: l.desc || "", t: temas })])]);
    const blob = await PAQ.zip(files, (i, n) => busy.textContent = "Preparando " + i + " de " + n + "…");
    const file = new File([blob], (l.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "Lista") + ".mezclon", { type: "application/octet-stream" });
    busy.hidden = true;
    const guardar = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
    const opciones = [["Guardar archivo", guardar]];
    // «Compartir» necesita un toque nuevo: por eso se ofrece recién cuando el archivo está listo
    if (navigator.canShare && navigator.canShare({ files: [file] })) opciones.unshift(["Compartir", async () => { try { await navigator.share({ files: [file], title: l.name }); } catch (e) { if (!e || e.name !== "AbortError") guardar(); } }]);
    menu(l.name + " · " + Math.max(1, Math.round(file.size / 1e6)) + " MB", opciones);
  } catch (e) { busy.hidden = true; toast(e.message || "No pude preparar la lista", 6000); }
}
async function importCode(texto) {
  let p; try { p = await PAQ.codigo(texto); } catch (e) { toast(e.message, 6000); return false; }
  const found = [], missing = [];
  for (const tema of p.temas) { const t = PAQ.parecida(tema, S.lib); if (t) { if (!found.includes(t.id)) found.push(t.id); } else missing.push(tema.t); }
  if (!found.length) { toast("No tenés guardada ninguna canción de esa lista. Pedí el archivo de la lista.", 8000); return false; }
  const l = await newListWith(p.nombre, p.desc); l.ids = found; await DB.putList(l); openDet(l.id);
  toast("«" + l.name + "»: " + found.length + " de " + p.temas.length + " temas", 6000);
  if (missing.length) showLog("Faltan en este teléfono (toca para cerrar):\n" + missing.join("\n"));
  return true;
}

// ---------------------------------------------------------------- portadas, inicio, biblioteca de listas, detalle
const hash = str => { let h = 7; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
const grad = str => { const h = hash(str) % 360; return "linear-gradient(135deg,hsl(" + h + " 75% 58%),hsl(" + ((h + 55) % 360) + " 80% 42%))"; };
function paintCv(el, name, cover, glyph) {
  el.style.backgroundImage = cover ? "url(" + cover + ")" : grad(name); el.textContent = cover ? "" : (glyph || (String(name).trim().charAt(0) || "M").toUpperCase());
}
const icon = (n, c = "") => '<svg class="ic ' + c + '" aria-hidden="true"><use href="#i-' + n + '"/></svg>';
function setPlay(on) { for (const id of ["b-play", "m-play"]) $(id).classList.toggle("on", on); renderDecks(); }
// menú de abajo (las opciones de «…»)
function menu(title, items) {
  $("mn-title").textContent = title; const box = $("mn-items"); box.innerHTML = "";
  for (const [label, fn, warn] of [...items, ["Cancelar", null]]) { const b = document.createElement("button"); b.className = "btn" + (warn ? " warn" : ""); b.textContent = label; b.onclick = () => { $("menu").hidden = true; fn && fn(); }; box.appendChild(b); }
  $("menu").onclick = e => { if (e.target === $("menu")) $("menu").hidden = true; }; $("menu").hidden = false;
}
const listById = id => id ? S.lists.find(x => x.id === id) : null;
const listsSorted = () => [...S.lists].sort((a, b) => (b.pin ? 1 : 0) - (a.pin ? 1 : 0) || (S.lsort === "n" ? b.ids.length - a.ids.length : a.name.localeCompare(b.name)));
function listDur(l) { let t = 0; for (const id of l.ids) { const x = S.lib.find(y => y.id === id); if (x) t += x.info.playEnd - x.info.activeStart; } return t; }
const durTxt = s => s >= 3600 ? Math.floor(s / 3600) + " h " + String(Math.round(s % 3600 / 60)).padStart(2, "0") + " min" : Math.round(s / 60) + " min";
function tileEl(l, mode) {
  const d = document.createElement("div"); d.className = "tile"; const cv = document.createElement("div"); cv.className = "cv"; paintCv(cv, l.name, l.cover);
  const tx = document.createElement("div"); const n = document.createElement("span"); n.textContent = l.name; if (l.pin) n.insertAdjacentHTML("afterbegin", icon("pin", "pinned")); tx.appendChild(n);
  if (mode !== "mini") { const sm = document.createElement("small"); sm.textContent = l.ids.length + (l.ids.length === 1 ? " tema" : " temas"); tx.appendChild(sm); }
  d.append(cv, tx); d.onclick = () => openDet(l.id); return d;
}
function renderHome() {
  const h = new Date().getHours(); $("hi").textContent = h < 6 ? "Buenas noches" : h < 13 ? "Buenos días" : h < 20 ? "Buenas tardes" : "Buenas noches";
  const box = $("h-tiles"); box.innerHTML = ""; $("h-empty").hidden = S.lists.length > 0;
  for (const l of listsSorted().slice(0, 6)) box.appendChild(tileEl(l, "mini"));
  const rec = S.lists.filter(l => l.last > 0).sort((a, b) => b.last - a.last).slice(0, 4), el = $("h-resume"); el.innerHTML = ""; $("h-resume-box").hidden = !rec.length;
  let r = null; try { r = JSON.parse(localStorage.getItem("mm-resume") || "null"); } catch (e) { }
  for (const l of rec) {
    const d = tileEl(l), small = d.querySelector("small"), t = r && r.list === l.id && S.lib.find(x => x.id === r.id);
    if (t) { small.textContent = "retomar en " + fmt(r.pos); d.onclick = () => { S.played = new Set(r.played || []); S.setN = r.setN || 0; S.listId = l.id; setPlay(true); touchList(l); playNow(t, r.pos); }; }
    el.appendChild(d);
  }
}
async function touchList(l) { if (!l) return; l.last = Date.now(); try { await DB.putList(l); } catch (e) { } }
function renderLists() {
  const q = $("ql").value.trim().toLowerCase(), box = $("lists"); box.innerHTML = "";
  box.className = "tiles " + (S.lview === "grid" ? "tgrid" : "rows");
  $("b-lsort-t").textContent = S.lsort === "n" ? "Más temas" : "A–Z"; $("b-lview").classList.toggle("is-grid", S.lview === "grid");
  $("empty-l") && ($("empty-l").hidden = S.lists.length > 0);
  for (const l of listsSorted().filter(l => !q || l.name.toLowerCase().includes(q))) box.appendChild(tileEl(l));
  if (!q) { const d = document.createElement("div"); d.className = "tile"; d.innerHTML = '<div class="cv" style="background:linear-gradient(135deg,var(--ac),var(--mg))">' + icon("plus") + '</div><div><span>Nueva lista</span><small>vacía; después sumale canciones</small></div>'; d.onclick = newList; box.appendChild(d); }
}
async function newList() {
  const name = (prompt("Nombre de la lista nueva:", "") || "").trim(); if (!name) return;
  const l = { id: "l" + Date.now(), name, ids: [], desc: "", cover: "", pin: false, last: 0 }; await DB.putList(l); S.lists.push(l); renderLib(); openDet(l.id);
}
function openDet(id) { S.detId = id; renderDet(); showPage("det"); }
function renderDet() {
  const l = listById(S.detId); if (!l) return showPage("lista");
  paintCv($("d-cv"), l.name, l.cover); $("d-name").textContent = l.name; $("d-desc").textContent = l.desc || "";
  const items = l.ids.map(id => S.lib.find(t => t.id === id)).filter(Boolean);
  $("d-info").textContent = items.length + " temas · " + durTxt(listDur(l));
  $("d-pin").classList.toggle("act", !!l.pin); $("d-hint").hidden = !items.length;
  const ul = $("d-lib"); ul.innerHTML = "";
  const next = S.listId === l.id ? (S.nxt ? S.nxt.t : S.peek) : null;
  for (const t of items) {
    const playing = S.cur && S.cur.t === t;
    const li = document.createElement("li"); li.innerHTML = '<div class="cv"></div><div class="stx"><b></b><small></small></div><span class="st"></span><button aria-label="Opciones de la canción">' + icon("more") + '</button>';
    paintCv(li.querySelector(".cv"), t.name); li.querySelector("b").textContent = t.name;
    li.className = playing ? "on" : t === next ? "sig" : ""; li.querySelector(".st").textContent = playing ? "Sonando" : t === next ? "Sigue" : "";
    li.querySelector("small").textContent = Math.round(t.info.bpm) + " BPM · " + (t.info.key || "—") + " · " + fmt(t.info.playEnd - t.info.activeStart);
    li.onclick = ev => { if (ev.target.closest("button")) return; if (playing) return showPage("suena"); S.listId = l.id; S.sel.clear(); touchList(l); playNow(t); };
    li.querySelector("button").onclick = () => menu(t.name, [["Quitar de la lista", async () => {
      if (S.cur && S.cur.t === t) return toast("Está sonando");
      l.ids = l.ids.filter(i => i !== t.id); await DB.putList(l); await pruneOrphans(); renderLib();
    }, true]]);
    ul.appendChild(li);
  }
}
let editImg = null;
function openEdit() {
  const l = listById(S.detId); if (!l) return;
  $("e-name").value = l.name; $("e-desc").value = l.desc || ""; editImg = l.cover || ""; paintCv($("e-cv"), l.name, editImg); $("edit").hidden = false;
}
async function saveEdit() {
  const l = listById(S.detId); const name = $("e-name").value.trim(); if (!l || !name) return toast("Poné un nombre");
  l.name = name; l.desc = $("e-desc").value.trim(); l.cover = editImg || ""; await DB.putList(l); $("edit").hidden = true; renderLib();
}
function loadCover(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => { const c = document.createElement("canvas"), n = 320; c.width = c.height = n; const m = Math.min(im.width, im.height);
      c.getContext("2d").drawImage(im, (im.width - m) / 2, (im.height - m) / 2, m, m, 0, 0, n, n); URL.revokeObjectURL(u); res(c.toDataURL("image/jpeg", 0.82)); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error("imagen")); }; im.src = u;
  });
}
function renderMini() {
  const m = $("mini"), on = S.cur && !$("p-suena").classList.contains("on"); m.hidden = !on; if (!on) return;
  const t = S.cur.t; if (m.dataset.id !== t.id) { m.dataset.id = t.id; paintCv($("m-cv"), t.name); $("m-t").textContent = t.name; $("m-s").textContent = Math.round(t.info.bpm) + " BPM · " + (t.info.key || "—"); }
  if (ctx) $("m-bar").style.width = progress(t, posAt(S.cur.d, ctx.currentTime)) + "%";
}
const progress = (t, pos) => clamp(100 * (pos - t.info.activeStart) / (t.info.playEnd - t.info.activeStart), 0, 100);
// el siguiente se elige apenas arranca un tema (así se ve en el deck 2); el audio recién se prepara cerca del final
function peekNext() {
  if (!S.cur) return S.peek = null;
  const L = activeLib(), ok = x => x && x !== S.cur.t && L.includes(x);
  const q = S.queue.find(ok); if (q) return S.peek = q;
  if (!ok(S.peek)) S.peek = L.length > 1 ? pickNext(S.cur) : null;
  return S.peek;
}
function paintDeck(i, t, state, pos) {
  const d = $("dk" + i); d.classList.toggle("empty", !t);
  d.querySelector(".dk-state").textContent = state;
  d.querySelector(".dk-title").textContent = t ? t.name : (S.cur ? "No hay otra canción en la lista" : i ? "—" : "Nada sonando");
  d.querySelector(".dk-sub").textContent = t ? fmt(pos) + " / " + fmt(t.info.playEnd) + " · " + (t.info.key || "—") : "";
  d.querySelector(".dk-bpm span").textContent = t ? Math.round(t.info.bpm) : "";
  d.querySelector(".dk-bpm").hidden = !t;
  d.querySelector(".dk-bar i").style.width = (t && pos > 0 ? progress(t, pos) : 0) + "%";
}
function renderDecks() {
  if (!$("p-suena").classList.contains("on")) return;
  if (!S.cur || !ctx) { paintDeck(0, null, "", 0); paintDeck(1, null, "", 0); return; }
  const now = ctx.currentTime, mixing = S.nxt && now >= S.nxt.tm, leaving = !mixing && S.old && now < S.oldUntil && S.oldT;
  const move = m => m ? " · " + MOVES[m].toLowerCase() : "";
  paintDeck(S.slot, S.cur.t, !S.playing ? "En pausa" : leaving ? "Entrando" + move(S.cur.mv) : "Sonando", posAt(S.cur.d, now));
  const o = S.slot ^ 1;
  if (leaving) paintDeck(o, S.oldT, "Saliendo", posAt(S.old, now));
  else if (S.nxt) paintDeck(o, S.nxt.t, (mixing ? "Mezclando" : "Siguiente") + move(S.nxt.move), mixing ? posAt(S.nxt.deck, now) : 0);
  else { const p = peekNext(); paintDeck(o, p, p ? (S.planning ? "Preparando" : "Siguiente") : "", 0); }
}
function applyTheme() {
  const r = document.documentElement; if (S.theme === "auto") r.removeAttribute("data-theme"); else r.dataset.theme = S.theme;
  const light = S.theme === "light" || (S.theme === "auto" && matchMedia("(prefers-color-scheme: light)").matches);
  $("tc").content = light ? "#f2f5fa" : "#12141b";
}
// solo se redibuja lo que se está viendo (con miles de canciones, reconstruir todo en cada cambio de tema pesaba y gastaba batería)
function renderLib() {
  const on = id => $(id).classList.contains("on");
  if (on("p-inicio")) renderHome();
  else if (on("p-lista")) renderLists();
  else if (on("p-det")) renderDet();
  renderMini(); renderDecks();
}

async function storageInfo() {
  try { const e = await navigator.storage.estimate(); $("storage").textContent = "Guardado en el teléfono: " + (e.usage / 1048576).toFixed(0) + " MB de ~" + (e.quota / 1073741824).toFixed(1) + " GB disponibles."; } catch (e) { }
}

// ---------------------------------------------------------------- decks
function mkDeck(t, buf) {
  const d = { t, buf, rate: 1, t0: 0, o: 0, ramp: null, stopped: false };
  d.src = ctx.createBufferSource(); d.src.buffer = buf;
  const f = (type, fr, q) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = fr; n.Q.value = q; return n; };
  d.lo = f("lowshelf", 250, 0.7); d.mid = f("peaking", 1000, 0.5); d.hi = f("highshelf", 3500, 0.7);
  d.hp = f("highpass", 10, 0.7); d.lp = f("lowpass", 22000, 0.7);
  d.nrm = ctx.createGain(); d.nrm.gain.value = clamp(Math.pow(10, (-17 - t.info.loud) / 20), 0.35, 2.5);
  d.g = ctx.createGain(); d.send = ctx.createGain(); d.send.gain.value = 0;
  d.src.connect(d.lo); d.lo.connect(d.mid); d.mid.connect(d.hi); d.hi.connect(d.hp); d.hp.connect(d.lp); d.lp.connect(d.nrm); d.nrm.connect(d.g);
  d.g.connect(master); d.nrm.connect(d.send); d.send.connect(echoIn);
  return d;
}
function posAt(d, t) {
  if (!d.ramp || t <= d.ramp.ts) return d.o + (t - d.t0) * d.rate;
  const s = t - d.ramp.ts, base = d.o + (d.ramp.ts - d.t0) * d.rate, D = d.ramp.d, r = d.rate;
  return s < D ? base + r * s + (1 - r) * s * s / (2 * D) : base + r * D + (1 - r) * D / 2 + (s - D);
}
function timeAt(d, x) { let a = d.t0, b = d.t0 + (x - d.o) / Math.min(d.rate, 1) + 10; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; posAt(d, m) < x ? a = m : b = m; } return (a + b) / 2; }
function killDeck(d) { if (!d || d.stopped) return; d.stopped = true; try { d.src.stop(); } catch (e) { } setTimeout(() => { try { d.g.disconnect(); d.send.disconnect(); d.src.disconnect(); } catch (e) { } d.buf = null; d.src.buffer = null; }, 300); }

// automatización: valor v0→v1 entre las fracciones p0 y p1 de la mezcla (curva suave); geo = interpolación geométrica (filtros)
function sched(param, tm, D, p0, p1, v0, v1, geo) {
  const N = 10; param.setValueAtTime(v0, tm + p0 * D);
  for (let k = 1; k <= N; k++) { const s = smooth(k / N, 0, 1); param.linearRampToValueAtTime(geo ? v0 * Math.pow(v1 / v0, s) : v0 + (v1 - v0) * s, tm + (p0 + (p1 - p0) * k / N) * D); }
}
const KILL = -40, LOWMID = -30;

function chooseMove(prof, kc, en, ok, last) {
  const w = {}; for (const [m, x] of Object.entries(PROFILES[prof][1])) if (!S.off.includes(m)) w[m] = x;
  if (!ok) return "free_blend";
  if (!Object.keys(w).length) w.eq_blend = 1;
  const mul = (ns, f) => ns.forEach(n => { if (w[n]) w[n] *= f; });
  if (kc >= 0.7) { mul(["filter_blend", "lp_open", "quick_swap"], 1.8); mul(["eq_blend", "slow_fade"], 0.4); mul(["bass_kill"], 1.6); } else if (kc <= 0.1) mul(["eq_blend", "slow_fade"], 1.3);
  if (en > 0.25) { mul(["lp_open", "bass_swap"], 1.4); mul(["slow_fade"], 0.6); } else if (en < -0.25) { mul(["slow_fade", "eq_blend"], 1.4); mul(["quick_swap"], 0.6); }
  let e = Object.entries(w); if (last && e.length > 1) e = e.filter(x => x[0] !== last);
  let tot = e.reduce((s, x) => s + x[1], 0), r = Math.random() * tot;
  for (const [m, x] of e) { if ((r -= x) <= 0) return m; }
  return e[0][0];
}

// ---------------------------------------------------------------- reproducción
function pickNext(A) {
  const L = activeLib(), pool = L.filter(t => t !== A.t && !S.played.has(t.id));
  let c = pool; if (!c.length) { S.played.clear(); S.played.add(A.t.id); c = L.filter(t => t !== A.t); }
  if (!c.length) return null;
  if (!S.smart) return L[(L.indexOf(A.t) + 1) % L.length] || c[0];
  const en = L.map(t => t.info.energy).sort((a, b) => a - b), pct = t => (en.filter(x => x < t.info.energy).length + 0.5) / en.length;
  const tgt = arcTarget(S.arc, S.setN), melodic = PROFILES[S.genre][2];
  const cost = t => {
    const a = A.t.info, b = t.info;
    const r = Math.min(...[1, 2, 0.5].map(m => Math.abs(b.bpm * m - a.bpm) / a.bpm));
    let c0 = r + 0.1 * Math.abs(b.energy - a.energy) / (a.energy + 1e-9);
    if (S.harm) c0 += (melodic ? 0.25 : 0.07) * keyCost(a.key, b.key, a.keyConf, b.keyConf);
    if (tgt !== null && en.length >= 4) c0 += 0.18 * Math.abs(pct(t) - tgt);
    return c0;
  };
  const ranked = c.map(t => [cost(t), t]).sort((x, y) => x[0] - y[0]);
  const top = ranked.slice(0, 3).filter(x => x[0] <= ranked[0][0] + 0.12);
  return top[Math.floor(Math.random() * top.length)][1];
}

async function startFirst(t, from) {
  initAudio(); await ctx.resume(); S.userPaused = false;
  master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setValueAtTime(1, ctx.currentTime);
  const buf = await decodeBlob(t.blob);
  const d = mkDeck(t, buf); d.g.gain.value = 1;
  d.t0 = ctx.currentTime + 0.2; d.o = from && from > t.info.cue && from < t.info.playEnd - 5 ? from : t.info.cue; d.rate = 1;
  d.src.start(d.t0, d.o);
  S.cur = { t, d }; S.nxt = null; S.played.add(t.id); S.setN++; S.playing = true; S.lastMove = null; S.slot = 0; S.peek = null;
  setPlay(true);
  onTrackChange(); requestWake();
}
async function playNow(t, from) {
  if (S.cur) { if (S.nxt) cancelPlan(); killDeck(S.cur.d); killDeck(S.old); S.old = null; S.cur = null; }
  S.queue = []; S.returning = null;
  setPlay(true); showPage("suena");
  S.userPaused = false; try { await startFirst(t, from); } catch (e) { toast("No pude reproducir esa canción"); console.error(e); }
}

function cancelPlan() {
  const n = S.nxt; if (!n) return;
  killDeck(n.deck);
  const A = S.cur.d, now = ctx.currentTime;
  for (const p of [A.lo.gain, A.mid.gain, A.hi.gain, A.g.gain, A.send.gain, A.hp.frequency, A.lp.frequency]) { try { p.cancelScheduledValues(now); } catch (e) { } }
  try { A.src.stop(now + Math.max(1, (A.buf.duration - posAt(A, now)) / Math.max(A.rate, 0.5) + 1)); } catch (e) { }
  A.lo.gain.value = A.mid.gain.value = A.hi.gain.value = 0; A.g.gain.value = 1; A.send.gain.value = 0; A.hp.frequency.value = 10; A.lp.frequency.value = 22000;
  S.nxt = null;
}

async function plan(immediate) {
  if (S.planning || S.nxt || !S.cur) return;
  S.planning = true;
  try {
    const A = S.cur.d, ia = A.t.info;
    const nt = peekNext(); if (!nt) { S.planning = false; return; }
    renderDecks();
    const ib = nt.info;
    const buf = await decodeBlob(nt.blob);
    if (!S.cur || S.cur.d !== A) { S.planning = false; return; }
    const P = ia.period, now = ctx.currentTime;
    // ¿se puede mezclar a tempo?
    let best = null, mult = 1;
    for (const m of [1, 2, 0.5]) { const r = ia.bpm * m / ib.bpm; if (best === null || Math.abs(r - 1) < Math.abs(best - 1)) { best = r; mult = m; } }
    const ok = Math.abs(best - 1) <= LIMIT && ia.conf >= 0.25 && ib.conf >= 0.25;
    const kc = keyCost(ia.key, ib.key, ia.keyConf, ib.keyConf), en = (ib.energy - ia.energy) / (ia.energy + 1e-9);
    let move = chooseMove(S.genre, kc, en, ok, S.lastMove);
    let beats = move === "quick_swap" ? Math.max(4, S.beats / 2) : move === "slow_fade" ? S.beats * 1.5 : S.beats;
    if (kc >= 0.7 && beats > 8) beats = 8;
    const pos = posAt(A, now), span = ia.playEnd - ia.cue;
    let D = move === "free_blend" ? 10 : beats * P;
    let mixSrc;
    if (immediate) {                         // «Mezclar ya»: en el próximo beat de A con un poco de margen
      move = ok ? "eq_blend" : "free_blend"; beats = 8; D = move === "free_blend" ? 6 : beats * P;
      mixSrc = ia.cue + Math.ceil((pos + 2.5 - ia.cue) / P) * P;
    } else {
      let k = Math.floor((S.frac * span) / P / 16) * 16;
      mixSrc = ia.cue + k * P;
      while (mixSrc + D > ia.playEnd - 0.5 && k > 0) { k -= 16; mixSrc = ia.cue + k * P; }
      if (ia.conf < 0.25) mixSrc = Math.max(pos + 2, ia.cue + S.frac * span - D);
      if (mixSrc < pos + 2) mixSrc = pos + 2.5;
    }
    mixSrc = Math.min(mixSrc, ia.playEnd - D - 0.3);
    const tm = timeAt(A, mixSrc);
    if (tm < now + 0.3) { S.planning = false; return; }
    // el que entra
    const B = mkDeck(nt, buf); B.rate = move === "free_blend" ? 1 : best;
    B.t0 = tm; B.o = ib.cue;
    B.src.playbackRate.setValueAtTime(B.rate, 0);
    B.src.start(tm, B.o);
    schedule(A, B, move, tm, D);
    if (B.rate !== 1) { B.ramp = { ts: tm + D, d: 2 }; B.src.playbackRate.setValueAtTime(B.rate, tm + D); B.src.playbackRate.linearRampToValueAtTime(1, tm + D + 2); }
    A.src.stop(tm + D + 0.6);
    if (move === "echo_blend") echoDelay.delayTime.setValueAtTime(clamp(0.75 * P, 0.15, 2.5), tm);
    S.nxt = { t: nt, deck: B, tm, D, move, mixSrc };
    S.lastMove = move;
    updateNext();
  } catch (e) { console.error(e); toast("Error preparando la siguiente canción"); }
  S.planning = false;
}

function schedule(A, B, move, tm, D) {
  const lo = (a, b, A_, B_) => { sched(A.lo.gain, tm, D, a, b, 0, KILL); sched(B.lo.gain, tm, D, a, b, KILL, 0); };
  // estado inicial del que entra: sin graves, medios y agudos bajos
  B.lo.gain.setValueAtTime(KILL, 0); B.mid.gain.setValueAtTime(LOWMID, 0); B.hi.gain.setValueAtTime(LOWMID, 0);
  B.g.gain.setValueAtTime(1, 0);
  const inOut = (m0, m1, h0, h1, mo0, mo1, ho0, ho1) => {
    sched(B.mid.gain, tm, D, m0, m1, LOWMID, 0); sched(B.hi.gain, tm, D, h0, h1, LOWMID, 0);
    sched(A.mid.gain, tm, D, mo0, mo1, 0, LOWMID); sched(A.hi.gain, tm, D, ho0, ho1, 0, LOWMID);
  };
  const cut = () => { A.g.gain.setValueAtTime(1, tm + 0.97 * D); A.g.gain.linearRampToValueAtTime(0, tm + D); };
  const std = () => inOut(0.04, 0.40, 0, 0.30, 0.60, 0.98, 0.52, 0.92);
  switch (move) {
    case "bass_swap": case "quick_swap": case "filter_blend": case "lp_open":
      lo(0.485, 0.515); std(); cut();
      if (move === "filter_blend") { sched(A.hp.frequency, tm, D, 0.30, 0.95, 20, 2500, true); sched(B.lp.frequency, tm, D, 0, 0.55, 300, 18000, true); }
      if (move === "lp_open") sched(B.lp.frequency, tm, D, 0, 0.8, 300, 18000, true);
      break;
    case "slow_fade": lo(0.34, 0.66); inOut(0.02, 0.52, 0, 0.40, 0.48, 1.0, 0.40, 0.94); break;
    case "bass_kill":
      sched(A.lo.gain, tm, D, 0.2, 0.26, 0, KILL); sched(B.lo.gain, tm, D, 0.5, 0.53, KILL, 0); std(); cut(); break;
    case "echo_blend":
      lo(0.44, 0.56); std(); sched(A.send.gain, tm, D, 0.45, 0.9, 0, 1);
      A.g.gain.setValueAtTime(1, tm + 0.9 * D); A.g.gain.linearRampToValueAtTime(0, tm + 0.96 * D); break;
    default: lo(0.44, 0.56); std(); cut();         // eq_blend y mezcla libre
  }
}

function onTrackChange(move) {
  const t = S.cur.t;
  S.hist.push({ name: t.name, bpm: t.info.bpm, key: t.info.key, move: move || "" });
  // historial para «Anterior»: al volver atrás no se anota el tema que se deja
  if (S.lastT && S.lastT !== t && S.returning !== t) S.back = [...S.back, S.lastT].slice(-200);
  if (S.returning === t) S.returning = null;
  S.lastT = t; S.queue = S.queue.filter(x => x !== t); S.peek = null; peekNext();
  renderLib();
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: t.name, artist: "Mezclón", artwork: [{ src: "icons/icon-512.png", sizes: "512x512", type: "image/png" }] });
}
function updateNext() { renderLib(); }

function tick() {
  if (!ctx || !S.cur) return;
  const now = ctx.currentTime, A = S.cur.d;
  // pasó la mitad de la mezcla: el que entra pasa a ser el tema actual
  if (S.nxt && now >= S.nxt.tm + S.nxt.D * 0.5) {
    S.old = S.cur.d; S.oldT = S.cur.t; S.slot ^= 1; S.oldUntil = S.nxt.tm + S.nxt.D + 1; S.cur = { t: S.nxt.t, d: S.nxt.deck, mv: S.nxt.move }; S.nxt = null; S.played.add(S.cur.t.id); S.setN++; onTrackChange(S.cur.mv);
  }
  if (S.playing && ctx.state === "running") S.playSec += 0.4;
  sleepCheck();
  if (S.old && now > S.oldUntil) { killDeck(S.old); S.old = null; }
  const D = S.cur.d, pos = posAt(D, now), info = S.cur.t.info;
  renderMini(); renderDecks();
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = S.playing ? "playing" : "paused";
  if (S.playing && !S.nxt && !S.planning && ctx.state === "running") {
    const remain = info.playEnd - pos;
    if (remain < 120 && activeLib().length > 1) plan(false);
    else if (remain < 0.5) { S.playing = false; setPlay(false); }
  }
}
setInterval(tick, 400);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { tick(); requestWake(); } if (ctx && S.playing && !S.userPaused && ctx.state !== "running") ctx.resume().catch(() => { }); if (keepEl && S.playing && keepEl.paused) keepEl.play().catch(() => { }); });

async function requestWake() {
  try { if (S.wake && S.playing && "wakeLock" in navigator && !S.wl) { S.wl = await navigator.wakeLock.request("screen"); S.wl.addEventListener("release", () => S.wl = null); } } catch (e) { }
}
async function togglePlay() {
  initAudio();
  if (!S.cur) { const L = activeLib(); if (!L.length) return toast("Primero agregá canciones"); return playNow(S.smart ? L[Math.floor(Math.random() * L.length)] : L[0]); }
  if (!S.playing && ctx.state === "running" && !S.userPaused) { const L = activeLib(); return playNow(L[Math.floor(Math.random() * L.length)]); }   // el set terminó
  if (S.playing && ctx.state === "running") {
    S.userPaused = true; S.playing = false; setPlay(false);
    master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setValueAtTime(master.gain.value, ctx.currentTime); master.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.35);
    setTimeout(() => { if (S.userPaused) ctx.suspend(); }, 400); saveResume();
  } else {
    S.userPaused = false; await ctx.resume(); S.playing = true; setPlay(true); requestWake();
    master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setValueAtTime(0, ctx.currentTime); master.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.35);
  }
}
function saveResume() {
  if (!S.cur || !ctx) return;
  try { localStorage.setItem("mm-resume", JSON.stringify({ id: S.cur.t.id, pos: posAt(S.cur.d, ctx.currentTime), played: [...S.played], setN: S.setN, list: S.listId })); } catch (e) { }
}
setInterval(() => { if (S.playing) saveResume(); }, 5000);
function showResume() {
  try {
    const r = JSON.parse(localStorage.getItem("mm-resume") || "null"); if (!r) return;
    const t = S.lib.find(x => x.id === r.id); if (!t) return;
    const b = $("b-resume"); b.hidden = false; b.textContent = "Retomar: " + t.name + " (" + fmt(r.pos) + ")";
    b.onclick = () => { b.hidden = true; S.played = new Set(r.played || []); S.setN = r.setN || 0; if (r.list && S.lists.some(l => l.id === r.list)) S.listId = r.list; setPlay(true); playNow(t, r.pos); };
  } catch (e) { }
}
const REINICIO_S = 3;   // pasado este tiempo, «Anterior» primero reinicia el tema (igual que en la PC)
async function restart() {
  const t = S.cur.t, buf = S.cur.d.buf;
  if (S.nxt) cancelPlan();
  killDeck(S.cur.d); killDeck(S.old); S.old = null;
  const d = mkDeck(t, buf); d.g.gain.value = 1; d.t0 = ctx.currentTime + 0.05; d.o = t.info.cue; d.src.start(d.t0, d.o);
  S.cur = { t, d }; renderLib();
}
async function prev() {
  if (!S.cur || S.going) return;
  if (!S.playing || ctx.state !== "running") return playNow(S.cur.t);
  const now = ctx.currentTime;
  if ((S.nxt && now >= S.nxt.tm) || (S.old && now < S.oldUntil)) return toast("Se está mezclando: probá en unos segundos");
  if (S.returning) return;
  const L = activeLib(), valid = S.back.filter(x => x !== S.cur.t && L.includes(x));
  if (posAt(S.cur.d, now) - S.cur.t.info.cue > REINICIO_S || !valid.length) return restart();
  S.going = true;
  try {
    const target = valid[valid.length - 1], actual = S.cur.t;
    for (let i = 0; i < 40 && S.planning; i++) await new Promise(r => setTimeout(r, 100));
    const tenia = S.nxt ? S.nxt.t : S.peek;
    if (S.nxt) cancelPlan();
    S.back = S.back.slice(0, S.back.lastIndexOf(target));
    S.queue = [target, actual, ...(tenia && tenia !== target && tenia !== actual ? [tenia] : [])];
    S.returning = target;
    await plan(true);
    if (!S.nxt) { S.queue = []; S.returning = null; await restart(); }   // no quedaba tiempo para mezclar
  } finally { S.going = false; }
}
async function skip() {
  if (!S.cur || S.going) return;
  if (S.nxt && ctx.currentTime >= S.nxt.tm) return toast("Ya se está mezclando");
  if (activeLib().length < 2) return toast("Hace falta otra canción");
  for (let i = 0; i < 40 && S.planning; i++) await new Promise(r => setTimeout(r, 100));
  S.going = true;
  try { if (S.nxt) cancelPlan(); await plan(true); } finally { S.going = false; }
}

// ---------------------------------------------------------------- temporizador de sueño
function sleepCheck() {
  const el = $("sleepleft");
  if (!S.sleepAt) { if (el.textContent) el.textContent = ""; return; }
  const left = S.sleepAt - Date.now();
  if (left > 0) { el.textContent = "Se apaga en " + Math.ceil(left / 60000) + " min"; return; }
  S.sleepAt = 0; $("s-sleep").value = "0"; el.textContent = "";
  if (S.playing && ctx.state === "running") {                      // fundido de 8 s y pausa
    master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setValueAtTime(master.gain.value, ctx.currentTime); master.gain.linearRampToValueAtTime(0, ctx.currentTime + 8);
    S.userPaused = true; S.playing = false; setPlay(false); saveResume();
    setTimeout(() => { if (S.userPaused) ctx.suspend(); }, 8300);
  }
}

// ---------------------------------------------------------------- resumen del set (imagen para compartir)
async function makeWrapped() {
  if (!S.hist.length) return toast("Primero poné a sonar algo");
  try { await document.fonts.load("80px Anton"); await document.fonts.load("30px Fira"); } catch (e) { }
  const W = 1080, H = 1920, c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
  const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, "#101218"); bg.addColorStop(1, "#1a1d26"); g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const glow = (x, y, col) => { const r = g.createRadialGradient(x, y, 0, x, y, 700); r.addColorStop(0, col); r.addColorStop(1, "transparent"); g.fillStyle = r; g.fillRect(0, 0, W, H); };
  glow(100, 200, "rgba(25,230,255,.22)"); glow(1000, 1700, "rgba(255,59,212,.22)");
  const logo = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = "icons/icon-512.png"; });
  if (logo) g.drawImage(logo, 80, 90, 150, 150);
  const grad = g.createLinearGradient(260, 0, 760, 0); grad.addColorStop(0, "#19e6ff"); grad.addColorStop(1, "#ff3bd4");
  g.fillStyle = grad; g.font = "96px Anton, sans-serif"; g.textBaseline = "alphabetic"; g.fillText("MEZCLÓN MÓVIL", 260, 190);
  g.fillStyle = "#e9ecf2"; g.font = "150px Anton, sans-serif"; g.fillText("MI SET", 80, 440);
  const h = S.hist, mins = Math.max(1, Math.round(S.playSec / 60)), bpm = Math.round(h.reduce((s, x) => s + x.bpm, 0) / h.length);
  const mv = {}; h.forEach(x => { if (x.move) mv[x.move] = (mv[x.move] || 0) + 1; });
  const top = Object.entries(mv).sort((x, y) => y[1] - x[1])[0];
  const stats = [[String(h.length), "temas"], [String(mins), "minutos"], [String(bpm), "BPM medio"]];
  stats.forEach(([v, l], i) => { const x = 80 + i * 330; g.fillStyle = "#19e6ff"; g.font = "120px Anton, sans-serif"; g.fillText(v, x, 640); g.fillStyle = "#6f7788"; g.font = "600 36px Fira, sans-serif"; g.fillText(l, x, 700); });
  g.fillStyle = "#ff3bd4"; g.font = "600 40px Fira, sans-serif";
  g.fillText(top ? "Mezcla favorita: " + MOVES[top[0]].toLowerCase() : "Primer tema de la noche", 80, 800);
  g.fillStyle = "#e9ecf2"; g.font = "700 44px Fira, sans-serif"; g.fillText("Lo que sonó", 80, 920);
  const rows = h.slice(-10); let y = 1000;
  rows.forEach((x, i) => {
    g.fillStyle = "#6f7788"; g.font = "600 34px Fira, sans-serif"; g.fillText(String(h.length - rows.length + i + 1).padStart(2, "0"), 80, y);
    g.fillStyle = "#e9ecf2"; g.font = "600 38px Fira, sans-serif"; let n = x.name; while (g.measureText(n).width > 700 && n.length > 3) n = n.slice(0, -2); if (n !== x.name) n += "…"; g.fillText(n, 170, y);
    g.fillStyle = "#6f7788"; g.font = "500 30px Fira, sans-serif"; g.fillText(Math.round(x.bpm) + " · " + (x.key || "—"), 900, y); y += 76;
  });
  g.fillStyle = "#6f7788"; g.font = "500 32px Fira, sans-serif"; g.fillText("Mezclado automáticamente con Mezclón", 80, 1830);
  return await new Promise(r => c.toBlob(r, "image/png"));
}
async function showWrapped() {
  const blob = await makeWrapped(); if (!blob) return;
  const url = URL.createObjectURL(blob); $("wrap-img").src = url; $("wrap").hidden = false;
  $("wrap-share").onclick = async () => {
    const file = new File([blob], "mezclon-set.png", { type: "image/png" });
    try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: "Mi set en Mezclón" }); return; } } catch (e) { if (e && e.name === "AbortError") return; }
    const l = document.createElement("a"); l.href = url; l.download = "mezclon-set.png"; l.click();
  };
  $("wrap-close").onclick = () => { $("wrap").hidden = true; URL.revokeObjectURL(url); };
}

// ---------------------------------------------------------------- interfaz
function showPage(p) {
  document.querySelectorAll(".page").forEach(e => e.classList.toggle("on", e.id === "p-" + p));
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("on", b.dataset.p === (p === "det" ? "lista" : p)));
  const m = document.querySelector("main"); if (m) m.scrollTop = 0; renderLib();
}
async function boot() {
  cfgLoad();
  $("ver").textContent = "v" + VERSION;
  for (const [k, v] of Object.entries(PROFILES)) { const o = document.createElement("option"); o.value = k; o.textContent = v[0]; $("s-genre").appendChild(o); }
  $("s-genre").value = S.genre; $("s-arc").value = S.arc; $("c-smart").checked = S.smart; $("c-harm").checked = S.harm; $("c-wake").checked = S.wake;
  $("s-genre").onchange = e => { S.genre = e.target.value; S.peek = null; cfgSave(); }; $("s-arc").onchange = e => { S.arc = e.target.value; S.peek = null; cfgSave(); };
  $("c-smart").onchange = e => { S.smart = e.target.checked; S.peek = null; cfgSave(); }; $("c-harm").onchange = e => { S.harm = e.target.checked; S.peek = null; cfgSave(); };
  $("c-wake").onchange = e => { S.wake = e.target.checked; cfgSave(); if (!S.wake && S.wl) S.wl.release(); };
  document.querySelectorAll("nav button").forEach(b => b.onclick = () => showPage(b.dataset.p));
  const pickInto = (id, listFn) => $(id).onchange = e => { const fs = [...e.target.files]; e.target.value = ""; addToList(fs, listFn()); };
  pickInto("f-files", () => null); pickInto("f-dir", () => null); pickInto("f-files2", () => null); pickInto("f-dir2", () => null);
  pickInto("d-files", () => S.detId); pickInto("d-dir", () => S.detId);
  $("b-play").onclick = togglePlay; $("b-skip").onclick = skip; $("b-prev").onclick = prev;
  $("s-sleep").onchange = e => { const m = +e.target.value; S.sleepAt = m ? Date.now() + m * 60000 : 0; sleepCheck(); };
  $("b-wrap").onclick = showWrapped;
  $("ql").oninput = renderLists; $("b-lsort").onclick = () => { S.lsort = S.lsort === "n" ? "az" : "n"; cfgSave(); renderLists(); }; $("b-lview").onclick = () => { S.lview = S.lview === "grid" ? "rows" : "grid"; cfgSave(); renderLists(); };
  $("d-back").onclick = () => showPage("lista"); $("d-edit").onclick = openEdit; $("d-pin").onclick = () => togglePin(S.detId); $("d-more").onclick = () => { const l = listById(S.detId); menu(l.name, [["Compartir lista", () => shareList(l.id)], ["Duplicar lista", () => dupList(l.id)], ["Borrar lista", () => deleteListId(l.id), true]]); };
  $("d-play").onclick = () => { const l = listById(S.detId); const items = l.ids.map(id => S.lib.find(t => t.id === id)).filter(Boolean); if (!items.length) return toast("La lista está vacía"); S.listId = l.id; S.sel.clear(); touchList(l); playNow(S.smart ? items[Math.floor(Math.random() * items.length)] : items[0]); };
  $("f-paq").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) openPackage(f); };
  $("b-code").onclick = () => { $("c-text").value = ""; $("code").hidden = false; };
  $("c-cancel").onclick = () => $("code").hidden = true; $("c-ok").onclick = async () => { if (await importCode($("c-text").value)) $("code").hidden = true; };
  $("e-cancel").onclick = () => $("edit").hidden = true; $("e-ok").onclick = saveEdit; $("e-noimg").onclick = () => { editImg = ""; paintCv($("e-cv"), $("e-name").value || "?", ""); };
  $("e-name").oninput = () => { if (!editImg) paintCv($("e-cv"), $("e-name").value || "?", ""); };
  $("e-img").onchange = async e => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; try { editImg = await loadCover(f); paintCv($("e-cv"), "", editImg); } catch (er) { toast("No pude abrir esa imagen"); } };
  $("mini").onclick = ev => { if (ev.target.closest("button")) return; showPage("suena"); }; $("m-play").onclick = togglePlay; $("m-skip").onclick = skip; $("m-prev").onclick = prev;
  $("s-theme").value = S.theme; $("s-theme").onchange = e => { S.theme = e.target.value; cfgSave(); applyTheme(); };
  applyTheme(); matchMedia("(prefers-color-scheme: light)").addEventListener && matchMedia("(prefers-color-scheme: light)").addEventListener("change", applyTheme);
  $("s-beats").value = String(S.beats); $("s-beats").onchange = e => { S.beats = +e.target.value; cfgSave(); };
  $("s-frac").value = String(S.frac); $("s-frac").onchange = e => { S.frac = +e.target.value; cfgSave(); };
  $("s-max").value = String(S.maxTracks); $("s-max").onchange = e => { S.maxTracks = +e.target.value; cfgSave(); };
  for (const [k, nm] of Object.entries(MOVES)) { if (k === "free_blend") continue; const l = document.createElement("label"); l.innerHTML = '<input type="checkbox"> <span></span>'; l.querySelector("span").textContent = nm.charAt(0) + nm.slice(1).toLowerCase(); const cb = l.querySelector("input"); cb.checked = !S.off.includes(k); cb.onchange = () => { S.off = S.off.filter(x => x !== k); if (!cb.checked) S.off.push(k); cfgSave(); }; $("moves").appendChild(l); }
  for (let i = 0; i < 3; i++) { const r = $("e-" + i); r.value = S.eq[i]; $("ev-" + i).textContent = S.eq[i] + " dB"; r.oninput = () => { S.eq[i] = +r.value; $("ev-" + i).textContent = r.value + " dB"; applySound(); cfgSave(); }; }
  $("b-eq0").onclick = () => { S.eq = [0, 0, 0]; for (let i = 0; i < 3; i++) { $("e-" + i).value = 0; $("ev-" + i).textContent = "0 dB"; } applySound(); cfgSave(); };
  $("b-clear").onclick = async () => { if (confirm("¿Borrar toda la música guardada en este teléfono?")) { if (S.cur) { if (S.nxt) cancelPlan(); killDeck(S.cur.d); killDeck(S.old); S.old = null; S.cur = null; } S.back = []; S.queue = []; S.lastT = S.peek = S.returning = null; setPlay(false); await DB.clear(); await DB.clearLists(); S.lib = []; S.lists = []; S.listId = ""; S.sel.clear(); showPage("inicio"); renderLib(); storageInfo(); } };
  const net = () => $("net").textContent = navigator.onLine ? "en línea" : "sin internet";
  addEventListener("online", net); addEventListener("offline", net); net();
  if ("mediaSession" in navigator) { navigator.mediaSession.setActionHandler("play", togglePlay); navigator.mediaSession.setActionHandler("pause", togglePlay); navigator.mediaSession.setActionHandler("nexttrack", skip); navigator.mediaSession.setActionHandler("previoustrack", prev); }
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { }
  try { await DB.open(); S.lib = (await DB.all()).sort((a, b) => a.added - b.added); S.lists = await DB.lists(); } catch (e) { toast("No pude abrir el almacenamiento del teléfono"); }
  S.lists.forEach(l => { l.desc = l.desc || ""; l.cover = l.cover || ""; l.pin = !!l.pin; l.last = +l.last || 0; });
  // 0.5.0: ya no hay canciones sueltas; las que quedaron sin lista de versiones anteriores van a una lista «Sin lista»
  const used = new Set(S.lists.flatMap(l => l.ids)), orph = S.lib.filter(t => !used.has(t.id));
  if (orph.length) { let l = S.lists.find(x => x.id === "l-sinlista"); if (!l) { l = { id: "l-sinlista", name: "Sin lista", ids: [], desc: "Canciones que tenías sueltas", cover: "", pin: false, last: 0 }; S.lists.push(l); } l.ids.push(...orph.map(t => t.id)); try { await DB.putList(l); } catch (e) { } }
  renderLib(); storageInfo(); showResume();
  registerSW();
  window.__mm = { S, openPackage, shareList, importCode, openDet, listsSorted, showPage, renderLib, askList, addToList, pruneOrphans, makeWrapped, sleepCheck, activeLib, plan, tick, addFiles, playNow, skip, prev, posAt, get ctx() { return ctx; }, get master() { return master; } };
}

// ---------------------------------------------------------------- actualizaciones (PWA)
function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(reg => {
    const offer = w => { toast("Hay una versión nueva: tocá acá para actualizar", 0); $("toast").onclick = () => { $("toast").hidden = true; w.postMessage("skip"); }; };
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener("updatefound", () => { const w = reg.installing; w && w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) offer(w); }); });
    $("b-upd").onclick = async () => { try { await reg.update(); toast(reg.waiting || reg.installing ? "Descargando la nueva versión…" : "Ya tenés la última versión"); } catch (e) { toast("No pude buscar (¿sin internet?)"); } };
    setInterval(() => reg.update().catch(() => { }), 3600e3);
  }).catch(() => { });
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloaded && !S.playing) { reloaded = true; location.reload(); } else if (!reloaded) toast("Versión nueva lista: se aplica al reabrir"); });
}
boot();
