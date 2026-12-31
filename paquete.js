"use strict";
// Lista con canciones en un solo archivo (.mezclon), igual que en la PC: zip sin comprimir con lista.json, audio/ y portada.jpg.
const PAQ = (() => {
  const AUDIO = /^audio\/\d{3,4}\.(mp3|m4a|aac|wav|flac|ogg|opus|webm|mp4|aif|aiff)$/i;
  const MAL = "Ese archivo no es una lista de Mezclón o está dañado";
  const bytes = async (b, a, z) => new DataView(await b.slice(a, z).arrayBuffer());

  // abre el zip sin cargarlo entero en memoria
  async function abrir(file) {
    const n = file.size, cola = await bytes(file, Math.max(0, n - 65558), n);
    let p = cola.byteLength - 22; while (p >= 0 && cola.getUint32(p, true) !== 0x06054b50) p--;
    if (p < 0) throw new Error(MAL);
    const cant = cola.getUint16(p + 10, true), largo = cola.getUint32(p + 12, true), ini = cola.getUint32(p + 16, true);
    if (cant > 1100 || largo > 2e6 || ini + largo > n) throw new Error(MAL);
    const dir = await bytes(file, ini, ini + largo), entradas = new Map();
    for (let i = 0, o = 0; i < cant; i++) {
      if (dir.getUint32(o, true) !== 0x02014b50) throw new Error(MAL);
      const metodo = dir.getUint16(o + 10, true), tam = dir.getUint32(o + 20, true), ln = dir.getUint16(o + 28, true),
        extra = dir.getUint16(o + 30, true), com = dir.getUint16(o + 32, true), local = dir.getUint32(o + 42, true);
      const nombre = new TextDecoder().decode(new Uint8Array(dir.buffer, o + 46, ln));
      entradas.set(nombre, { metodo, tam, local }); o += 46 + ln + extra + com;
    }
    const sacar = async nombre => {
      const e = entradas.get(nombre); if (!e || e.metodo !== 0) throw new Error(MAL);
      const h = await bytes(file, e.local, e.local + 30), de = e.local + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      return file.slice(de, de + e.tam);
    };
    return { entradas, sacar };
  }

  async function leer(file) {
    try {
      const z = await abrir(file), e = z.entradas.get("lista.json"); if (!e || e.tam > 1e6) throw new Error(MAL);
      const d = JSON.parse(await (await z.sacar("lista.json")).text());
      if (d.app !== "mezclon" || d.v !== 1) throw new Error(MAL);
      const temas = d.t.slice(0, 1000).filter(t => AUDIO.test(t.f) && z.entradas.has(t.f))
        .map(t => ({ f: t.f, t: String(t.t || "Tema").slice(0, 150), y: /^[A-Za-z0-9_-]{11}$/.test(t.y) ? t.y : "" }));
      if (!temas.length) throw new Error(MAL);
      let portada = null; const c = z.entradas.get("portada.jpg");
      if (c && c.tam < 2e6) portada = new Blob([await z.sacar("portada.jpg")], { type: "image/jpeg" });
      return { nombre: String(d.n || "").trim().slice(0, 60) || "Lista recibida", desc: String(d.d || "").slice(0, 200), temas, portada, sacar: z.sacar };
    } catch (e) { throw new Error(MAL); }
  }

  const TABLA = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  async function crc(blob) {
    let c = 0xffffffff;
    for (let a = 0; a < blob.size; a += 1 << 20) {
      const u = new Uint8Array(await blob.slice(a, a + (1 << 20)).arrayBuffer());
      for (let i = 0; i < u.length; i++) c = TABLA[(c ^ u[i]) & 255] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  // archivos: [[nombre, Blob]] -> Blob zip sin comprimir
  async function zip(archivos, avance) {
    const partes = [], dir = []; let pos = 0, i = 0;
    for (const [nombre, blob] of archivos) {
      avance && avance(++i, archivos.length);
      const n = new TextEncoder().encode(nombre), c = await crc(blob);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 0x21, true);
      h.setUint32(14, c, true); h.setUint32(18, blob.size, true); h.setUint32(22, blob.size, true); h.setUint16(26, n.length, true);
      const d = new DataView(new ArrayBuffer(46));
      d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x0800, true); d.setUint16(14, 0x21, true);
      d.setUint32(16, c, true); d.setUint32(20, blob.size, true); d.setUint32(24, blob.size, true); d.setUint16(28, n.length, true); d.setUint32(42, pos, true);
      partes.push(h.buffer, n, blob); dir.push(d.buffer, n); pos += 30 + n.length + blob.size;
    }
    const largo = dir.reduce((s, x) => s + x.byteLength, 0), f = new DataView(new ArrayBuffer(22));
    if (pos + largo > 0xfffffff0) throw new Error("La lista es demasiado grande para un solo archivo");
    f.setUint32(0, 0x06054b50, true); f.setUint16(8, archivos.length, true); f.setUint16(10, archivos.length, true); f.setUint32(12, largo, true); f.setUint32(16, pos, true);
    return new Blob([...partes, ...dir, f.buffer], { type: "application/octet-stream" });
  }

  // código de texto «MEZCLON1:…» de la PC: nombres y orden, sin canciones
  async function codigo(texto) {
    const s = String(texto || "").replace(/\s+/g, "");
    if (!s.startsWith("MEZCLON1:") || s.length > 400009) throw new Error("Eso no parece un código de lista de Mezclón");
    try {
      const b = atob(s.slice(9).replace(/-/g, "+").replace(/_/g, "/")), u = Uint8Array.from(b, c => c.charCodeAt(0));
      const lector = new Blob([u]).stream().pipeThrough(new DecompressionStream("deflate")).getReader(), trozos = []; let total = 0;
      for (;;) { const { done, value } = await lector.read(); if (done) break; total += value.length; if (total > 1e6) throw 0; trozos.push(value); }
      const d = JSON.parse(await new Blob(trozos).text());
      if (d.v !== 1 || !d.t.length) throw 0;
      return { nombre: String(d.n || "").slice(0, 60) || "Lista compartida", desc: String(d.d || "").slice(0, 200), temas: d.t.slice(0, 1000).map(x => ({ y: String(x[0]), t: String(x[1]).slice(0, 150) })) };
    } catch (e) { throw new Error("El código está cortado o dañado: copialo de nuevo completo"); }
  }

  const limpio = t => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(official|oficial|video|audio|lyrics?|letra|hd|4k|videoclip)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  // qué canción guardada corresponde a un tema del código
  function parecida(tema, lib) {
    const porId = lib.find(x => x.yt && x.yt === tema.y); if (porId) return porId;
    const a = limpio(tema.t), pa = new Set(a.split(" ")); if (!a) return null;
    let mejor = null, nota = 0;
    for (const x of lib) {
      const b = limpio(x.name); if (!b) continue;
      if (a === b) return x;
      const pb = new Set(b.split(" ")), comun = [...pa].filter(w => pb.has(w)).length, v = comun / Math.max(pa.size, pb.size);
      if (v > nota) { nota = v; mejor = x; }
    }
    return nota >= 0.75 ? mejor : null;
  }
  return { leer, zip, codigo, parecida };
})();
