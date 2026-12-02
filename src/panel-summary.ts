// ── Ringkasan buat panel mengambang (dihitung server dari baris log) ──
// Tiga jenis pemberitahuan (dulu semua jadi kotak merah yang nempel sampai run selesai → sering ngawur, 02-12):
//   block  : bot BERHENTI nunggu tindakan pengguna sekarang (dropdown isi manual). Hilang begitu bot jalan lagi.
//   issues : item yang perlu dicek NANTI (belum tercentang, macet & dilewati, terkunci). Bot tetap jalan. Item yang
//            belakangan tercentang otomatis dihapus. Di akhir diganti daftar [rekap] (sumber paling akurat).
//   fatal  : bot keluar karena error (✖ …) → ditampilkan setelah berhenti.
export type Issue = { lesson: string; item: string; why: string; shot?: string };
export let sum = {
  item: "", lastMsg: "", lastAt: 0, lesson: "", done: 0, max: 0,
  block: "", fatal: "", issues: new Map<string, Issue>(), counts: {} as Record<string, number>,
};
export const resetSummary = () => {
  sum = { item: "", lastMsg: "", lastAt: 0, lesson: "", done: 0, max: 0, block: "", fatal: "", issues: new Map(), counts: {} };
};
const issueKey = (lesson: string, item: string) => `${lesson}|${item.trim()}`;
function addIssue(lesson: string, item: string, why: string) {
  if (!item.trim()) return;
  sum.issues.set(issueKey(lesson, item), { lesson, item: item.trim(), why });
}
function resolveIssue(item: string) {
  for (const [k, v] of sum.issues) if (v.item === item.trim()) sum.issues.delete(k);
}

export function track(line: string) {
  const msg = line.replace(/^\[[\d.:]+\]\s*/, "");
  let m;
  // Rekap akhir = daftar paling akurat
  if ((m = msg.match(/^\[rekap\] (.+?) \((\d+)\):\s*(.*)$/))) {
    sum.counts[m[1]] = Number(m[2]);
    if (m[1] === "perlu bantuan" || m[1] === "menunggu centang") {
      // Ganti isi kategori ini dengan daftar rekap ("belum …" = soal centang, sisanya = perlu dicek)
      const pending = m[1] === "menunggu centang";
      for (const [k, v] of sum.issues) {
        if (v.why.startsWith("belum") === pending) sum.issues.delete(k);
      }
      for (const part of m[3].split(" | ")) {
        const [lesson, ...rest] = part.split(" / ");
        if (rest.length) addIssue(lesson.trim(), rest.join(" / "), m[1] === "perlu bantuan" ? "perlu dicek" : "belum terkonfirmasi tercentang");
      }
    }
    return;
  }
  if (/^\[(ikon|nav|slide|panel\] Enter)/.test(msg)) return;

  if ((m = msg.match(/^=== Pelajaran \(dikerjakan (\d+)\/(\d+)\):\s*(.+)$/))) {
    sum.done = Number(m[1]); sum.max = Number(m[2]); sum.lesson = m[3].split("/")[0];
    sum.item = ""; sum.lastMsg = "Membuka pelajaran";
  } else if ((m = msg.match(/^(Buka item|Ulang \(REDO\)|Ulangi aktivitas yang terbuka):\s*(.+?)( sudah|$)/))) {
    sum.item = m[2]; sum.lastMsg = "Mulai mengerjakan";
  } else if (!/^\[diag\]/.test(msg)) sum.lastMsg = msg;
  sum.lastAt = Date.now();

  // Progres jalan lagi → tindakan yang tadi ditunggu sudah beres
  if (sum.block && /^(Soal:|Buka item|✅|❌|Kunci pilih|AI pilih|=== Pelajaran|Slide selesai|.* → Next$)/.test(msg)) sum.block = "";

  // Item terbukti tercentang belakangan → bukan masalah lagi
  if ((m = msg.match(/^\[centang\] (.+?) tercentang/)) || (m = msg.match(/^✔ (.+?) tercentang/))) resolveIssue(m[1]);

  if ((m = msg.match(/^⚠ Masih belum tercentang: (.+?) → cek manual/))) {
    for (const it of m[1].split(", ")) addIssue(sum.lesson, it, "belum tercentang");
  } else if ((m = msg.match(/^⚠ Klik "(.+?)" tapi .*dilewati/))) {
    addIssue(sum.lesson, m[1], "nggak bisa dibuka (mungkin terkunci)");
  } else if ((m = msg.match(/^\[diag\] https?:\S+ \| (.+?) \| (.+)$/))) {
    addIssue(sum.lesson, m[1], /macet|dilewati/i.test(m[2]) ? "macet, dilewati" : "perlu dicek");
  } else if ((m = msg.match(/^\[diag\] Screenshot: (.+\.png)/))) {
    const last = [...sum.issues.values()].at(-1);
    if (last) last.shot = m[1];
  } else if (/isi manual di browser|bot nunggu/i.test(msg)) {
    sum.block = /dropdown/i.test(msg)
      ? "Soal menu tarik-turun belum bisa diisi bot. Isi di Chrome lalu klik Kirim, bot lanjut sendiri."
      : "Bot menunggu kamu menyelesaikan langkah ini di Chrome.";
  } else if (/^✖/.test(msg)) {
    sum.fatal = msg;
  }
}

export function activity(msg: string) {
  if (/menunggu jawaban|^Soal:|^\[ai\]/i.test(msg)) return "Menjawab soal";
  if (/AI nggak bisa dihubungi/i.test(msg)) return "Menghubungkan ulang AI";
  if (/pilih:|klik kirim|jawaban diserahkan|^✅|^❌/i.test(msg)) return "Menjawab soal";
  if (/lewati video|^\[narasi\]/i.test(msg)) return "Melewati video";
  if (/refresh|konfirmasi centang|^\[centang\]/i.test(msg)) return "Memeriksa tanda selesai";
  if (/^\[kuis\]/i.test(msg)) return "Mengerjakan kuis";
  if (/^\[kolaborasi\]/i.test(msg)) return "Mengisi refleksi kolaborasi";
  if (/^\[umpan balik\]/i.test(msg)) return "Mengisi umpan balik";
  if (/^\[modul\]|^Membuka pelajaran/i.test(msg)) return "Membuka pelajaran";
  return sum.item ? "Mengerjakan aktivitas" : "Menyiapkan pelajaran";
}

export function ago(t: number) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? `${s} dtk lalu` : s < 3600 ? `${Math.round(s / 60)} mnt lalu` : `${Math.round(s / 3600)} jam lalu`;
}

