import type { Locator, Page } from "playwright";
import { log, sleep } from "./log.js";

// Ikon SCORM dan video. Berkolaborasi dikenali terpisah.
// Terverifikasi: Pikirkan = `no-js-ScormIcon`, Perhatikan = `no-js-ActivityPlayIcon`.
const AUTO_ICON = /ScormIcon|ActivityPlayIcon/i;
// Perhatikan = video biasa di halaman (bukan SCORM): tercentang setelah dibuka lalu pindah item / refresh
const VIDEO_ICON = /ActivityPlayIcon/i;
// REDO=Praktikkan,Pikirkan 2 → item bernama itu tetap dibuka walau sudah tercentang (ulang buat perbaiki skor)
const REDO = new Set(
  (process.env.REDO ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
);

// "Ulangi aktivitas ini" dari panel (REDO_ACTIVE=1): cuma item yang lagi aktif di pelajaran awal, sekali.
// Beda dengan REDO (per nama, berlaku di SEMUA pelajaran → "Pikirkan 2" ikut diulang di tiap pelajaran).
const REDO_ONCE = new Set<string>();
const lessonOf = (page: Page) => new URL(page.url()).pathname.split("/course-lesson/")[1]?.split("/")[0] ?? "";

/** Nama item yang sedang aktif (disorot) di sidebar, atau "" kalau nggak ada. */
export async function activeItemName(page: Page) {
  const it = page.locator(".toc__children_container.toc__is_active")
    .or(page.locator(".toc__children_container").filter({ has: page.locator(".toc__is_active") })).first();
  if (!(await it.count().catch(() => 0))) return "";
  return itemName(it).catch(() => "");
}

/** Tandai item aktif di halaman ini untuk diulang sekali walau sudah tercentang. Return namanya. */
export async function redoActiveItem(page: Page) {
  const name = await activeItemName(page);
  if (name) REDO_ONCE.add(`${lessonOf(page)}|${name}`);
  return name;
}

/** `redo` = item sudah tercentang tapi dibuka ulang (REDO) → centang nggak boleh dipakai sebagai tanda selesai. */
export type NavItem = { name: string; kind: "video" | "scorm" | "collaboration" | "feedback"; redo: boolean };

async function itemName(it: Locator) {
  const p = it.locator(".activity-name-section p").first();
  const raw = (await p.count()) ? await p.innerText() : await it.locator(".activity-name-section").innerText();
  return raw.trim();
}

const hasCheck = async (it: Locator) => (await it.locator(".activityCheckIcon").count()) > 0;

/** Item yang lagi aktif di sidebar sudah tercentang? */
export async function activeItemDone(page: Page) {
  return (await page.locator(".toc__is_active .activityCheckIcon, .toc__is_active.activityCheckIcon").count()) > 0;
}

/**
 * Buka semua accordion BAGIAN pelajaran (bukan modul). Item di bagian yang tertutup nggak ada di DOM
 * (14.17: "[nav] 3 bagian pelajaran, 2 item di DOM") → centangnya nggak bisa dicek.
 */
export async function expandLessonSections(page: Page) {
  const triggers = page.locator("button.accordion-trigger").filter({ hasNotText: /Pelajaran.*Diselesaika|Lessons?.*Completed/i });
  const n = await triggers.count();
  for (let s = 0; s < n; s++) {
    const t = triggers.nth(s);
    if (!(await t.isVisible().catch(() => false))) continue;
    if ((await t.getAttribute("aria-expanded")) === "true") continue;
    await t.click({ timeout: 3000 }).catch(() => {});
    await sleep(600);
  }
}

/**
 * Seperti `itemDone`, tapi kalau item nggak ada di DOM, buka bagian sidebar SATU PER SATU sampai ketemu.
 * Accordion bagian saling menutup (225/228, 05.27: setelah refresh "1 item di DOM" → Pikirkan di Pra-Kelas nggak
 * kebaca → "⚠ Masih belum tercentang" palsu walau expandLessonSections sudah dipanggil).
 */
export async function itemDoneAnySection(page: Page, name: string): Promise<boolean | null> {
  const direct = await itemDone(page, name).catch(() => null);
  if (direct !== null) return direct;
  const triggers = page.locator("button.accordion-trigger").filter({ hasNotText: /Pelajaran.*Diselesaika|Lessons?.*Completed/i });
  const n = await triggers.count().catch(() => 0);
  for (let s = 0; s < n; s++) {
    const t = triggers.nth(s);
    if (!(await t.isVisible().catch(() => false))) continue;
    if ((await t.getAttribute("aria-expanded").catch(() => null)) !== "true") {
      await t.click({ timeout: 3000 }).catch(() => {});
      await sleep(700);
    }
    const r = await itemDone(page, name).catch(() => null);
    if (r !== null) return r;
  }
  return null;
}

/** Cek centang item berdasarkan nama (null = item nggak kelihatan/ketemu). */
export async function itemDone(page: Page, name: string): Promise<boolean | null> {
  const items = page.locator(".toc__children_container");
  const n = await items.count();
  for (let i = 0; i < n; i++) {
    const it = items.nth(i);
    if ((await itemName(it).catch(() => "")) === name) return hasCheck(it);
  }
  return null;
}

/** Klik item sidebar yang namanya cocok (tanpa peduli centang). Return nama item, atau null kalau nggak ketemu. */
export async function clickItemByName(page: Page, re: RegExp): Promise<string | null> {
  await expandLessonSections(page);
  const items = page.locator(".toc__children_container");
  const n = await items.count();
  for (let i = 0; i < n; i++) {
    const it = items.nth(i);
    const name = await itemName(it).catch(() => "");
    if (!re.test(name) || !(await it.isVisible().catch(() => false))) continue;
    await it.locator(".toc-act-container").click({ timeout: 5000 });
    await sleep(3000);
    return name;
  }
  return null;
}

const seenIcons = new Set<string>();

/**
 * Buka item SCORM pertama yang belum tercentang. Return namanya, atau null kalau habis.
 * `autoSeen` diisi nama semua item ber-ikon otomatis yang kelihatan (tercentang atau belum) → buat bedain
 * "pelajaran sudah beres" vs "pelajaran tanpa item otomatis" (kuis, dll.).
 */
export async function openNextScormItem(
  page: Page,
  skip: Set<string>,
  autoSeen: Set<string> = new Set(),
): Promise<NavItem | null> {
  // Bagian dipindai BERURUTAN (Pra-Kelas → Di kelas → Pasca kelas). Dulu yang kelihatan dulu yang dipindai: Pasca kelas
  // kebetulan terbuka → "Pelajari lebih lanjut" diklik sebelum Pikirkan 2 selesai → item nggak kebuka (dugaan: terkunci
  // berurutan), konten Pikirkan 1 yang jalan & dicentang atas nama item lain (214, 05.02)
  const triggersAll = page.locator("button.accordion-trigger").filter({ hasNotText: /Pelajaran.*Diselesaika|Lessons?.*Completed/i });
  if (!(await triggersAll.count())) {
    const only = await scanVisible(page, skip, autoSeen); // tampilan tanpa accordion bagian
    if (only) return only;
  }

  const allItems = await page.locator(".toc__children_container").count();
  if (!allItems && !page.url().includes("/course-lesson/")) {
    log("[nav] Sidebar pelajaran (Pra-Kelas dll.) nggak ketemu → buka halaman pelajaran dulu");
    return null;
  }
  // Accordion MODUL ("x/y Pelajaran Telah Diselesaikan") jangan disentuh, cuma bagian pelajaran ("x/y Selesai")
  const triggers = page.locator("button.accordion-trigger").filter({ hasNotText: /Pelajaran.*Diselesaika|Lessons?.*Completed/i });
  const sections = await triggers.count();
  log(`[nav] ${sections} bagian pelajaran, ${allItems} item di DOM`);

  // Per bagian: buka, lalu scan item yang kelihatan (aman kalau accordion saling menutup).
  // Accordion yang nggak kelihatan (di dalam panel induk tertutup) dilewati, klik dibatasi 3 detik.
  for (let s = 0; s < sections; s++) {
    const t = triggers.nth(s);
    if (!(await t.isVisible().catch(() => false))) continue;
    if ((await t.getAttribute("aria-expanded")) !== "true") {
      const label = (await t.innerText().catch(() => "")).trim().split("\n")[0].slice(0, 60);
      try {
        await t.click({ timeout: 3000 });
        await sleep(800);
      } catch {
        log(`[nav] Gagal buka accordion #${s} "${label}" → lewati`);
        continue;
      }
    }
    const name = await scanVisible(page, skip, autoSeen);
    if (name) return name;
  }
  return null;
}

async function scanVisible(page: Page, skip: Set<string>, autoSeen: Set<string>): Promise<NavItem | null> {
  const items = page.locator(".toc__children_container");
  const n = await items.count();
  for (let i = 0; i < n; i++) {
    const it = items.nth(i);
    if (!(await it.isVisible())) continue;

    const name = await itemName(it);
    const done = await hasCheck(it);
    const icon = ((await it.locator(".activity-name-icon img").first().getAttribute("class").catch(() => null)) ?? "")
      .replace("wf_image", "")
      .trim();

    // Diagnostik sekali per item: buat verifikasi class ikon Perhatikan dkk.
    // Kunci per pelajaran (id wadah di URL), bukan per item: "Pikirkan 1" ada di tiap pelajaran
    const lesson = new URL(page.url()).pathname.split("/course-lesson/")[1]?.split("/")[0] ?? "";
    const iconKey = lesson + "|" + name;
    if (!seenIcons.has(iconKey)) {
      seenIcons.add(iconKey);
      log(`[ikon] ${name} → "${icon}"${done ? " ✔" : ""}`);
    }

    const collaboration = /^berkolaborasi$/i.test(name) || /no-js-Collaborate/i.test(icon);
    const feedback = /^umpan balik\b/i.test(name);
    const supported = feedback || collaboration || AUTO_ICON.test(icon);
    if (supported) autoSeen.add(name);
    if (skip.has(name)) continue;
    const once = REDO_ONCE.delete(`${lesson}|${name}`);
    if (done && !once && !REDO.has(name.toLowerCase())) continue;
    if (done) log(`Ulang (REDO): ${name} sudah tercentang tapi dibuka lagi`);
    if (!supported) {
      log(`Lewati (manual): ${name}`);
      skip.add(name);
      continue;
    }

    log(`Buka item: ${name}`);
    // Cek item yang aktif = yang diklik (210 03.48 & 214 05.02: klik item, yang kebuka tetap item lain). Dulu bot tetap
    // jalan → ngerjain konten item lain & cek centang item aktif (yang sudah ✔) → item yang diklik dikira selesai.
    // Sekarang: tunggu ≤6 dtk, klik ulang sekali; tetap beda → item dilewati, nggak dikerjakan atas nama yang salah.
    // Tiap item punya URL sendiri (course-lesson/<pelajaran>/<item>). Sorotan saja nggak cukup: 214 05.06 sorotan pindah
    // ke Pikirkan 2 tapi URL & konten tetap Pikirkan 1 → klik dianggap berhasil cuma kalau URL ikut berubah
    // (atau item ini memang sudah yang terbuka sebelum diklik).
    const wasActive = (await activeItemName(page)).trim() === name;
    const urlBefore = page.url();
    let active = "", moved = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      await it.locator(".toc-act-container").click().catch(() => {});
      for (let t = 0; t < 12; t++) {
        await sleep(500);
        active = (await activeItemName(page)).trim();
        moved = wasActive || page.url() !== urlBefore;
        if (active === name && moved) break;
      }
      if (!active || (active === name && moved)) break; // item aktif nggak kebaca → anggap kebuka (perilaku lama)
    }
    if (active && (active !== name || !moved)) {
      const why = active !== name ? `yang aktif tetap "${active}"` : "halaman/konten nggak berganti";
      log(`⚠ Klik "${name}" tapi ${why} (2× dicoba) → dilewati. Mungkin terkunci sampai item sebelumnya selesai, perlu bantuan`);
      skip.add(name);
      continue;
    }
    await sleep(1500);
    return { name, kind: feedback ? "feedback" : collaboration ? "collaboration" : VIDEO_ICON.test(icon) ? "video" : "scorm", redo: done };
  }
  return null;
}
