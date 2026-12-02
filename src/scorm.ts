import type { ElementHandle, Frame, Page } from "playwright";
import { describeImage, pickAnswers, pickDropdowns } from "./ai.js";
import { Narration } from "./narration.js";
import { dropdownAnswer, hasKey, keyAnswer, recordDropdown, recordResult, seenWrong } from "./answer-key.js";

/** Judul pelajaran di breadcrumb (`.breadcrum-text-sec p`: [modul, pelajaran], recon 05.3x) atau "". */
async function lessonTitle(frame: Frame) {
  const ps = await frame.page().locator(".breadcrum-text-sec p").allInnerTexts().catch(() => [] as string[]);
  return (ps.at(-1) ?? "").trim();
}
import { log, sleep } from "./log.js";

// Teks bawaan Storyline yang bukan soal/opsi
const NOISE = /^(Oval|Rectangle|Group|Untitled|©)|^(Pikirkan|Kirim|Sisa Percobaan|Close)$|^\d+$|^Think \d+$|\.(png|jpe?g|gif|svg|webp|mp4|mp3|wav|webm)$|^\d+…+\d+$/i;
// Teks feedback setelah Kirim. Benar: "Benar!" / "Kerja bagus!". Salah: "Belum tepat!" (terverifikasi 12.07)
// "Bagus! …" terverifikasi 14.44 (Pikirkan 2 course-lesson/144)
// "Benar" / "Salah" persis (tanpa tanda baca) = OPSI soal benar-salah (61 Pikirkan 2), bukan feedback → (?!…$)
const CORRECT = /^(?!benar$)(benar|kerja bagus|bagus|mantap|luar biasa|hebat)/i;
const WRONG = /^(?!salah$)(belum tepat|salah|kurang tepat)/i;
const FEEDBACK = /^(?!(?:benar|salah)$)(benar|kerja bagus|bagus|mantap|luar biasa|hebat|belum tepat|salah|kurang tepat|coba lagi|selesai|lanjutkan|perlu ditingkatkan)|klik selanjutnya/i;
// Layar hasil skenario bercabang (Pasca kelas "Praktikkan"): "Perlu ditingkatkan! … Kalah-Kalah" + Coba Lagi/Selesai
// (terverifikasi 12.58). Teks hasil bagus belum kelihatan → apa pun hasilnya, klik "Selesai".
const OUTCOME = /^perlu ditingkatkan|kalah-kalah|menang-menang/i;
// Tombol penutup layer feedback
const CLOSE_BTN = /^(selesai|coba lagi|lanjutkan)$/i;
// Tombol mulai di slide judul (Pasca kelas "Praktikkan": "Mulai", terverifikasi 12.51)
const START_BTN = /^mulai$/i;
// Slide judul "EXPLORE" (Pasca kelas "Pelajari lebih lanjut"): gambar play2.png + "Klik tombol play untuk memulai."
// (terverifikasi 13.14). Nama file gambar biasanya disaring sebagai noise, jadi ditangani khusus.
const PLAY_HINT = /klik tombol play untuk memulai/i;
const PLAY_IMG = /^play\d*\.png$/i;
// Slide hasil kuis Storyline: "Results / Your Score: / 100% (30 points) / Passing Score: …" (terverifikasi 13.13)
// Versi ID: "Hasil / Nilai Anda: / 0% (0 points)" (terverifikasi 14.45, course-lesson/144)
const RESULTS = /^(your score|skor anda|nilai anda):?$/i;
// Halaman daftar tautan Eksplorasi ("Tautan Situs Web" / "Tautan Video") + tombol "Keluar" (terverifikasi 13.17).
// Tautan nggak perlu dibuka: klik Keluar → item tercentang (dikonfirmasi pengguna)
const EXPLORE_LINKS = /^tautan (situs web|video)$/i;
// Slide interaktif "Klik ikon <x> untuk …" (Praktikkan course-lesson/128: "Klik ikon surel untuk membaca surel.",
// timeline muter terus sampai ikonnya diklik). Nama elemen ikon BELUM di-recon → pola kandidat + log mentah.
const HINT_ICON = /^klik ikon (\S+)/i;
// "Klik pada setiap anggota tim untuk melihat setiap perspektif mereka." (Praktikkan 148, 11.51) → klik tiap nama
// (Monica / Kris / Rita). Dulu dilewati pakai Next → skor 20/30 walau semua soal benar.
// Tombol X popup bergambar: "close button illustration 1.png" (Praktikkan 148), "wrong.png" (popup surel 128)
const CLOSE_ICON = /^close button|^close.*\.png$|^wrong\.png$/i;
const HINT_EACH = /^klik (pada )?(setiap|tiap|masing-masing)\s/i;
// Soal urutan lewat menu tarik-turun (Praktikkan course-lesson/128, 13.51): baris "1. Monica, …" + "down arrow icon 1"
const DROPDOWN_HINT = /tarik-turun|drop-?down/i;
// Slide menu skenario (Praktikkan course-lesson/132, 14.16): "Situasi 1: …", "Situasi 2: …", "Situasi 3: …".
// Tiap situasi harus diklik & dikerjakan; dulu bot klik Next → langsung ke Results 0%.
const MENU_ITEM = /^(situasi|skenario|kasus)\s+\d+\b/i;
const ICON_TARGET: Record<string, RegExp> = {
  surel: /surel|e-?mail|mail|envelope|amplop|inbox/i, // terverifikasi 13.39: "click_Mail.png"
  informasi: /^i$|info/i,
};
const NUM_WORDS: Record<string, number> = {
  satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6, tujuh: 7, delapan: 8, sembilan: 9,
};

type Item = { text: string; el: ElementHandle };

/** Dialog koneksi Moodle (player SCORM gagal simpan) kelihatan? Kalau iya, klik OK-nya. */
async function netDialog(page: Page) {
  for (const f of page.frames()) {
    const msg = f.getByText(/koneksi Internet Anda tidak dapat diandalkan|connection to the server.*(unreliable|interrupted)|tidak dapat diandalkan atau telah terputus/i).first();
    if (!(await msg.isVisible().catch(() => false))) continue;
    await f.getByRole("button", { name: /^(OK|Oke)$/i }).first().click({ timeout: 3000 }).catch(() => {});
    return true;
  }
  return false;
}

/** Konten SCORM sudah keluar sendiri ("Konten sudah habis. Anda boleh menutup jendela ini.") */
async function contentExited(page: Page) {
  for (const f of page.frames()) {
    // Versi ID & EN (goodbye.html: "The content has ended. You may close this window.", terverifikasi 13.06)
    if (await f.getByText(/Konten sudah habis|Konten ini sudah selesai\.\s*Anda dapat menutup laman ini|The content has ended/i).count().catch(() => 0)) return true;
  }
  return false;
}

/**
 * Frame konten Storyline. Biasanya `index_lms.html` (lewat player.php), tapi ada pelajaran yang
 * lewat `view.php` dengan URL lain → fallback: frame yang berisi `div[data-acc-text]`.
 */
export async function getScormFrame(page: Page): Promise<Frame | undefined> {
  const byUrl = page.frames().find((f) => f.url().includes("index_lms.html"));
  if (byUrl) return byUrl;
  for (const f of page.frames()) {
    if (f === page.mainFrame()) continue;
    if (await f.locator("div[data-acc-text]").count().catch(() => 0)) return f;
  }
  return undefined;
}

export async function visibleItems(frame: Frame): Promise<Item[]> {
  const out: Item[] = [];
  for (const el of await frame.$$("div[data-acc-text]")) {
    const info = await el.evaluate((e) => ({
      // \r / baris baru di data-acc-text bikin log & prompt berantakan → satu spasi
      text: (e.getAttribute("data-acc-text") ?? "").replace(/\s+/g, " ").trim(),
      vis: (e as any).checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ?? true,
    }));
    if (info.vis && info.text) out.push({ text: info.text, el });
  }
  return out;
}

// Judul bisa "Pikirkan" atau "PIKIRKAN" (course-lesson/128) → case-insensitive
const isPikirkan = (t: string[]) => t.some((x) => /^pikirkan$/i.test(x)) && t.some((x) => /^kirim$/i.test(x));

/**
 * Slide pertanyaan tanpa judul "PIKIRKAN" (Pasca kelas "Praktikkan", skenario bercabang, terverifikasi 13.05):
 * ada teks berakhiran "?" atau instruksi "Pilih …", plus minimal 2 teks lain (opsi).
 */
function isQuestion(items: Item[]) {
  const c = candidatesOf(items).map((i) => i.text);
  const q = c.filter((t) => /\?$/.test(t) || /^pilih\s/i.test(t));
  // Instruksi ("Silakan klik ikon audio…") bukan opsi: slide transisi "scene 2" + 2 instruksi dulu dianggap soal &
  // AI disuruh milih instruksinya (243 Praktikkan, 06.25)
  const opts = c.filter((t) => !q.includes(t) && !INSTRUCTION.test(t) && !/^scene\s*\d+$/i.test(t));
  if (q.length > 0 && opts.length >= 2) return true;
  // Opsi berupa kalimat tanya ("…Mau pesan apa?", 239 Praktikkan 06.18) ikut kehitung "pertanyaan" → dulu slide ini
  // nggak dianggap soal & dilewati "Slide selesai → Next". Ada tombol Kirim + instruksi "Pilih …" + ≥3 teks → soal.
  const kirim = items.some((i) => /^kirim$/i.test(i.text));
  return kirim && c.some((t) => /^pilih\s/i.test(t)) && c.length >= 4;
}

/** Teks yang relevan buat AI: buang noise & feedback. */
const candidatesOf = (items: Item[]) =>
  // >= 3 huruf: nama orang pendek ("Jay", "Sia") itu opsi jawaban (course-lesson/128 Praktikkan, 13.33)
  items.filter((i) => i.text.length >= 3 && !NOISE.test(i.text) && !FEEDBACK.test(i.text));

/** Kunci unik per soal = gabungan teks kandidat (bukan cuma teks berakhiran "?"). */
// Cuma 3 teks pertama: teks feedback/centang yang muncul setelah Kirim (biasanya di akhir DOM) nggak ngubah kunci.
// (13.54: 12 → 16 teks setelah Kirim → dikira soal baru → opsi diklik ulang = pilihan kebatal)
export function dropdownKey(texts: string[]) {
  if (!texts.some(t => DROPDOWN_HINT.test(t) || /^down arrow icon/i.test(t))) return;
  const prompts = texts.filter(t => /\?\s*$/.test(t) || /^\d+\.\s/.test(t));
  if (prompts.length) return JSON.stringify(['dropdown', ...prompts]);
}
export function questionKey(texts: string[]) {
  let base = dropdownKey(texts) ?? texts.slice(0, 3).join("|");
  // Skenario panjang pertama (urutan DOM) ikut jadi kunci: beberapa slide berturut-turut bisa punya opsi & instruksi
  // SAMA, cuma skenarionya beda (235 Pikirkan 2, 06.05: salon / Kris & Omar / Anya, opsi "Pelanggan Saat Ini/Lama/
  // Potensial") → dulu skenario 2–3 dikira "sudah dijawab" & dilewati. Feedback muncul belakangan di DOM, jadi teks
  // panjang PERTAMA tetap skenarionya (kunci nggak berubah setelah Kirim).
  // Teks panjang pertama yang BELUM ada di kunci dasar: pengantar sama ("Berikut adalah beberapa skenario kantor…", 243
  // Pikirkan 2) bisa sudah masuk base → dulu skenario 3 dianggap sama dengan skenario 2 & nggak dijawab
  const scenario = texts.find(t => t.length >= 60 && !INSTRUCTION.test(t) && !base.includes(t));
  if (scenario && !base.includes(scenario)) base = `${base}|${scenario}`;
  // Soal "Lakukan / Jangan Lakukan" (198 Pikirkan 1): opsi & instruksi sama di tiap slide, cuma pernyataannya
  // yang beda → pernyataan ikut jadi kunci (dulu slide 2–4 dikira soal yang sama → langsung Next)
  const quoted = quotedOptions(texts.filter(t => INSTRUCTION.test(t)));
  if (isTrueFalse(texts)) { quoted.add("benar"); quoted.add("salah"); }
  if (quoted.size < 2) return base;
  const statement = texts.find(t => !INSTRUCTION.test(t) && !TRUE_FALSE_HINT.test(t) && !quoted.has(norm(t)) && !/^pikirkan$|^kirim$/i.test(t));
  return statement ? `${base}|${statement}` : base;
}
// Gambar soal bernomor ("Question-1.png", "Question-2.png" — 235) ikut jadi kunci: teks slide situasi identik,
// bedanya cuma gambar → tanpa ini situasi ke-2 dst. dikira "sudah dijawab" lalu dilewati
const keyOf = (items: Item[]) => {
  const base = questionKey(candidatesOf(items).map(i => i.text));
  const pics = items.map(i => i.text).filter(t => /^(question|soal|situasi|scenario)[-_ ]?\d+\.(png|jpe?g)$/i.test(t));
  return pics.length ? `${base}|${pics.join(",")}` : base;
};

function countToPick(texts: string[]) {
  for (const t of texts) {
    // "Pilih tiga jawaban…" (Pikirkan) / "Pilih dua opsi…" (Praktikkan)
    const m = t.toLowerCase().match(/\bpilih(?:lah)?\s+(\w+)\s+(jawaban|opsi|pilihan|pernyataan|tindakan|langkah)\b/);
    if (m) return NUM_WORDS[m[1]] ?? (parseInt(m[1]) || 1);
  }
  return 1;
}

async function canNext(frame: Frame) {
  const next = frame.locator("#next");
  return (await next.isVisible().catch(() => false)) &&
    (await next.isEnabled().catch(() => false)) &&
    (await next.getAttribute("aria-disabled").catch(() => null)) !== "true";
}

/**
 * Lewati video/audio slide (pengguna, 02-12: jawaban sudah ada di story-dump → nggak perlu nonton).
 * Default nyala kalau kunci jawaban ada; SKIP_VIDEO=1 paksa nyala, SKIP_VIDEO=0 matikan.
 * Tanpa kunci, narasi video = konteks AI (narration.ts) → sebaiknya jangan dilewati.
 */
const skipMedia = () => process.env.SKIP_VIDEO === "1" || (process.env.SKIP_VIDEO !== "0" && hasKey());

/** Geser progress bar ke ujung (seperti pengguna menarik slider). Player yang mengunci seek → nggak bergerak. */
async function seekToEnd(frame: Frame) {
  const bar = frame.locator(`#seek, ${PROGRESS_SEL}`).first();
  const b = await bar.boundingBox().catch(() => null);
  if (!b || b.width < 20) return;
  log("Lewati video → geser progress ke ujung");
  await bar.click({ position: { x: b.width - 3, y: b.height / 2 }, force: true }).catch(() => {});
  await sleep(800);
}

async function clickNext(frame: Frame, why: string) {
  log(`${why} → Next`);
  await frame.locator("#next").click();
  await sleep(1500);
}

/**
 * Soal menu tarik-turun (Storyline, TANPA `<select>`, recon 13.53): tiap baris punya panah "down arrow icon 1".
 * Cara: klik panah baris 1 → teks baru yang muncul = opsi daftar → AI tentuin jawaban per baris →
 * per baris: klik panah, klik opsi terdekat di bawah panah itu → Kirim.
 * Kalau opsi nggak kebaca: tandai `blocked` (jangan Next otomatis), biar diisi manual.
 */
async function answerDropdown(
  frame: Frame,
  items: Item[],
  done: Set<string>,
  blocked: Set<string>,
  context: string[],
  tried: Map<string, string[][]>,
  narration?: Narration,
) {
  const key = keyOf(items);
  done.add(key); // dibuka lagi kalau salah & masih ada "Coba Lagi" (lihat bawah)
  const prev = tried.get(key) ?? [];
  // "Klik setiap gambar untuk membaca detail situasinya" (235): detail situasi baru muncul setelah gambar diklik
  // (berupa video + subtitle). Setelah selesai, baca ulang slide (elemen lama bisa basi).
  if (await readSituations(frame, items, context, narration)) items = await visibleItems(frame);
  // Placeholder kotak dropdown ("Klik di sini untuk membuat pilihan.") bukan soal / label / opsi (210 Pikirkan 2)
  // "membuat pilihan" (210) / "menentukan pilihan" (235) / variasi lain
  const PLACEHOLDER = /^klik di sini untuk (membuat|menentukan|memilih)\b|^pilih\.*$|^select\.*$/i;
  const cands = candidatesOf(items).map((c) => c.text).filter((t) => !PLACEHOLDER.test(t));
  const question = cands.find((t) => /\?$/.test(t))
    ?? cands.find((t) => /^(cocokkan|urutkan|pasangkan|tentukan|pilih)\b/i.test(t) && !/klik kirim$/i.test(t))
    ?? cands.reduce((a, t) => (t.length > a.length ? t : a), "");
  let rowsText = cands.filter((t) => /^\d+\.\s/.test(t)).sort((a, b) => parseInt(a) - parseInt(b));
  // Satu kotak per slide (mis. "Matriks" + 1 dropdown): label = teks pendek yang bukan instruksi/soal
  if (!rowsText.length) {
    const labels = cands.filter((t) => t.length <= 40 && t !== question && !INSTRUCTION.test(t) && !/^(cocokkan|urutkan)\b/i.test(t));
    if (labels.length) rowsText = [labels.join(" / ")];
  }

  const withY = async (list: Item[]) =>
    (await Promise.all(list.map(async (it) => ({ it, box: await it.el.boundingBox().catch(() => null) }))))
      .filter((x) => x.box)
      .map((x) => ({ it: x.it, y: x.box!.y, x: x.box!.x, w: x.box!.width }));
  const arrows = (await withY(items.filter((i) => /^down arrow icon/i.test(i.text)))).sort((a, b) => a.y - b.y);
  log(`[dropdown] soal: ${question.slice(0, 90)} | baris: ${rowsText.length} | panah: ${arrows.length}`);

  const fail = (why: string) => {
    blocked.add(key);
    log(`⚠ Dropdown: ${why} → isi manual di browser, bot nunggu (nggak klik Next)`);
  };
  if (!arrows.length) return fail("panah nggak ketemu");

  // Opsi daftar = elemen tepat di bawah panah & sejajar kotak dropdown (panah di ujung kanan kotak).
  // Pakai posisi, bukan teks: opsinya "1".."4" (terverifikasi 13.59) yang kena filter noise angka.
  // Sejajar kotak: kiri dekat panah (kotak sempit, 128: opsi "1".."4") ATAU tepi kanan sejajar tepi kanan panah
  // (kotak lebar, 210 04.03: opsi mulai ±560 px di kiri panah → dulu kelewat, yang kebaca malah "Sisa Percobaan")
  const listUnder = async (arrow: { y: number; x: number; w: number }) => {
    const all = await withY(await visibleItems(frame));
    // Tepi kiri kotak = teks placeholder di baris panah (recon 04.05: kotak x=298, panah x=736, opsi x=298–301)
    const ph = all.find((o) => PLACEHOLDER.test(o.it.text) && Math.abs(o.y - arrow.y) < 30 && o.x < arrow.x);
    const left = ph ? ph.x - 20 : arrow.x - 320;
    const near = all
      .filter((o) => (o.x >= left && o.x <= arrow.x + 30) || Math.abs(o.x + o.w - (arrow.x + arrow.w)) <= 90)
      // NOISE juga: "© 2025, Wadhwani Foundation…" sempat kebaca jadi opsi (235, 05.47)
      .filter((o) => !/^down arrow icon/i.test(o.it.text) && !/\.(png|jpe?g|svg)$|^(Rectangle|Group|Oval)|^kirim$|^sisa percobaan$/i.test(o.it.text) && !PLACEHOLDER.test(o.it.text) && !NOISE.test(o.it.text));
    const below = near.filter((o) => o.y > arrow.y + 5 && o.y < arrow.y + 260);
    // Baris paling bawah: daftar bisa kebuka ke ATAS kalau ruang di bawah nggak cukup
    const list = below.length ? below : near.filter((o) => o.y < arrow.y - 5 && o.y > arrow.y - 260);
    return list.sort((a, b) => a.y - b.y);
  };

  // Buka dropdown baris 1 → baca opsinya
  await arrows[0].it.el.click({ force: true });
  // Daftar bisa kebuka lambat (210, 03.46: 1 dtk masih kosong, opsi muncul ±2 dtk) → tunggu sampai ≥2 opsi, maks 5 dtk
  let options: string[] = [];
  for (let t = 0; t < 10 && options.length < 2; t++) {
    await sleep(500);
    options = [...new Set((await listUnder(arrows[0])).map((o) => o.it.text))];
  }
  log(`[dropdown] opsi setelah klik panah 1: ${JSON.stringify(options).slice(0, 300)}`);
  await arrows[0].it.el.click({ force: true }).catch(() => {}); // tutup lagi
  await sleep(600);
  if (options.length < 2) return fail("opsi daftar nggak kebaca (bukan teks data-acc-text?)");

  const rows = arrows.map((_, k) => ({ label: rowsText[k] ?? `Baris ${k + 1}`, options }));
  // Hasil teramati (pelajaran + id soal: nama gambar "Question-N.png", atau teks soal) → dipakai sebelum AI
  const lesson = await lessonTitle(frame);
  const pics = items.map((i) => i.text).filter((t) => /^(question|soal|situasi|scenario)[-_ ]?\d+\.(png|jpe?g)$/i.test(t));
  const ddId = pics.length ? pics.join(",") : `${question}|${rows.map((r) => r.label).join("|")}`.slice(0, 300);
  let ans: string[];
  const known = dropdownAnswer(lesson, ddId, options, rows.length === 1 ? prev : []);
  if (known && known.length === rows.length) {
    ans = known;
  } else {
    try {
      ans = await pickDropdowns(question, rows, context, prev);
    } catch (e) {
      return fail(String(e).slice(0, 120));
    }
  }

  for (let k = 0; k < arrows.length; k++) {
    const cur = (await withY((await visibleItems(frame)).filter((i) => /^down arrow icon/i.test(i.text)))).sort(
      (a, b) => a.y - b.y,
    )[k];
    if (!cur) return fail(`panah baris ${k + 1} hilang`);
    await cur.it.el.click({ force: true });
    // Opsi yang cocok di daftar bawah panah ini (tunggu daftar kebuka, maks 5 dtk)
    let opts: Awaited<ReturnType<typeof listUnder>> = [];
    for (let t = 0; t < 10 && !opts.length; t++) {
      await sleep(500);
      opts = (await listUnder(cur)).filter((o) => o.it.text === ans[k]);
    }
    if (!opts.length) return fail(`opsi "${ans[k]}" nggak muncul di baris ${k + 1}`);
    log(`[dropdown] ${rows[k].label.slice(0, 50)} → ${ans[k]}`);
    await opts[0].it.el.click({ force: true });
    await sleep(600);
  }

  const submit = items.find((i) => /^kirim$/i.test(i.text));
  if (!submit) return fail('tombol Kirim tidak ditemukan');
  await submit.el.click({ force: true });
  for (let t = 0; t < 6; t++) {
    await sleep(1000);
    const after = await visibleItems(frame);
    if (after.some((a) => CORRECT.test(a.text))) {
      recordDropdown(lesson, ddId, options, ans, true);
      return log("✅ Benar");
    }
    const w = after.find((a) => WRONG.test(a.text));
    if (w) {
      log(`❌ Salah (${w.text.slice(0, 80)})`);
      tried.set(key, [...prev, ans]);
      recordDropdown(lesson, ddId, options, ans, false);
      // Feedback salah sering ngasih petunjuk, tapi teks lengkapnya cuma di gambar (data-acc-text kepotong,
      // 14.06: "…yang harusd") → baca layar sebelum overlay ditutup
      await readScreenIntoContext(frame, context, `feedback salah percobaan ${prev.length + 1}`);
      // Coba lagi kalau ada tombol "Coba Lagi" (dismissFeedback yang klik); maks 3 percobaan per soal
      if (after.some((a) => /^coba lagi$/i.test(a.text)) && prev.length + 1 < 3) done.delete(key);
      return;
    }
  }
  fail('umpan balik setelah Kirim belum terkonfirmasi');
}

/** Kelompok terbesar (≥3, ≥n) teks dengan x kiri & lebar hampir sama = tumpukan tombol opsi. Nggak ada → []. */
export async function alignedGroup(pool: Item[], n: number): Promise<Item[]> {
  const boxes = await Promise.all(pool.map(async (it) => ({ it, b: await it.el.boundingBox().catch(() => null) })));
  let best: Item[] = [];
  for (const a of boxes) {
    if (!a.b) continue;
    // Cuma tepi kiri: lebar elemen teks ikut panjang tulisan (recon 04.05: 479/392/512 px) → syarat lebar dulu bikin gagal
    const g = boxes.filter((o) => o.b && Math.abs(o.b.x - a.b!.x) <= 6).map((o) => o.it);
    if (g.length > best.length) best = g;
  }
  // Semua teks sejajar (mis. layout satu kolom) → nggak ada yang bisa dibuang, pakai cara lama
  return best.length >= Math.max(3, n) && best.length < pool.length ? best : [];
}

// ── Gambar situasi (235 Pikirkan 1, recon 05.4x) ──────────────────────────────────
// "Berikut ada beberapa situasi. Klik setiap gambar untuk membaca detail situasinya." + gambar "Question-1.png"
// (171×167, tombol di shadow DOM) + 1 dropdown (Efektif/Efisien/Ekonomis). Tanpa klik gambar AI nggak tahu situasinya.
// Klik gambar → VIDEO situasi diputar (dengan CC) menutupi dropdown → selesai → popup "Klik untuk menutup" (X =
// wrong.png) → balik ke slide soal (05.51). Dulu bot langsung cari dropdown pas video baru mulai → "panah nggak ketemu".
// Sekarang: tunggu sampai panah dropdown kelihatan lagi (maks 2 mnt), sambil baca CC & tutup popup. Return true kalau
// ada gambar yang diklik (slide perlu dibaca ulang).
const SITUATION_HINT = /klik (setiap |tiap |pada )?gambar/i;
async function readSituations(frame: Frame, items: Item[], context: string[], narration?: Narration) {
  if (!items.some((i) => SITUATION_HINT.test(i.text))) return false;
  let clicked = false;
  for (const img of items.filter((i) => IMAGE_FILE.test(i.text))) {
    const b = await img.el.boundingBox().catch(() => null);
    if (!b || b.width < 80 || b.height < 80) continue; // ikon audio dll.
    const before = new Set((await visibleItems(frame)).map((i) => i.text));
    log(`[situasi] klik gambar ${img.text} → tunggu detail situasi selesai`);
    await img.el.click({ force: true }).catch(() => {});
    clicked = true;
    await sleep(1500);
    const seenText = new Set<string>();
    const start = Date.now(), end = start + 120_000;
    let covered = false;
    while (Date.now() < end) {
      const now = await visibleItems(frame);
      // Teks situasi yang muncul di DOM (kalau bukan video)
      for (const i of now) {
        if (!before.has(i.text) && !NOISE.test(i.text) && i.text.length > 15 && !/^klik untuk menutup/i.test(i.text)) seenText.add(i.text);
      }
      if (narration) await narration.tick(frame, `situasi|${img.text}`);
      // Popup penutup setelah video
      if (now.some((i) => /^klik untuk menutup/i.test(i.text))) {
        const x = now.find((i) => CLOSE_ICON.test(i.text) || /^(tutup|close|x)$/i.test(i.text));
        if (x) { await x.el.click({ force: true }).catch(() => {}); await sleep(1200); continue; }
      }
      // Balik ke slide soal: panah dropdown kelihatan lagi
      // (baru dihitung kalau panah sempat hilang = video sempat menutupi, atau klik nggak memunculkan apa-apa 6 dtk)
      const arrow = now.some((i) => /^down arrow icon/i.test(i.text));
      if (!arrow) covered = true;
      else if (covered || Date.now() - start > 6000) break;
      await sleep(800);
    }
    if (seenText.size) {
      const t = `[situasi ${img.text}] ${[...seenText].join(" ")}`.slice(0, 1500);
      if (!context.includes(t)) context.push(t);
      log(`[situasi] ${t.slice(0, 200)}`);
    }
    if (narration) await narration.flush(context, frame); // CC video situasi → "[narasi video] …"
    if (!seenText.size && !context.some((c) => c.startsWith("[narasi video]"))) {
      await readScreenIntoContext(frame, context, `detail situasi ${img.text}`); // nggak ada teks/CC → screenshot
    }
  }
  if (context.length > 8) context.splice(0, context.length - 8);
  return clicked;
}

// ── Opsi gambar ────────────────────────────────────────────────────────────────
const IMAGE_FILE = /\.(png|jpe?g|gif|svg|webp)$/i;
const OPTION_PROMPT =
  "Ini gambar salah satu opsi jawaban kuis (bisa berupa tabel/rencana/jadwal). Tulis ulang SEMUA isinya apa adanya " +
  "(judul, kolom, baris), ringkas dalam satu paragraf. Tanpa komentar.";
const imageText = new Map<string, string>(); // per soal+gambar → teks stabil antar percobaan (buat `avoid`)

/** Gambar besar di slide soal (bukan ikon audio kecil "Untitled-2.png") → dibaca AI jadi teks opsi. */
async function imageOptions(items: Item[], key: string): Promise<Item[]> {
  const out: { item: Item; y: number; x: number }[] = [];
  for (const it of items) {
    if (!IMAGE_FILE.test(it.text)) continue;
    const b = await it.el.boundingBox().catch(() => null);
    if (!b || b.width < 120 || b.height < 80) continue;
    out.push({ item: it, x: b.x, y: b.y });
  }
  if (out.length < 2) return [];
  out.sort((a, b) => a.y - b.y || a.x - b.x); // urutan baca = urutan radio
  const res: Item[] = [];
  for (const [i, o] of out.entries()) {
    const k = `${key}|${o.item.text}|${i}`;
    if (!imageText.has(k)) {
      const png = await o.item.el.screenshot().catch(() => null);
      const desc = png ? (await describeImage(png, OPTION_PROMPT)).replace(/\s+/g, " ").trim().slice(0, 900) : "";
      imageText.set(k, `Opsi gambar ${i + 1}: ${desc || o.item.text}`);
      log(`[gambar] opsi ${i + 1} (${o.item.text}): ${desc.slice(0, 160)}`);
    }
    res.push({ text: imageText.get(k)!, el: o.item.el });
  }
  return res;
}

/** Setelah klik gambar: pastikan radio (shadow DOM aksesibilitas Storyline) ikut terpilih; kalau belum, klik radionya. */
async function ensureRadio(frame: Frame, idx: number[]) {
  const RADIOS = ".acc-shadow-dom input[type=radio], .acc-shadow-dom input[type=checkbox]";
  const checked = () => frame.evaluate(`document.querySelectorAll(${JSON.stringify(RADIOS.split(", ").map(s => s + ":checked").join(", "))}).length`).catch(() => -1) as Promise<number>;
  const before = await checked();
  if (before !== 0) return; // terpilih (atau nggak bisa dicek)
  const radios = frame.locator(RADIOS);
  const total = await radios.count().catch(() => 0);
  for (const i of idx) if (i >= 0 && i < total) await radios.nth(i).evaluate((el: any) => el.click()).catch(() => {});
  await sleep(400);
  log(`[gambar] klik gambar belum memilih radio → klik radio ${idx.map(i => i + 1).join(",")} dari ${total}: ${(await checked()) > 0 ? "terpilih" : "masih kosong"}`);
}

// Instruksi/petunjuk, bukan opsi ("Reviu setiap pernyataan…", "Silahkan klik ikon audio…" → 198 Pikirkan 1)
const INSTRUCTION = /^(?:bacalah|baca|pilih(?:lah)?|klik|identifikasi|tinjau(?:lah)?|reviu|review|silah?kan|tentukan)\b/i;
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
// Soal benar-salah (61 Pikirkan 2): pernyataan + "Pernyataan tersebut Benar atau Salah?" + opsi "Benar" / "Salah"
const TRUE_FALSE_HINT = /\bbenar atau salah\b/i;
export const isTrueFalse = (texts: string[]) => ["benar", "salah"].every(o => texts.some(t => norm(t) === o));
/** Teks dalam tanda kutip di instruksi: ‘Lakukan’, "Jangan Lakukan", “…”. */
export function quotedOptions(texts: string[]) {
  const out = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(/[‘'“"]([^‘’'“”"]{2,60})[’'”"]/g)) out.add(norm(m[1]));
  return out;
}

/** Dialog bawaan Storyline "Jawaban Tidak Valid – Anda harus menyelesaikan pertanyaan sebelum dikirim." → klik OK. */
async function dismissInvalid(frame: Frame) {
  const msg = frame.getByText(/Jawaban Tidak Valid|harus menyelesaikan pertanyaan|Invalid Answer|must complete the question/i).first();
  if (!(await msg.isVisible().catch(() => false))) return false;
  const ok = frame.getByRole("button", { name: /^(OK|Oke)$/i }).or(frame.getByText(/^(OK|Oke)$/i)).first();
  await ok.click({ force: true, timeout: 3000 }).catch(() => {});
  await sleep(800);
  return true;
}

/** Layer feedback (Benar/Belum tepat) lagi tampil? Tutup dulu sebelum baca soal. Return true kalau ada yang ditutup. */
async function dismissFeedback(frame: Frame, items: Item[]) {
  if (!items.some((i) => CORRECT.test(i.text) || WRONG.test(i.text))) return false;
  const btn = items.find((i) => CLOSE_BTN.test(i.text));
  if (!btn) return false;
  log(`Tutup feedback → "${btn.text}"`);
  await btn.el.click({ force: true });
  await sleep(1500);
  return true;
}

// Soal terakhir yang dijawab per array konteks (buat buang konteks feedback soal sebelumnya)
const lastAnswered = new WeakMap<string[], string>();

export async function answerPikirkan(
  frame: Frame,
  items: Item[],
  wrong: Map<string, string[][]>,
  done: Set<string>,
  context: string[],
  pick = pickAnswers,
) {
  // Opsi Benar/Salah muncul belakangan (animasi) → tunggu maks 5 dtk sebelum menjawab
  for (let i = 0; i < 5 && items.some(t => TRUE_FALSE_HINT.test(t.text)) && !isTrueFalse(items.map(t => t.text)); i++) {
    await sleep(1000);
    items = await visibleItems(frame);
  }
  const key = keyOf(items);
  const cands = candidatesOf(items);
  const texts = items.map((i) => i.text);
  const attempts = Number(texts.find((t) => /^\d+$/.test(t)) ?? "1");
  const n = countToPick(texts);
  const label = cands
    .filter((c) => !/^(bacalah|klik|pilih|identifikasi|silah?kan)/i.test(c.text))
    .map((c) => c.text)
    .join(" / ")
    .slice(0, 200);

  if (attempts <= 0) {
    log(`Percobaan habis: "${label}" → lanjut`);
    done.add(key);
    return;
  }

  // Tangkapan layar feedback salah (memuat teks skenario soal itu) cuma relevan untuk soal yang sama. 243 Pikirkan 2
  // (06.22): feedback skenario 1 nyangkut di konteks → AI menalar skenario 1 saat menjawab skenario 2 → ❌.
  if (lastAnswered.get(context) !== key) {
    for (let i = context.length - 1; i >= 0; i--) if (/^\[feedback salah/.test(context[i])) context.splice(i, 1);
    lastAnswered.set(context, key);
  }
  const tried = wrong.get(key) ?? [];
  log(`Soal: ${label} | ${cands.length} teks, pilih ${n}, sisa ${attempts}`);
  const instructions = cands.filter(c => INSTRUCTION.test(c.text));
  const pool = cands.filter(c => !instructions.includes(c));
  // Instruksi menyebut opsinya dalam tanda kutip ("mana yang ‘Lakukan’ … atau ‘Jangan Lakukan’", 198 Pikirkan 1)
  // → cuma teks itu yang boleh diklik; pernyataan lain jadi konteks (dulu AI milih pernyataannya → Kirim kosong)
  const quoted = quotedOptions(instructions.map(c => c.text));
  if (isTrueFalse(pool.map(c => c.text))) { quoted.add("benar"); quoted.add("salah"); }
  const named = pool.filter(c => quoted.has(norm(c.text)));
  const useNamed = named.length >= 2 && named.length >= n;
  // Opsi berupa GAMBAR (198 Praktikkan, 02.38: tabel "Rencana A/B" = Picture1.jpg / Picture2.jpg + radio di
  // shadow DOM; teksnya nggak ada di DOM → dulu AI milih teks soal → "Jawaban Tidak Valid")
  const images = !useNamed && pool.length < 2 ? await imageOptions(items, key) : [];
  const useImages = images.length >= Math.max(2, n);
  // Tombol opsi = tumpukan teks dengan tepi kiri sama (210 Pikirkan 2: 4 kotak oranye; label gambar "Kode Etik" beda
  // posisi → dulu sempat dipilih AI). ≥3 teks sejajar → cuma itu pilihannya, sisanya konteks.
  const aligned = !useNamed && !useImages ? await alignedGroup(pool, n) : [];
  const base = useImages ? images : useNamed ? named : aligned.length ? aligned
    : pool.length >= n && pool.length >= 2 ? pool : cands;
  // Teks pertanyaan ("…?") bukan jawaban (210 04.05: AI milih "Tindakan apa yang mungkin…?" → jawaban kosong)
  const noQuestion = base.filter(c => !/\?\s*$/.test(c.text));
  const choices = noQuestion.length >= Math.max(2, n) ? noQuestion : base;
  const statements = useNamed ? pool.filter(c => !named.includes(c)).map(c => `Pernyataan yang dinilai (bukan opsi): ${c.text}`)
    : useImages ? pool.map(c => `Soal: ${c.text}`)
    : aligned.length ? pool.filter(c => !aligned.includes(c)).map(c => `Teks soal/slide (bukan opsi): ${c.text}`)
    : base.filter(c => !choices.includes(c)).map(c => `Pertanyaan: ${c.text}`);
  // Judul pelajaran (breadcrumb) → pilih versi katalog dari materi yang sama & cari hasil teramati sebelumnya
  const lesson = await lessonTitle(frame);
  // Yang pernah ❌ di run sebelumnya (story-dump/teramati.json) ikut dihindari AI
  const avoid = [...tried, ...seenWrong(lesson, choices.map(c => c.text), key)];
  const ask = () => pick(choices.map(c => c.text), n, avoid, [...context, ...instructions.map(c => c.text), ...statements]);
  // Kunci jawaban (story-dump/) dulu, dicocokkan ke SEMUA teks kandidat; nggak cocok/ragu → AI
  const fromKey = keyAnswer(cands.map(c => c.text), tried, undefined, lesson, undefined, key);
  let picked: Item[];
  if (fromKey) {
    picked = fromKey.map(i => cands[i - 1]);
  } else {
    let chosen = await ask();
    const repeatsWrong = (indices: number[]) => avoid.some(group => group.length === indices.length && indices.every(i => group.includes(choices[i-1]?.text)));
    if (repeatsWrong(chosen)) {
      log('AI mengulang kombinasi yang sudah salah → evaluasi ulang sebelum klik');
      chosen = await ask();
      if (repeatsWrong(chosen)) throw new Error('AI mengulang jawaban salah; percobaan tidak digunakan');
    }
    picked = chosen.map(i => choices[i - 1]);
  }
  const pickedTexts = picked.map((c) => c.text);
  log(`${fromKey ? "Kunci" : "AI"} pilih: ${pickedTexts.map((t) => t.slice(0, 160)).join(" | ")}`);

  for (const c of picked) {
    await c.el.click({ force: true });
    await sleep(400);
  }
  if (useImages) await ensureRadio(frame, picked.map((c) => images.indexOf(c)));
  const kirim = items.find((i) => /^kirim$/i.test(i.text));
  if (!kirim) {
    // Slide pilihan skenario: klik opsi langsung lanjut ke cabang berikutnya, nggak ada feedback benar/salah
    log("Pilihan diklik (tanpa Kirim)");
    done.add(key);
    await sleep(2000);
    return;
  }
  await kirim.el.click({ force: true });

  // Tunggu feedback muncul (maks ~6 detik)
  let after: Item[] = [];
  let result: "benar" | "salah" | "?" = "?";
  for (let i = 0; i < 6 && result === "?"; i++) {
    await sleep(1000);
    after = await visibleItems(frame);
    // Salah menang kalau dua-duanya kelihatan. ("Bagus!" + tombol "Lanjutkan" = BENAR, terverifikasi 12.08
    // lewat screenshot feedback Praktikkan 148 — "Lanjutkan" bukan cuma milik overlay salah)
    const w = after.find((a) => WRONG.test(a.text));
    const c = after.find((a) => CORRECT.test(a.text));
    if (w) result = "salah";
    else if (c) result = "benar";
  }
  if (result === "benar") {
    log(`✅ Benar (${after.find((a) => CORRECT.test(a.text))?.text.slice(0, 60)})`);
    done.add(key);
    recordResult(lesson, choices.map(c => c.text), pickedTexts, true, key);
  } else if (result === "salah") {
    log(`❌ Salah (${after.find((a) => WRONG.test(a.text))?.text})`);
    wrong.set(key, [...tried, pickedTexts]);
    recordResult(lesson, choices.map(c => c.text), pickedTexts, false, key);
    if (after.some((a) => /^coba lagi$/i.test(a.text))) {
      // Masih ada percobaan → baca teks feedback lengkap (gambar) buat petunjuk
      await readScreenIntoContext(frame, context, `feedback salah`);
    }
  } else if (await dismissInvalid(frame)) {
    // Kirim tanpa pilihan yang sah → jangan anggap terjawab; pilihan ini dihindari di percobaan berikut
    log(`⚠ "Jawaban Tidak Valid" (pilihan: ${pickedTexts.join(" | ")}) → OK, jawab ulang`);
    wrong.set(key, [...tried, pickedTexts]);
    return;
  } else {
    log(`❔ Feedback nggak kebaca → anggap terjawab (jangan klik ulang opsi). Teks: ${JSON.stringify(after.map((a) => a.text).slice(0, 12)).slice(0, 300)}`);
    done.add(key);
  }

  // Layer feedback: tombol "Selesai"/"Coba lagi"/"Lanjutkan", atau minta klik SELANJUTNYA
  if (!(await dismissFeedback(frame, after)) && result === "benar" && (await canNext(frame))) {
    await clickNext(frame, "Feedback minta SELANJUTNYA");
  }
}

// Player bisa bahasa Inggris atau Indonesia (course-lesson/129: "kemajuan slide", "Mainkan (Ctrl+Alt+P)")
const PROGRESS_SEL = 'input[aria-label="slide progress"], input[aria-label="kemajuan slide"]';
const PAUSED_LABEL = /^(Play|Mainkan)/i;

/** `max` = NaN kalau nggak ada aria-valuemax / atribut max (jangan ditebak). */
async function slideProgress(frame: Frame) {
  return frame
    .$eval(PROGRESS_SEL, (el) => {
      const i = el as HTMLInputElement;
      return {
        v: Number(i.getAttribute("aria-valuenow") ?? i.value),
        max: Number(i.getAttribute("aria-valuemax") ?? i.getAttribute("max") ?? NaN),
        found: true,
      };
    })
    .catch(() => ({ v: 0, max: NaN, found: false }));
}

async function isPaused(frame: Frame) {
  const label = (await frame.locator("#play-pause").getAttribute("aria-label").catch(() => "")) ?? "";
  return PAUSED_LABEL.test(label);
}

/** Recon kontrol player dari frame yang dipakai bot (progress/play/next beda antar pelajaran). */
async function playerDiag(frame: Frame) {
  // Skrip sebagai string: fungsi biasa di evaluate() kena helper `__name` dari tsx → ReferenceError
  const script = `(() => {
    const sel = "#play-pause, #next, #prev, input[type=range], [role=slider], [role=progressbar], button[aria-label], [class*=progress]";
    const ctl = Array.from(document.querySelectorAll(sel)).slice(0, 15).map((e) => ({
      tag: e.tagName.toLowerCase(), id: e.id || undefined,
      cls: (e.getAttribute("class") || "").slice(0, 50) || undefined,
      aria: e.getAttribute("aria-label") || undefined, role: e.getAttribute("role") || undefined,
      now: e.getAttribute("aria-valuenow") ?? e.value, max: e.getAttribute("aria-valuemax") || undefined,
      dis: e.getAttribute("aria-disabled") || (e.disabled ? "true" : undefined),
    }));
    // Dialog/prompt player (mis. "lanjutkan dari terakhir?") nggak punya data-acc-text → cari teks tombol & jendela pesan
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const dialog = Array.from(document.querySelectorAll("[class*=prompt], [class*=message], [class*=dialog], [class*=modal], [role=dialog], [role=alertdialog]"))
      .filter(vis).slice(0, 5).map((e) => ((e.id ? "#" + e.id + " " : "") + (e.getAttribute("class") || "").slice(0, 40) + " :: " + (e.innerText || "").trim().replace(/\\s+/g, " ").slice(0, 120)));
    const buttons = Array.from(document.querySelectorAll("button, [role=button]")).filter(vis)
      .map((b) => (b.id ? "#" + b.id + " " : "") + ((b.innerText || "").trim() || b.getAttribute("aria-label") || "")).filter((t) => t).slice(0, 20);
    return JSON.stringify({ url: location.pathname.split("/").slice(-2).join("/"), dialog, buttons, ctl });
  })()`;
  return frame.evaluate(script).catch((e) => `gagal: ${e}`);
}


/**
 * Slide "Klik ikon <x> untuk …": klik elemen yang namanya cocok sama ikon itu (sekali per elemen).
 * Kalau nggak ketemu, tulis semua teks mentah (termasuk noise) sekali buat recon.
 */
/**
 * Screenshot frame Storyline → AI baca isinya → masuk konteks soal berikutnya.
 * Dipakai buat popup yang isinya gambar (surel di Praktikkan course-lesson/128 nggak ada di data-acc-text).
 */
async function readScreenIntoContext(frame: Frame, context: string[], why: string) {
  try {
    const el = await frame.frameElement();
    const png = await el.screenshot();
    const text = (await describeImage(png)).replace(/\s+/g, " ").slice(0, 1500);
    if (text) {
      context.push(`[${why}] ${text}`);
      if (context.length > 8) context.splice(0, context.length - 8);
      log(`[gambar] ${why}: ${text.slice(0, 200)}${text.length > 200 ? "…" : ""}`);
    }
  } catch (e) {
    log(`[gambar] gagal baca layar: ${String(e).slice(0, 120)}`);
  }
}

async function clickHintIcon(
  frame: Frame,
  items: Item[],
  clicked: Set<string>,
  logged: Set<string>,
  context: string[],
  described: Set<string>,
  eachState: { names: string[]; done: boolean; tries: Record<string, number> },
) {
  // Popup (mis. surel) dengan "Klik untuk menutup" + tombol X = "wrong.png" (terverifikasi 13.39) → baca, lalu tutup
  if (items.some((i) => /^klik untuk menutup$/i.test(i.text))) {
    const x = items.find((i) => /^wrong\.png$|^close|^tutup/i.test(i.text));
    if (x) {
      const popupKey = items.map((i) => i.text).join("|");
      if (!described.has(popupKey)) {
        described.add(popupKey);
        await sleep(1500); // tunggu animasi popup selesai sebelum screenshot
        await readScreenIntoContext(frame, context, "isi popup");
      }
      log(`Tutup popup → klik "${x.text}"`);
      await x.el.click({ force: true });
      await sleep(2500);
      return true;
    }
  }
  // "Klik pada setiap …": target = teks pendek di slide (nama orang/label), satu per satu
  // Target diingat dari saat petunjuk pertama kelihatan: popup perspektif bisa nutup petunjuknya
  // (12.02: setelah klik Monica petunjuk hilang → Next → Kris & Rita nggak pernah dibuka)
  const each = items.find((i) => HINT_EACH.test(i.text));
  if (each && !eachState.names.length && !eachState.done) {
    eachState.names = [
      ...new Set(
        candidatesOf(items)
          .filter(
            (i) => i !== each && i.text.length <= 30 && !/^klik|^pilih|^silah?kan/i.test(i.text) && !/\s.*\s.*\s/.test(i.text),
          )
          .map((i) => i.text),
      ),
    ];
    log(`Petunjuk "${each.text.slice(0, 60)}" → target: ${eachState.names.join(", ") || "(nggak ada)"}`);
    if (!eachState.names.length) {
      eachState.done = true;
      log(`[diag] target nggak ketemu. Semua teks: ${JSON.stringify(items.map((i) => i.text)).slice(0, 600)}`);
    }
  }
  if (eachState.names.length && !eachState.done) {
    const pending = eachState.names.filter((n) => !clicked.has(`each|${n}`));
    if (!pending.length) {
      const x = items.find((i) => CLOSE_ICON.test(i.text));
      if (x) {
        log(`Tutup popup terakhir → klik "${x.text}"`);
        await x.el.click({ force: true });
        await sleep(1500);
        return true;
      }
      eachState.done = true;
      log("Semua target petunjuk sudah dibuka");
      return false;
    }
    const target = items.find((i) => pending.includes(i.text));
    if (!target) {
      // Target ketutup popup perspektif → tutup pakai tombol X ("close button illustration 1.png", recon 12.10)
      const x = items.find((i) => CLOSE_ICON.test(i.text));
      if (x) {
        log(`Tutup popup → klik "${x.text}"`);
        await x.el.click({ force: true });
        await sleep(1500);
        return true;
      }
    }
    if (target) {
      const n = (eachState.tries[target.text] = (eachState.tries[target.text] ?? 0) + 1);
      // Klik pertama nunggu slide tenang dulu (12.08 & 12.14: Monica diklik pas petunjuk baru muncul → nggak kebuka)
      if (n === 1 && pending.length === eachState.names.length) await sleep(2000);
      log(`→ klik "${target.text}" (${eachState.names.length - pending.length + 1}/${eachState.names.length}${n > 1 ? `, coba ke-${n}` : ""})`);
      await target.el.click({ force: true });
      await sleep(2500);
      // Pastikan popup perspektif kebuka (tombol X / teks "Perspektif …"); kalau nggak, ulang (maks 3×)
      const after = await visibleItems(frame);
      const opened = after.some((i) => CLOSE_ICON.test(i.text) || /^perspektif\b/i.test(i.text));
      if (!opened && n < 3) {
        log(`⚠ Klik "${target.text}" nggak membuka popup → ulang`);
        return true;
      }
      if (!opened) log(`⚠ "${target.text}" tetap nggak kebuka setelah 3× → lanjut`);
      clicked.add(`each|${target.text}`);
      await readScreenIntoContext(frame, context, `setelah klik "${target.text}"`);
      return true;
    }
    return false; // target lagi ketutup popup → tunggu (Next diblokir di loop utama)
  }

  const hint = items.find((i) => HINT_ICON.test(i.text));
  if (!hint) return false;
  const word = hint.text.match(HINT_ICON)![1].toLowerCase();
  if (word === "audio") return false; // ikon audio di slide soal: opsional
  const pat = ICON_TARGET[word];
  const matches = pat ? items.filter((i) => i !== hint && pat.test(i.text)) : [];
  // Kunci = teks + urutan: ada beberapa ikon bernama sama (2× "i" di label Internal/Eksternal, 13.46)
  const keyed = matches.map((m, idx) => ({ m, k: `${word}|${m.text}#${idx}` }));
  const next = keyed.find((x) => !clicked.has(x.k));
  if (matches.length && !next) return false; // ikonnya sudah diklik semua, petunjuknya cuma masih kelihatan
  if (next) {
    clicked.add(next.k);
    log(`Petunjuk "${hint.text.slice(0, 60)}" → klik "${next.m.text}" (${keyed.indexOf(next) + 1}/${keyed.length})`);
    await next.m.el.click({ force: true });
    await sleep(2500);
    // Ikon informasi buka penjelasan (gambar) → baca buat konteks soal berikutnya.
    // Surel nggak di sini: popup-nya punya "Klik untuk menutup" dan dibaca di cabang atas.
    if (word !== "surel") await readScreenIntoContext(frame, context, `setelah klik ikon ${word} ${keyed.indexOf(next) + 1}`);
    return true;
  }
  if (!logged.has(hint.text)) {
    logged.add(hint.text);
    log(`[diag] petunjuk "${hint.text.slice(0, 60)}" tapi ikon nggak ketemu. Semua teks: ${JSON.stringify(items.map((i) => i.text)).slice(0, 600)}`);
  }
  return false;
}

/**
 * Menu skenario: klik situasi pertama yang belum dibuka, lalu PASTIKAN slide pindah (teks menu hilang).
 * 14.45 (course-lesson/144): klik teks "Situasi N" nggak ngapa-ngapain → bot klik ketiganya → Next → Hasil 0%.
 * Kalau slide nggak pindah: menu ditandai gagal → `menuBlocked()` mencegah Next di slide ini.
 * Return true kalau ada aksi (klik/berhasil masuk situasi).
 */
async function openMenuItem(frame: Frame, items: Item[], visited: Set<string>, failed: Set<string>) {
  const menu = items.filter((i) => MENU_ITEM.test(i.text));
  if (menu.length < 2) return false;
  const menuKey = menu.map((m) => m.text).join("|");
  if (failed.has(menuKey)) return false;
  // Urut sesuai NOMOR situasi, bukan urutan DOM (214 Praktikkan, 04.51: DOM "Situasi 1, Situasi 3, Situasi 2" → bot buka
  // 1 lalu 3, konten langsung ke Hasil tanpa Situasi 2 → 66,66%, lulus 70%)
  const num = (t: string) => Number(t.match(/\d+/)?.[0] ?? 99);
  const next = [...menu].sort((a, b) => num(a.text) - num(b.text)).find((i) => !visited.has(i.text));
  if (!next) return false; // semua situasi sudah dikerjakan → boleh Next
  log(`Menu skenario → buka "${next.text.slice(0, 80)}" (${visited.size + 1}/${menu.length})`);
  await next.el.click({ force: true });
  for (let t = 0; t < 8; t++) {
    await sleep(1000);
    const now = (await visibleItems(frame)).map((i) => i.text);
    if (!now.includes(next.text)) {
      visited.add(next.text);
      return true; // masuk ke situasi
    }
  }
  failed.add(menuKey);
  log(`⚠ Klik "${next.text.slice(0, 50)}" nggak membuka situasi → bot NGGAK akan klik Next di menu ini (kerjakan manual)`);
  log(`[diag] menu: ${await playerDiag(frame)}`);
  return true;
}

/** Slide menu skenario yang belum semua situasinya dibuka → jangan Next (biar nggak lompat ke Hasil 0%). */
function menuBlocked(items: Item[], visited: Set<string>) {
  const menu = items.filter((i) => MENU_ITEM.test(i.text));
  return menu.length >= 2 && menu.some((m) => !visited.has(m.text));
}

async function ensurePlaying(frame: Frame, progressV: number) {
  if (progressV > 0) return;
  if (await isPaused(frame)) await frame.locator("#play-pause").click().catch(() => {});
}

/**
 * Jalanin satu item SCORM sampai `isDone()` true (item tercentang di sidebar)
 * atau nggak ada perubahan selama `stuckMs`.
 */
export async function runScorm(
  page: Page,
  isDone: () => Promise<boolean>,
  stuckMs = 90_000,
  endMs = 15_000,
  // false = jangan lewati video sama sekali (Praktikkan: pilihan skenario muncul di akhir video & faktanya ada di dialog)
  allowSkip = true,
): Promise<"done" | "end" | "stuck"> {
  const wrong = new Map<string, string[][]>();
  const done = new Set<string>();
  let lastChange = Date.now();
  let lastSig = "";
  let endSince = 0; // sejak kapan slide selesai + Next mati (kemungkinan slide terakhir)
  let diagLogged = false;
  let startClickedSig = ""; // biar "Mulai" nggak diklik berulang di slide yang sama
  let lastTextsKey = ""; // buat log [slide] tiap isi slide berubah
  const iconClicked = new Set<string>(); // ikon yang sudah diklik (per teks elemen)
  const hintLogged = new Set<string>();
  const described = new Set<string>(); // popup yang sudah di-screenshot & dibaca AI
  const eachState = { names: [] as string[], done: false, tries: {} as Record<string, number> }; // "Klik pada setiap …"
  const blocked = new Set<string>(); // soal yang gagal diisi bot → jangan Next otomatis
  const menuVisited = new Set<string>(); // item menu skenario yang sudah dibuka (terverifikasi pindah slide)
  const menuFailed = new Set<string>(); // menu yang kliknya nggak berfungsi
  const triedDropdown = new Map<string, string[][]>(); // jawaban dropdown yang sudah salah
  let lastV = -1;
  let seekTried = ""; // slide yang progress-nya sudah dicoba digeser ke ujung (lewati video)
  let vSince = Date.now(); // sejak kapan nilai progress nggak berubah
  // Teks cerita/skenario dari slide non-soal (mis. "Monica bekerja di SDM…") → konteks buat AI
  const context: string[] = [];
  const narration = new Narration(); // CC / teks di layar selama video & audio diputar

  let netResets = 0;
  while (true) {
    if (await contentExited(page)) {
      log("Konten keluar (konten sudah habis)");
      return "end";
    }
    // Dialog Moodle "Pemutar SCORM telah memutuskan bahwa koneksi Internet Anda tidak dapat diandalkan…" (243, 07.45):
    // simpan progres ke server gagal (internet sempat putus). Dulu bot macet di sini. Sekarang: OK → tunggu → muat
    // ulang halaman → aktivitas diulang dari awal (maks 2×; jawaban ✅ diambil lagi dari teramati.json).
    if (await netDialog(page)) {
      if (++netResets > 2) { log("✖ Koneksi ke server SCORM terus putus → item dilewati, cek internet lalu ulangi"); return "stuck"; }
      log(`⚠ Koneksi ke server SCORM terputus, progres mungkin nggak tersimpan → muat ulang & ulangi aktivitas (${netResets}/2)`);
      await sleep(10_000);
      await page.reload().catch(() => {});
      await sleep(4000);
      done.clear(); wrong.clear(); context.length = 0;
      lastChange = Date.now();
      continue;
    }
    const frame = await getScormFrame(page);
    if (!frame) {
      if (!diagLogged && Date.now() - lastChange > 10_000) {
        diagLogged = true;
        log(`[diag] frame Storyline nggak ketemu. Frame: ${page.frames().map((f) => f.url().split("?")[0] || "(kosong)").join(" , ")}`);
        // Per frame: jumlah elemen Storyline, iframe anak, dan tombol (buat nyari tombol Play besar)
        for (const f of page.frames()) {
          const info = await f
            .evaluate(`JSON.stringify({
              acc: document.querySelectorAll("div[data-acc-text]").length,
              iframes: Array.from(document.querySelectorAll("iframe")).map((i) => (i.id || "") + ":" + (i.getAttribute("src") || "").split("?")[0].slice(-60)),
              btn: Array.from(document.querySelectorAll("button, [role=button]")).slice(0, 8).map((b) => (b.id ? "#" + b.id + " " : "") + (b.getAttribute("aria-label") || b.innerText || "").trim().slice(0, 30)),
              teks: (document.body && document.body.innerText || "").replace(/\\s+/g, " ").slice(0, 120),
            })`)
            .catch((e) => `gagal: ${String(e).slice(0, 80)}`);
          log(`[diag]   ${f.url().split("?")[0].slice(-60) || "(kosong)"} → ${info}`);
        }
      }
      if (Date.now() - lastChange > stuckMs) return "stuck";
      await sleep(1000);
      continue;
    }

    // Dialog bawaan player "Lanjutkan / Mulai ulang" (konten pernah dibuka sebelumnya, terverifikasi 14.36,
    // Praktikkan course-lesson/140). Bukan data-acc-text → cari teks tombolnya langsung. Pilih "Mulai ulang":
    // mulai dari slide judul lebih bisa ditangani bot daripada lanjut di tengah video/soal.
    const restart = frame.getByText(/^(mulai ulang|start over|restart)$/i).first();
    if (await restart.isVisible().catch(() => false)) {
      log('Dialog lanjutkan → klik "Mulai ulang"');
      await restart.click({ force: true }).catch(() => {});
      await sleep(3000);
      continue;
    }

    const items = await visibleItems(frame);
    const texts = items.map((i) => i.text);
    // Progres video ikut dihitung, biar video panjang nggak dianggap macet
    const prog = await slideProgress(frame);
    const sig = texts.join("|") + "#" + prog.v;
    if (sig !== lastSig) {
      lastSig = sig;
      lastChange = Date.now();
      diagLogged = false;
    }
    // Diagnostik: slide diam 20 detik → tulis teks yang kelihatan (buat recon soal yang nggak dikenali)
    if (!diagLogged && Date.now() - lastChange > 20_000) {
      diagLogged = true;
      log(`[diag] slide diam 20 dtk, progress ${prog.v}/${prog.max} (found=${prog.found}), pikirkan=${isPikirkan(texts)}, teks: ${JSON.stringify(texts.slice(0, 15)).slice(0, 400)}`);
      log(`[diag] player: ${await playerDiag(frame)}`);
    }

    // Recon: cetak teks slide tiap kali isinya berubah (skenario bercabang belum dikenali)
    // Log cuma teks yang BARU muncul (+) biar perubahan di ujung slide panjang tetap kelihatan
    const curTexts = candidatesOf(items).map((c) => c.text);
    const textsKey = curTexts.join(" / ");
    if (textsKey !== lastTextsKey) {
      const prevSet = new Set(lastTextsKey.split(" / "));
      const added = curTexts.filter((t) => !prevSet.has(t));
      lastTextsKey = textsKey;
      if (added.length) log(`[slide] + ${added.join(" / ").slice(0, 300)}`);
    }

    if (prog.v !== lastV) {
      lastV = prog.v;
      vSince = Date.now();
    }
    const paused = await isPaused(frame);
    // Selesai: progress ≥ max, ATAU player pause + progress > 0 + diam 3 detik.
    // (course-lesson/129: slide intro berhenti di 200/250 dalam keadaan pause, bar di layar sudah penuh)
    const finished =
      prog.found &&
      ((Number.isFinite(prog.max) && prog.v >= prog.max - 0.5) ||
        (paused && prog.v > 0 && Date.now() - vSince > 3000));

    const pik = isPikirkan(texts) || isQuestion(items);
    if (!pik) {
      for (const c of candidatesOf(items)) {
        // teks petunjuk ("Klik …", "Pilih …") bukan konteks cerita
        if (c.text.length > 60 && !/^(klik|pilih|silah?kan)\s/i.test(c.text) && !context.includes(c.text)) context.push(c.text);
      }
      if (context.length > 8) context.splice(0, context.length - 8);
      await narration.tick(frame, textsKey);
    }

    let atEnd = false;
    const startBtn = items.find((i) => START_BTN.test(i.text));
    const playImg = texts.some((t) => PLAY_HINT.test(t)) ? items.find((i) => PLAY_IMG.test(i.text)) : undefined;
    const scoreIdx = texts.findIndex((t) => RESULTS.test(t));
    const keluar = texts.some((t) => EXPLORE_LINKS.test(t)) ? items.find((i) => /^keluar$/i.test(i.text)) : undefined;
    if (keluar) {
      log('Halaman tautan Eksplorasi → klik "Keluar"');
      await keluar.el.click({ force: true });
      await sleep(3000);
      return "end";
    }
    if (scoreIdx >= 0) {
      // Slide hasil: catat skor, anggap item selesai (centang muncul setelah pindah item)
      log(`Hasil: ${texts.slice(scoreIdx, scoreIdx + 4).join(" ")}`);
      await sleep(5000); // kasih waktu konten commit status sendiri sebelum pindah item
      return "end";
    }
    const outcome = items.find((i) => OUTCOME.test(i.text));
    const selesai = items.find((i) => /^selesai$/i.test(i.text));
    if (outcome && selesai) {
      // Layar hasil skenario: jangan "Coba Lagi" (bot belum bisa milih cabang) → Selesai
      log(`Hasil skenario: "${outcome.text.slice(0, 120)}" → Selesai`);
      await selesai.el.click({ force: true });
      await sleep(2000);
    } else if (await dismissFeedback(frame, items)) {
      // overlay feedback ditutup, baca ulang slide di putaran berikutnya
    } else if (pik && (await dismissInvalid(frame))) {
      log('Dialog "Jawaban Tidak Valid" masih terbuka → OK, baca ulang soal');
    } else if (!pik && (await clickHintIcon(frame, items, iconClicked, hintLogged, context, described, eachState))) {
      // ikon dari petunjuk "Klik ikon …" sudah diklik, baca ulang slide
    } else if (!pik && (await openMenuItem(frame, items, menuVisited, menuFailed))) {
      // masuk ke situasi berikutnya dari menu skenario
    } else if (playImg && startClickedSig !== sig) {
      startClickedSig = sig;
      log(`Klik tombol play (${playImg.text})`);
      await playImg.el.click({ force: true });
      await sleep(2000);
    } else if (startBtn && startClickedSig !== sig) {
      startClickedSig = sig;
      log(`Klik "${startBtn.text}"`);
      await startBtn.el.click({ force: true });
      await sleep(2000);
    } else if (texts.some((t) => /klik selanjutnya/i.test(t)) && !texts.some((t) => /^kirim$/i.test(t)) && (await canNext(frame))) {
      // Setelah percobaan habis, konten nunjukin jawaban benar + "Klik SELANJUTNYA…"
      await clickNext(frame, "Konten minta SELANJUTNYA");
    } else if (pik) {
      if (!done.has(keyOf(items))) {
        await narration.flush(context, frame);
        if (texts.some((t) => DROPDOWN_HINT.test(t) || /^down arrow icon/i.test(t))) await answerDropdown(frame, items, done, blocked, context, triedDropdown, narration);
        else await answerPikirkan(frame, items, wrong, done, context);
      }
      else if (blocked.has(keyOf(items))) {
        // dropdown gagal diisi bot → tunggu pengguna isi manual (jangan Next)
      } else if (await canNext(frame)) await clickNext(frame, "Soal sudah dijawab");
      else atEnd = true;
    } else if (!pik && eachState.names.length && !eachState.done) {
      // masih ada target "Klik pada setiap …" yang belum dibuka (mungkin ketutup popup) → JANGAN Next
    } else if (!pik && menuBlocked(items, menuVisited)) {
      // menu skenario belum beres & klik situasi gagal → tunggu manual, JANGAN Next
    } else if (!finished && allowSkip && skipMedia() && prog.found && prog.v > 0 && !texts.some((t) => /kirim/i.test(t) || START_BTN.test(t))
      && seekTried !== textsKey) {
      // Lewati video/audio = geser progress ke UJUNG (sekali per slide), BUKAN klik Next. 235 Praktikkan (06.05):
      // pilihan skenario muncul di akhir timeline tiap slide, Next aktif dari awal → dulu "Lewati → Next" 12× tanpa
      // jawab apa pun → nilai 0%. Di ujung timeline soal/petunjuk tampil dan ditangani putaran berikutnya; Next baru
      // diklik lewat cabang `finished`. Seek dikunci player → tunggu normal.
      seekTried = textsKey;
      await seekToEnd(frame);
    } else if (finished) {
      // Jangan klik Play di sini: di akhir timeline Play = putar ulang slide (loop tanpa akhir)
      if (await canNext(frame)) await clickNext(frame, "Slide selesai");
      // Slide soal (ada "Kirim") yang nggak dikenali: Next mati karena belum dijawab, BUKAN slide terakhir
      // Slide dengan tombol "Mulai" juga bukan slide terakhir
      else atEnd = !texts.some((t) => /kirim/i.test(t) || START_BTN.test(t));
    } else {
      await ensurePlaying(frame, prog.v);
    }

    if (await isDone().catch(() => false)) return "done";

    if (!atEnd) endSince = 0;
    else if (!endSince) endSince = Date.now();
    else if (Date.now() - endSince > endMs) {
      log(`Kemungkinan slide terakhir (Next mati ${endMs / 1000} detik). Teks: ${texts.slice(0, 8).join(" / ").slice(0, 160)}`);
      return "end";
    }
    if (Date.now() - lastChange > stuckMs) {
      log(`Nggak ada perubahan ${stuckMs / 1000} detik`);
      return "stuck";
    }
    await sleep(1000);
  }
}
