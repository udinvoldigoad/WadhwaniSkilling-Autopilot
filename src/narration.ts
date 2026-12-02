// Konteks dari video/audio slide (Pasca kelas "Praktikkan": fakta soal cuma ada di narasi, mis. 198 "empat kantor
// lainnya", 02-12 02.16). Dua sumber, keduanya lewat UI seperti pengguna:
//   1. CC: nyalakan tombol teks tertutup di player, baca teks subtitle yang tampil
//   2. Cadangan: screenshot layar tiap VISION_EVERY ms selama media diputar → AI baca teks di gelembung/layar
// Hasil dikumpulkan per slide lalu masuk `context` sebelum soal dijawab (`flush`).
import type { Frame } from "playwright";
import { describeImage } from "./ai.js";
import { log } from "./log.js";

const VISION_EVERY = 7000;
const VISION_MAX = 12; // per slide
const CC_LABEL = /teks tertutup|keterangan|caption|subtit|^cc\b/i;
const VISION_PROMPT =
  "Ini cuplikan video/slide pelajaran. Tulis HANYA teks yang terbaca di layar (gelembung ucapan/pikiran, " +
  "tulisan di layar/papan/kertas), apa adanya. Abaikan tombol pemutar dan hak cipta. Kalau tidak ada teks, balas -";

// Subtitle bisa ganti lebih cepat dari putaran loop bot (±1–3 dtk) → pasang MutationObserver di frame yang
// mencatat SETIAP perubahan teks subtitle ke antrean `window.__wnCC`; tiap tick antrean dikuras. Jadi nggak ada
// baris yang kelewat walau video cepat. Observer dipasang sekali per dokumen (Storyline = satu halaman).
const MEDIA_STATE = `(() => {
  const SEL = ".caption, [class*=caption], [id*=caption]";
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  // Bukan subtitle: tombol CC ("Show captions (Ctrl+Alt+C)") dan wadah seluruh slide ("slide: Pick One Rectangle…").
  // Pembanding per elemen: dulu satu untuk semua → tombol & subtitle bergantian "berubah" → ribuan baris log (61, 12.28)
  const skip = (e) => e.closest("button,[role=button],[role=switch]") || e.querySelector("button,[role=button],video,input,[data-acc-text]," + SEL);
  const read = () => {
    for (const e of document.querySelectorAll(SEL)) {
      if (!vis(e) || skip(e)) continue;
      const t = (e.innerText || "").replace(/\\s+/g, " ").trim();
      if (!t || /\\(Ctrl\\+Alt\\+/i.test(t)) continue;
      if (t !== window.__wnLast.get(e)) { window.__wnLast.set(e, t); window.__wnCC.push(t); }
    }
  };
  if (!window.__wnCC) {
    window.__wnCC = [];
    window.__wnLast = new WeakMap();
    new MutationObserver(read).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["style", "class"] });
  }
  read();
  const caps = window.__wnCC.splice(0);
  const playing = [...document.querySelectorAll("video,audio")].some((m) => !m.paused && !m.ended && m.currentTime > 0);
  return { playing, caps };
})()`;

export class Narration {
  private lines: string[] = [];
  private shots = 0;
  private lastShot = 0;
  private pending: Promise<void> | null = null;
  private ccTried = false;
  private ccSeen = false;
  private ccEverSeen = false; // subtitle pernah kebaca di aktivitas ini
  private ccBlindClicked = false; // tombol CC tanpa aria-pressed sudah diklik sekali
  private slideKey = "";
  private logged = false;

  /** Dipanggil tiap putaran loop runScorm (slide non-soal). Nggak nunggu AI (jalan di latar). */
  async tick(frame: Frame, slideKey: string) {
    if (slideKey !== this.slideKey) {
      this.slideKey = slideKey;
      this.shots = 0;
      this.ccTried = false;
      this.ccSeen = false;
      this.lastShot = Date.now() - VISION_EVERY + 3000; // screenshot pertama 3 dtk lagi (kasih waktu CC muncul)
    }
    const st = (await frame.evaluate(MEDIA_STATE).catch(() => ({ playing: false, caps: [] }))) as { playing: boolean; caps: string[] };
    for (const c of st.caps) this.add(c, "cc");
    if (!st.playing) return;

    if (!this.ccTried) {
      this.ccTried = true;
      await this.enableCaptions(frame);
    }
    // CC jalan → nggak perlu screenshot
    if (this.ccSeen || this.pending || this.shots >= VISION_MAX || Date.now() - this.lastShot < VISION_EVERY) return;
    this.shots++;
    this.lastShot = Date.now();
    this.pending = (async () => {
      try {
        const png = await (await frame.frameElement()).screenshot();
        const text = (await describeImage(png, VISION_PROMPT)).replace(/\s+/g, " ").trim();
        if (text && text !== "-" && text.length > 3) this.add(text.slice(0, 600), "layar");
      } catch (e) {
        if (!this.logged) { this.logged = true; log(`[narasi] gagal baca layar: ${String(e).slice(0, 120)}`); }
      } finally {
        this.pending = null;
      }
    })();
  }

  /** Soal muncul: tunggu screenshot yang masih diproses, lalu pindahkan narasi ke konteks. */
  async flush(context: string[], frame?: Frame) {
    if (frame) {
      // subtitle terakhir yang belum sempat dikuras tick (mis. kalimat penutup sebelum soal muncul)
      const st = (await frame.evaluate(MEDIA_STATE).catch(() => ({ caps: [] }))) as { caps: string[] };
      for (const c of st.caps) this.add(c, "cc");
    }
    if (this.pending) await this.pending;
    if (!this.lines.length) return;
    const text = this.lines.join(" ").slice(-2500);
    this.lines = [];
    context.push(`[narasi video] ${text}`);
    if (context.length > 8) context.splice(0, context.length - 8);
    log(`[narasi] ${text.length} huruf masuk konteks: ${text.slice(0, 160)}${text.length > 160 ? "…" : ""}`);
  }

  private add(text: string, src: "cc" | "layar") {
    if (src === "cc") this.ccSeen = this.ccEverSeen = true;
    // Subtitle tampil beberapa detik → baca berulang; teks yang sama/bagian dari baris terakhir dilewati
    const last = this.lines.at(-1) ?? "";
    if (this.lines.slice(-4).some((l) => l.includes(text))) return;
    if (text.includes(last) && last) this.lines[this.lines.length - 1] = text;
    else this.lines.push(text);
    log(`[narasi] (${src}) ${text.slice(0, 160)}`);
  }

  private async enableCaptions(frame: Frame) {
    const btns = frame.locator("button, [role=button], [role=switch]");
    const n = await btns.count().catch(() => 0);
    for (let i = 0; i < n; i++) {
      const b = btns.nth(i);
      const label = [await b.getAttribute("aria-label").catch(() => null), await b.getAttribute("id").catch(() => null)]
        .filter(Boolean).join(" ");
      if (!CC_LABEL.test(label) || !(await b.isVisible().catch(() => false))) continue;
      const on = (await b.getAttribute("aria-pressed").catch(() => null)) ?? (await b.getAttribute("aria-checked").catch(() => null));
      if (on === "true") return;
      // Tombol tanpa status nyala/mati: klik ulang di slide lain bisa MEMATIKAN CC → maks sekali per aktivitas,
      // dan jangan klik kalau subtitle sudah pernah kebaca (berarti CC sudah nyala, mis. dinyalakan pengguna)
      if (on === null && (this.ccBlindClicked || this.ccEverSeen)) return;
      if (on === null) this.ccBlindClicked = true;
      log(`[narasi] nyalakan CC (${label.trim()}${on === null ? ", tanpa status" : ""})`);
      await b.click({ timeout: 2000 }).catch(() => {});
      return;
    }
  }
}
