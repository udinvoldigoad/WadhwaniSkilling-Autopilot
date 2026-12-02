// Kunci jawaban hasil dump file data Storyline (folder story-dump/, dibuat pengguna 02-12).
// Dipakai SEBELUM AI, dan tetap dijawab lewat klik di tampilan.
// Sumber (urutan prioritas):
//   - katalog.md   : per slide semua opsi [BENAR]/[salah] + teks soal + materi
//   - statements.md: soal "Lakukan / Jangan Lakukan" → pernyataan => Do / Don't
//   - kunci.json   : cadangan kalau katalog nggak ada. LOSSY: disusun per id slide, padahal id yang sama dipakai
//                    beberapa paket dengan jawaban beda (6PeLHdl6JUz) → versi lain tertimpa
// Cocok = SEMUA opsi entri ada di layar (bukan cuma jawaban benarnya). Bentrok/ragu/sudah terbukti salah → AI.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { log } from "./log.js";

export type KeyEntry = { id: string; course: string; type: string; question: string; options: { text: string; ok: boolean }[] };
export type Statement = { id: string; course: string; text: string; doIt: boolean };
type Key = { entries: KeyEntry[]; statements: Statement[] };

const DIR = path.join(process.cwd(), "story-dump");
let cache: Key | null = null;

/** Huruf kecil, tanda baca & spasi berlebih dibuang (data.js kadang beda spasi/titik dengan teks di layar). */
export const normKey = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const read = (f: string) => (existsSync(path.join(DIR, f)) ? readFileSync(path.join(DIR, f), "utf8") : "");

/** katalog.md: "## materi" → "### slide <id> (…)" → "Soal: …" → "Jenis: <type> (…)" → "  [BENAR] …" / "  [salah] …" */
export function parseKatalog(md: string): KeyEntry[] {
  const out: KeyEntry[] = [];
  let course = "";
  for (const block of md.split(/^(?=##+ )/m)) {
    const head = block.split("\n")[0];
    if (/^## (?!#)/.test(head)) { course = head.replace(/^## /, "").trim(); continue; }
    const id = head.match(/^### slide (\S+)/)?.[1];
    if (!id) continue;
    const type = block.match(/^Jenis: (\w+)/m)?.[1] ?? "";
    const question = block.match(/^Soal: (.+)$/m)?.[1]?.trim() ?? "";
    const options = [...block.matchAll(/^\s+\[(BENAR|salah)\] (.+)$/gm)].map((m) => ({ ok: m[1] === "BENAR", text: m[2].trim() }));
    if ((type === "multiplechoice" || type === "multipleresponse") && options.some((o) => o.ok)) out.push({ id, course, type, question, options });
  }
  return out;
}

/** statements.md: "- <materi> / <id>: <pernyataan> | <feedback> … => Do|Don't" */
export function parseStatements(md: string): Statement[] {
  const out: Statement[] = [];
  for (const m of md.matchAll(/^- (.+?) \/ (\S+): (.+?) => (Do|Don't)\s*$/gm)) {
    out.push({ course: m[1].trim(), id: m[2], text: m[3].split(" | ")[0].trim(), doIt: m[4] === "Do" });
  }
  return out;
}

function load(): Key {
  if (cache) return cache;
  cache = { entries: [], statements: [] };
  try {
    cache.entries = parseKatalog(read("katalog.md"));
    cache.statements = parseStatements(read("statements.md"));
    if (!cache.entries.length && read("kunci.json")) {
      // cadangan: cuma jawaban benar, tanpa opsi salah (pencocokan lebih lemah)
      const raw = JSON.parse(read("kunci.json")) as Record<string, { course?: string; type?: string; correct?: { text?: string | null }[] }>;
      for (const [id, v] of Object.entries(raw)) {
        if (v.type !== "multiplechoice" && v.type !== "multipleresponse") continue;
        const options = (v.correct ?? []).map((c) => ({ text: String(c.text ?? "").trim(), ok: true })).filter((o) => o.text);
        if (options.length) cache.entries.push({ id, course: v.course ?? "", type: v.type, question: "", options });
      }
    }
    if (cache.entries.length || cache.statements.length)
      log(`[kunci] dimuat: ${cache.entries.length} soal pilihan + ${cache.statements.length} pernyataan Lakukan/Jangan (story-dump/)`);
  } catch (e) {
    log(`[kunci] story-dump/ gagal dibaca (${String(e).slice(0, 80)}) → pakai AI saja`);
  }
  return cache;
}

/** Ada kunci jawaban yang bisa dipakai (story-dump/ terisi)? */
export const hasKey = () => { const k = load(); return k.entries.length + k.statements.length > 0; };

/** Sama persis setelah dinormalisasi, atau (teks panjang) salah satu memuat yang lain. */
function same(a: string, b: string) {
  if (a === b) return true;
  return a.length >= 20 && b.length >= 20 && (a.includes(b) || b.includes(a));
}

// ── Hasil teramati (belajar dari penilaian platform sendiri) ─────────────────────────────────────────────
// story-dump/teramati.json: per (judul pelajaran + set opsi) → jawaban yang dinilai ✅ dan kombinasi yang ❌.
// Lebih dipercaya dari katalog: datang langsung dari penilaian platform di pelajaran yang sama.
// qid = identitas soal (kunci slide termasuk teks skenario). 235 Pikirkan 2 (06.11): 3 skenario opsinya SAMA → dulu
// jawaban skenario 1 ("Pelanggan Potensial") dipakai di skenario 2 → ❌ 2×. Entri tanpa qid (lama) nggak dipakai
// kalau soal sekarang punya qid.
type Seen = { lesson: string; options: string[]; qid?: string; correct?: string[]; wrong: string[][]; at: string };
const SEEN_FILE = "teramati.json";
let seen: Seen[] | null = null;
const seenSig = (lesson: string, options: string[], qid = "") => `${normKey(lesson)}|${normKey(qid)}|${options.map(normKey).sort().join("|")}`;
const sameQid = (s: Seen, qid: string) => (qid ? normKey(s.qid ?? "") === normKey(qid) : true);

function loadSeen(): Seen[] {
  if (seen) return seen;
  try { seen = JSON.parse(read(SEEN_FILE) || "[]"); } catch { seen = []; }
  return seen!;
}

/** Catat hasil jawaban (dipanggil setelah feedback ✅/❌). Nggak ditulis saat `npm test`. */
export function recordResult(lesson: string, options: string[], picked: string[], ok: boolean, qid = "") {
  if (!lesson || options.length < 2 || process.env.NODE_TEST_CONTEXT) return;
  const list = loadSeen();
  const sig = seenSig(lesson, options, qid);
  let s = list.find((x) => seenSig(x.lesson, x.options, x.qid) === sig);
  if (!s) { s = { lesson, options, wrong: [], at: "" }; if (qid) s.qid = qid; list.push(s); }
  if (ok) s.correct = picked;
  else if (!s.wrong.some((w) => w.length === picked.length && w.every((t) => picked.includes(t)))) s.wrong.push(picked);
  s.at = new Date().toISOString();
  try {
    if (existsSync(DIR)) writeFileSync(path.join(DIR, SEEN_FILE), JSON.stringify(list, null, 1));
  } catch { /* nggak fatal */ }
}

/** Kombinasi yang pernah ❌ untuk opsi-opsi ini di pelajaran ini (buat `avoid` AI). */
export function seenWrong(lesson: string, texts: string[], qid = ""): string[][] {
  const vis = texts.map(normKey);
  return loadSeen()
    .filter((s) => sameLesson(s.lesson, lesson) && sameQid(s, qid) && s.options.every((o) => vis.includes(normKey(o))))
    .flatMap((s) => s.wrong);
}

/** Judul pelajaran ≈ nama materi di katalog ("… - Melakukan" = Praktikkan pelajaran itu). */
export function sameLesson(a: string, b: string) {
  const x = normKey(a).replace(/ melakukan$/, ""), y = normKey(b).replace(/ melakukan$/, "");
  return !!x && !!y && (x === y || (x.length >= 15 && y.length >= 15 && (x.includes(y) || y.includes(x))));
}

/**
 * Jawaban dari kunci untuk teks yang tampil di slide (`texts`, urutan sama dengan elemen). Return nomor 1-based
 * (posisi di `texts`), atau null kalau nggak yakin. `tried` = kombinasi teks yang sudah salah di slide ini.
 * `lesson` = judul pelajaran di breadcrumb → menyelesaikan bentrok antar materi & mencari hasil teramati.
 */
export function keyAnswer(texts: string[], tried: string[][] = [], key: Key = load(), lesson = "", seenList: Seen[] = loadSeen(), qid = ""): number[] | null {
  if (texts.length < 2) return null;
  const vis = texts.map(normKey);
  const idx = (t: string) => {
    const n = normKey(t);
    const hits = vis.map((v, i) => (same(v, n) ? i + 1 : 0)).filter(Boolean);
    return hits.length === 1 ? hits[0] : 0;
  };
  const isTried = (picks: number[]) => {
    const picked = picks.map((p) => texts[p - 1]);
    return [...tried, ...(lesson ? seenWrong(lesson, texts, qid) : [])]
      .some((g) => g.length === picked.length && picked.every((t) => g.some((x) => normKey(x) === normKey(t))));
  };

  // 0. Hasil teramati di pelajaran ini (✅ dari platform) → paling dipercaya
  if (lesson) {
    for (const s of seenList) {
      if (!s.correct || !sameLesson(s.lesson, lesson) || !sameQid(s, qid) || !s.options.every((o) => idx(o))) continue;
      const picks = s.correct.map(idx).sort((a, b) => a - b);
      // Yang barusan salah di slide ini jangan dipakai lagi (06.11: dipakai 2× walau sudah ❌)
      if (picks.every(Boolean) && !isTried(picks)) { log(`[kunci] cocok hasil teramati (${s.lesson})`); return picks; }
    }
  }

  const found: { picks: number[]; src: string; strong: boolean; course: string }[] = [];

  // 1. Lakukan / Jangan Lakukan: pernyataan di layar → Do / Don't
  const doIdx = vis.findIndex((v) => v === "lakukan") + 1;
  const dontIdx = vis.findIndex((v) => v === "jangan lakukan") + 1;
  if (doIdx && dontIdx) {
    for (const s of key.statements) {
      if (idx(s.text)) found.push({ picks: [s.doIt ? doIdx : dontIdx], src: `${s.id} (${s.course}, pernyataan)`, strong: true, course: s.course });
    }
  }

  // 2. Pilihan: SEMUA opsi entri harus ada di layar (masing-masing tepat satu kali)
  for (const e of key.entries) {
    // Entri yang opsinya cuma "Lakukan / Jangan Lakukan" sama di semua slide jenis itu → nggak bisa membedakan
    // (cocok ke 8+ slide sekaligus & bentrok dengan statements.md). Jawabannya dari pernyataan di atas.
    if (e.options.every((o) => /^(jangan )?lakukan$/.test(normKey(o.text)))) continue;
    const pos = e.options.map((o) => idx(o.text));
    if (pos.some((p) => !p) || new Set(pos).size !== pos.length) continue;
    const picks = e.options.map((o, i) => (o.ok ? pos[i] : 0)).filter(Boolean).sort((a, b) => a - b);
    if (e.type === "multiplechoice" && picks.length !== 1) continue;
    // Entri cadangan (kunci.json, cuma opsi benar) → gampang kebetulan cocok → lemah
    const strong = (!!e.question && !!idx(e.question)) || e.options.some((o) => !o.ok);
    found.push({ picks, src: `${e.id} (${e.course}, ${e.type})`, strong, course: e.course });
  }

  // Yang sudah terbukti ❌ (di run ini atau tercatat di teramati.json) dibuang
  const usable = found.filter((f) => !isTried(f.picks));
  if (found.length && !usable.length) log(`[kunci] jawaban kunci sudah pernah salah di slide ini → pakai AI`);
  if (!usable.length) return null;
  // Bentrok: utamakan materi = judul pelajaran ini, lalu yang soalnya juga tampil (strong); masih beda → AI
  let pool = usable;
  const sameCourse = lesson ? pool.filter((f) => sameLesson(f.course, lesson)) : [];
  if (sameCourse.length) pool = sameCourse;
  if (pool.some((f) => f.strong)) pool = pool.filter((f) => f.strong);
  const answers = new Set(pool.map((f) => f.picks.join(",")));
  if (answers.size !== 1) {
    log(`[kunci] ${pool.length} entri cocok dengan jawaban beda${lesson ? ` (pelajaran "${lesson}")` : ""} → pakai AI`);
    return null;
  }
  log(`[kunci] cocok ${pool[0].src}${sameCourse.length ? " [materi = pelajaran]" : ""}`);
  return pool[0].picks;
}

// ── Dropdown teramati ─────────────────────────────────────────────────────────────────────────────────────
// 235 Pikirkan 1 (05.55): 3 slide situasi, opsi SAMA (Efektif/Efisien/Ekonomis), pemetaan kursus nggak intuitif
// ("baik dan cepat" = Efektif) → AI salah di percobaan 1. Diingat per (pelajaran + id soal, mis. "Question-3.png").
// Disimpan di teramati.json juga: { lesson, options: ["#dropdown", id, ...opsi], correct?, wrong }.
const ddOptions = (id: string, options: string[]) => ["#dropdown", id, ...options];

/** Catat hasil dropdown satu baris (atau beberapa baris, jawaban urut). */
export function recordDropdown(lesson: string, id: string, options: string[], answer: string[], ok: boolean) {
  if (!id) return;
  recordResult(lesson, ddOptions(id, options), answer, ok);
}

/**
 * Jawaban dropdown dari hasil teramati: ✅ tercatat → itu; atau eliminasi (1 baris, semua opsi kecuali satu
 * sudah ❌) → sisanya. `tried` = yang salah di run ini. Null kalau belum tahu.
 */
export function dropdownAnswer(lesson: string, id: string, options: string[], tried: string[][] = [], list: Seen[] = loadSeen()): string[] | null {
  if (!id || !lesson) return null;
  const sig = seenSig(lesson, ddOptions(id, options));
  const s = list.find((x) => seenSig(x.lesson, x.options) === sig);
  if (s?.correct) { log(`[kunci] dropdown cocok hasil teramati (${id})`); return s.correct; }
  const wrong = [...(s?.wrong ?? []), ...tried].filter((w) => w.length === 1).map((w) => normKey(w[0]));
  const left = options.filter((o) => !wrong.includes(normKey(o)));
  if (left.length === 1 && wrong.length) { log(`[kunci] dropdown eliminasi (${id}) → ${left[0]}`); return [left[0]]; }
  return null;
}
