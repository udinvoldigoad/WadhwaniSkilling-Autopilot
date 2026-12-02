// Panel kontrol lokal: http://127.0.0.1:4317 (dibuka lewat "Mulai Bot.bat").
// Menjalankan bot (src/index.ts) sebagai proses anak, meneruskan log ke browser lewat SSE.
// Hanya dengar di 127.0.0.1; POST wajib header X-Panel (request lintas situs nggak bisa ngirim itu tanpa preflight).
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { BrowserContext, Page } from "playwright";
import { openBrowser } from "./browser.js";
import { getAiConfig, PanelConfigError, saveAiConfig } from "./panel-config.js";
import { activity, ago, resetSummary, sum, track } from "./panel-summary.js";

const PORT = Number(process.env.PANEL_PORT ?? 4317);
const URL_ = `http://127.0.0.1:${PORT}`;
// Chrome bot dibuka panel dengan port debug lokal → bot (proses anak) nyambung lewat CDP
const CDP_PORT = Number(process.env.PANEL_CDP_PORT ?? 9333);
const PANEL_W = 300, PANEL_H = 440;
const ROOT = process.cwd();
const PREFS = path.join(ROOT, "logs", "panel.json");
const ENV_FILE = path.join(ROOT, ".env");
const TSX = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");

type Bot = { proc: ChildProcess; startedAt: number; mode: string; max: number };
let bot: Bot | null = null;
let lines: string[] = []; // log run ini (maks 500)
let waitingInput = false; // bot lagi nunggu Enter (readline)
let exitInfo: { code: number | null; at: number; stopped?: boolean } | null = null;
// Hentikan dari panel → taskkill /F → kode keluar 1. Dulu panel menganggapnya error ("Bot berhenti karena error").
let stopRequested = false;
const clients = new Set<ServerResponse>();

const readJson = (f: string) => {
  try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; }
};

function state() {
  const cp = readJson(path.join(ROOT, "logs", "checkpoint.json"));
  const prefs = readJson(PREFS) ?? {};
  return {
    running: !!bot,
    startedAt: bot?.startedAt ?? null,
    mode: bot?.mode ?? null,
    waitingInput,
    exit: exitInfo,
    checkpoint: cp?.url
      ? { url: cp.url, lesson: String(cp.url).split("/course-lesson/")[1] ?? cp.url, step: cp.step ?? "", time: cp.time ?? null }
      : null,
    max: prefs.max ?? 4,
  };
}

function broadcast(ev: string, data: unknown) {
  const msg = `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) c.write(msg);
}

function pushLine(line: string) {
  lines.push(line);
  if (lines.length > 500) lines = lines.slice(-500);
  track(line);
  broadcast("line", line);
}

// Status AI: sudah diatur di .env? 9Router bisa dihubungi? (dicek di latar, tiap 5 dtk, tanpa kirim API key)
let aiCache = { at: 0, ready: false, baseUrl: "" };
let aiOnline: boolean | null = null;
let aiChecking = false;
let aiFails = 0;
function aiStatus() {
  if (Date.now() - aiCache.at > 3000) {
    try { const c = getAiConfig(ENV_FILE); aiCache = { at: Date.now(), ready: c.ready, baseUrl: c.baseUrl }; }
    catch { aiCache = { at: Date.now(), ready: false, baseUrl: "" }; }
  }
  if (aiCache.ready && !aiChecking) {
    aiChecking = true;
    // Respons HTTP apa pun (termasuk 401) = hidup. /models di 9Router butuh 2–4 dtk (02-12, dulu timeout 3 dtk →
    // "9Router belum nyala" palsu) → timeout 10 dtk, timeout dianggap hidup (port nerima koneksi), dan baru
    // "mati" kalau koneksi DITOLAK 2× berturut-turut.
    fetch(aiCache.baseUrl.replace(/\/+$/, "") + "/models", { signal: AbortSignal.timeout(10_000) })
      .then(
        (r) => { r.body?.cancel().catch(() => {}); aiFails = 0; aiOnline = true; },
        (e) => {
          if (e?.name === "TimeoutError" || e?.name === "AbortError") { aiFails = 0; aiOnline = true; return; }
          if (++aiFails >= 2) aiOnline = false;
        },
      )
      .finally(() => setTimeout(() => { aiChecking = false; }, 5000));
  }
  return { ready: aiCache.ready, online: aiOnline };
}

// Error fatal dari log → kalimat pendek buat pengguna
function fatalText(reason: string) {
  if (/AI nggak bisa (terhubung|dihubungi)|Connection error|ECONNREFUSED/i.test(reason))
    return "9Router belum nyala. Nyalakan 9Router, lalu klik Lanjutkan.";
  if (/Profil .profile masih dipakai/i.test(reason)) return "Chrome bot lama masih terbuka. Tutup dulu, lalu coba lagi.";
  const r = reason.replace(/^✖\s*/, "").trim();
  return r.length > 160 ? r.slice(0, 157) + "…" : r || "Bot berhenti karena error. Lihat log.";
}

type Note = { kind: "wait" | "help" | "info"; text: string; action?: string; shot?: string };

// Satu objek siap tampil: status, judul, 1 baris detail, progres pelajaran, catatan (CUMA kalau perlu tindakan
// sekarang) dan daftar "perlu dicek nanti" (nggak menghentikan bot)
function view() {
  const s = state();
  const cp = s.checkpoint;
  const failed = !!(s.exit && s.exit.code && !s.exit.stopped);
  const issues = [...sum.issues.values()].slice(-6).map((i) => ({
    text: `${i.lesson ? i.lesson + " · " : ""}${i.item}`,
    why: i.why,
    shot: i.shot,
  }));
  let tone = "idle", status = "Siap", headline: string, detail = "";
  let note: Note | null = null;

  if (s.running && s.waitingInput) {
    tone = "wait"; status = "Menunggu kamu"; headline = "Giliran kamu";
    note = {
      kind: "wait",
      text: s.mode === "choose"
        ? "Buka halaman pelajaran di Chrome (yang ada sidebar Pra-Kelas), lalu tekan tombol di bawah."
        : "Cek jendela Chrome, lalu tekan tombol di bawah.",
      action: "Sudah, lanjutkan",
    };
  } else if (s.running && sum.block) {
    tone = "wait"; status = "Menunggu kamu"; headline = "Butuh bantuanmu";
    detail = sum.item;
    note = { kind: "wait", text: sum.block };
  } else if (s.running) {
    tone = "run"; status = "Berjalan"; headline = activity(sum.lastMsg);
    detail = sum.item || (cp?.step ?? "").replace(/^Item terbuka:\s*/i, "");
  } else if (s.exit) {
    const ok = sum.counts["terkonfirmasi"] ?? 0;
    if (failed || sum.fatal) {
      tone = "bad"; status = "Berhenti"; headline = "Bot berhenti";
      note = { kind: "help", text: fatalText(sum.fatal || "Bot berhenti karena error. Lihat log.") };
    } else if (s.exit.stopped) {
      tone = issues.length ? "warn" : "idle"; status = "Dihentikan"; headline = "Bot dihentikan";
    } else if (issues.length) {
      tone = "warn"; status = "Selesai, ada yang perlu dicek"; headline = "Sesi selesai";
    } else {
      tone = "done"; status = "Selesai"; headline = "Sesi selesai";
    }
    detail = `${ok} aktivitas selesai${sum.done ? ` · ${sum.done} pelajaran` : ""}`;
  } else {
    headline = cp ? "Lanjutkan belajar?" : "Mulai sesi pertama";
    detail = cp ? `Terakhir: pelajaran ${cp.lesson.split("/")[0]}${cp.time ? " · " + ago(new Date(cp.time).getTime()) : ""}` : "Pilih pelajaran di Chrome, bot mengerjakan sisanya.";
  }

  const { ready: ai, online } = aiStatus();
  if (!s.running && !ai && !note) note = { kind: "info", text: "AI belum diatur. Isi dulu di Pengaturan AI.", action: "Buka pengaturan" };
  if (!s.running && ai && online === false) {
    note = { kind: "help", text: "9Router belum nyala. Nyalakan dulu, panel akan siap sendiri." };
    tone = "wait"; status = "AI belum nyala";
  } else if (!s.running && online && note?.kind === "help" && /^9Router/.test(note.text)) {
    note = null; // 9Router sudah nyala lagi → pesan lama nggak relevan
    if (tone === "bad") { tone = "idle"; status = "Siap"; headline = cp ? "Lanjutkan belajar?" : "Mulai sesi pertama"; detail = ""; }
  }

  return {
    tone, status, headline, detail, note,
    issues,
    progress: s.running && sum.max ? { done: sum.done, max: sum.max, lesson: sum.lesson } : null,
    running: s.running,
    canResume: !s.running && !!cp,
    max: s.max,
    ai,
    last: s.running && sum.lastAt ? `Aktivitas terakhir ${ago(sum.lastAt)}` : "",
  };
}

// Prompt readline ("…lalu Enter...") ditulis tanpa newline → cek juga potongan baris yang belum selesai
const PROMPT = /(lalu |tekan )Enter|Enter setelah/i;

function startBot(mode: "resume" | "choose" | "redo", max: number) {
  if (bot) return "Bot sudah jalan";
  if (!existsSync(TSX)) return "node_modules belum ada → jalankan npm i dulu";
  if (!existsSync(path.join(ROOT, ".env"))) return ".env belum ada (salin dari .env.example)";
  try {
    mkdirSync(path.dirname(PREFS), { recursive: true });
    writeFileSync(PREFS, JSON.stringify({ max }));
  } catch {
    return "Pengaturan panel tidak bisa disimpan. Pastikan folder logs di dalam proyek dapat ditulis.";
  }

  if (!ctx) return "Chrome bot belum siap";
  if (aiOnline === false) return "9Router belum nyala. Nyalakan dulu, lalu coba lagi.";
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    MAX_PELAJARAN: String(max),
    FORCE_COLOR: "0",
    BOT_CDP: `http://127.0.0.1:${CDP_PORT}`,
    PANEL_URL: URL_,
  };
  // Let the settings saved in .env take precedence over inherited shell values.
  delete env.AI_BASE_URL;
  delete env.AI_API_KEY;
  delete env.AI_MODEL;
  delete env.AI_VISION_MODEL;
  // Variabel sisa dari terminal jangan ikut (dulu START_URL lama bikin bot selalu buka 148)
  delete env.START_URL;
  delete env.REDO;
  if (mode === "choose") env.RESUME = "0";
  else delete env.RESUME;
  // Ulangi aktivitas yang sedang terbuka di Chrome bot (nggak pindah halaman, nggak nunggu Enter)
  if (mode === "redo") env.REDO_ACTIVE = "1";
  else delete env.REDO_ACTIVE;

  lines = [];
  resetSummary();
  exitInfo = null;
  waitingInput = false;
  const proc = spawn(process.execPath, [TSX, "--env-file=.env", "src/index.ts"], {
    cwd: ROOT,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  bot = { proc, startedAt: Date.now(), mode, max };
  pushLine(`[panel] Bot dimulai (${mode === "resume" ? "lanjut dari posisi terakhir" : mode === "redo" ? "ulangi aktivitas yang terbuka" : "pilih pelajaran sendiri"}, maks ${max} pelajaran)`);

  const reader = (stream: NodeJS.ReadableStream) => {
    let buf = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      buf += chunk.replace(/\r/g, "");
      const parts = buf.split("\n");
      buf = parts.pop() ?? "";
      for (const p of parts) if (p.trim()) {
        if (waitingInput) { waitingInput = false; broadcast("state", state()); }
        pushLine(p);
      }
      if (PROMPT.test(buf)) {
        pushLine(buf.trim());
        buf = "";
        waitingInput = true;
        broadcast("state", state());
      }
    });
  };
  reader(proc.stdout!);
  reader(proc.stderr!);
  proc.on("exit", (code) => {
    pushLine(`[panel] Bot berhenti (kode ${code ?? "?"})`);
    bot = null;
    waitingInput = false;
    exitInfo = { code, at: Date.now(), stopped: stopRequested };
    stopRequested = false;
    broadcast("state", state());
  });
  broadcast("state", state());
  return null;
}

function stopBot() {
  if (!bot) return;
  const pid = bot.proc.pid;
  pushLine("[panel] Menghentikan bot…");
  stopRequested = true;
  // /T = ikut proses anak node; Chrome bot milik panel, jadi tetap terbuka
  if (process.platform === "win32" && pid) spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
  else bot.proc.kill();
}

function sendEnter() {
  if (!bot || !waitingInput) return;
  waitingInput = false;
  pushLine("[panel] Enter dikirim");
  bot.proc.stdin!.write("\n");
  broadcast("state", state());
}

const body = (req: IncomingMessage) =>
  new Promise<any>((resolve) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => { try { resolve(JSON.parse(s || "{}")); } catch { resolve({}); } });
  });

const json = (res: ServerResponse, code: number, data: unknown) => {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
};

const server = createServer(async (req, res) => {
  const host = req.headers.host ?? "";
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return json(res, 403, { error: "host" });
  const url = new URL(req.url ?? "/", URL_);

  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(readFileSync(path.join(ROOT, "panel", "index.html")));
  }
  if (req.method === "GET" && url.pathname === "/settings") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(readFileSync(path.join(ROOT, "panel", "settings.html")));
  }
  if (req.method === "GET" && url.pathname === "/api/config") {
    res.setHeader("Cache-Control", "no-store");
    return json(res, 200, getAiConfig(ENV_FILE));
  }
  if (req.method === "GET" && url.pathname === "/api/state") return json(res, 200, state());
  if (req.method === "GET" && url.pathname === "/api/view") { res.setHeader("Cache-Control", "no-store"); return json(res, 200, view()); }
  if (req.method === "GET" && url.pathname === "/api/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(`event: state\ndata: ${JSON.stringify(state())}\n\n`);
    res.write(`event: history\ndata: ${JSON.stringify(lines)}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  // Screenshot diagnosa (cuma file .png di logs/)
  if (req.method === "GET" && url.pathname === "/shot") {
    const f = path.resolve(ROOT, url.searchParams.get("f") ?? "");
    if (!f.startsWith(path.join(ROOT, "logs") + path.sep) || !f.endsWith(".png") || !existsSync(f)) return json(res, 404, {});
    res.writeHead(200, { "Content-Type": "image/png" });
    return res.end(readFileSync(f));
  }

  if (req.method === "POST") {
    if (req.headers["x-panel"] !== "1") return json(res, 403, { error: "header" });
    const b = await body(req);
    if (url.pathname === "/api/start") {
      const max = Math.min(50, Math.max(1, Math.round(Number(b.max) || 4)));
      const err = startBot(b.mode === "choose" ? "choose" : b.mode === "redo" ? "redo" : "resume", max);
      return json(res, err ? 409 : 200, { error: err });
    }
    if (url.pathname === "/api/stop") { stopBot(); return json(res, 200, {}); }
    if (url.pathname === "/api/enter") { sendEnter(); return json(res, 200, {}); }
    if (url.pathname === "/api/config") {
      try {
        const config = saveAiConfig(ENV_FILE, {
          baseUrl: typeof b.baseUrl === "string" ? b.baseUrl : "",
          model: typeof b.model === "string" ? b.model : "",
          visionModel: typeof b.visionModel === "string" ? b.visionModel : "",
          apiKey: typeof b.apiKey === "string" ? b.apiKey : "",
          clearApiKey: b.clearApiKey === true,
        });
        return json(res, 200, { config });
      } catch (error) {
        const invalid = error instanceof PanelConfigError;
        const message = error instanceof Error ? error.message : "Pengaturan AI gagal disimpan.";
        return json(res, invalid ? 400 : 500, { error: message });
      }
    }
  }
  json(res, 404, {});
});

// ── Chrome bot + panel mengambang ────────────────────────────────────────────
let ctx: BrowserContext | null = null;
let mainPage: Page | null = null;
let panelPage: Page | null = null;
let floatProc: ChildProcess | null = null;
let stopping = false;

// Panel asli Windows (WPF lewat PowerShell): tanpa bingkai browser, selalu di atas, bisa digeser.
// Isinya diambil dari /api/view tiap detik. Gagal jalan → jatuh ke jendela popup Chrome.
function openFloatingPanel() {
  if (floatProc) return;
  const script = path.join(ROOT, "panel", "float.ps1");
  const started = Date.now();
  const ps = spawn("powershell", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", script, "-Url", URL_], { windowsHide: true });
  floatProc = ps;
  let err = "";
  ps.stderr?.on("data", (d) => (err += d));
  ps.on("error", () => {});
  ps.on("exit", (code) => {
    floatProc = null;
    if (stopping) return;
    if (code !== 0 && Date.now() - started < 8000) {
      console.log(`Panel mengambang gagal (${err.trim().split(/\r?\n/)[0] || "kode " + code}) → pakai jendela popup`);
      openPopupWindow().catch((e) => console.log(`Jendela panel gagal dibuka: ${e}`));
    } else console.log("Panel ditutup → tekan Enter di sini untuk membukanya lagi");
  });
}

async function openPanelWindow() {
  if (process.platform === "win32" && process.env.PANEL_POPUP !== "1") return openFloatingPanel();
  return openPopupWindow();
}

// Cadangan: popup Chrome kecil (versi lama)
async function openPopupWindow() {
  if (!ctx || !mainPage || (panelPage && !panelPage.isClosed())) return;
  const [popup] = await Promise.all([
    ctx.waitForEvent("page", { timeout: 10_000 }),
    mainPage.evaluate(`window.open(${JSON.stringify(URL_)}, "panelbot", "popup,width=${PANEL_W},height=${PANEL_H}")`),
  ]);
  panelPage = popup;
  try {
    const scr: any = await mainPage.evaluate("({w: screen.availWidth, h: screen.availHeight, l: screen.availLeft || 0, t: screen.availTop || 0})");
    const cdp = await ctx.newCDPSession(popup);
    const { windowId } = (await cdp.send("Browser.getWindowForTarget")) as any;
    await cdp.send("Browser.setWindowBounds", {
      windowId,
      bounds: { left: scr.l + scr.w - PANEL_W - 8, top: scr.t + scr.h - PANEL_H - 8, width: PANEL_W, height: PANEL_H },
    });
    await cdp.detach();
  } catch (e) {
    console.log(`Posisi jendela panel nggak bisa diatur: ${e}`);
  }
  popup.on("close", () => {
    panelPage = null;
    console.log("Jendela panel ditutup → tekan Enter di sini untuk membukanya lagi");
  });
}

async function launchChrome() {
  const b = await openBrowser([`--remote-debugging-port=${CDP_PORT}`]);
  ctx = b.ctx;
  mainPage = b.page;
  ctx.on("close", () => {
    console.log("Chrome bot ditutup → panel berhenti");
    shutdown();
  });
  await mainPage.goto("https://skilling.wadhwanifoundation.org/id/home").catch(() => {});
  await openPanelWindow().catch((e) => console.log(`Jendela panel gagal dibuka: ${e}`));
}

server.on("error", (e: any) => {
  if (e.code === "EADDRINUSE") {
    console.log(`Panel sudah jalan (port ${PORT} dipakai). Tutup jendela "Bot Wadhwani" yang lama dulu.`);
    setTimeout(() => process.exit(1), 500);
  } else throw e;
});

server.listen(PORT, "127.0.0.1", async () => {
  console.log(`Panel bot: ${URL_}`);
  console.log("Jangan tutup jendela ini (menutupnya = bot & panel berhenti). Enter = buka lagi jendela panel.");
  if (process.env.PANEL_NO_CHROME !== "1") await launchChrome();
  else if (process.platform === "win32") openFloatingPanel(); // mode uji: panel saja tanpa Chrome
  process.stdin.on("data", () => { openPanelWindow().catch(() => {}); });
});

function shutdown() {
  stopping = true;
  stopBot();
  if (floatProc?.pid && process.platform === "win32") spawn("taskkill", ["/pid", String(floatProc.pid), "/T", "/F"], { windowsHide: true });
  setTimeout(() => process.exit(0), 300);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
