import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { runAssessment } from '../src/quiz.ts';
import { alignedGroup, answerPikirkan, questionKey, quotedOptions, visibleItems } from '../src/scorm.ts';
import { Narration } from '../src/narration.ts';
import { dropdownAnswer, keyAnswer, parseKatalog, parseStatements, sameLesson } from '../src/answer-key.ts';
import { openNextScormItem, redoActiveItem } from '../src/nav.ts';
import { readGroups } from '../src/feedback.ts';
import * as panelSum from '../src/panel-summary.ts';
import { runCollaboration } from '../src/collaboration.ts';
import { refreshAndOpenPost } from '../src/post.ts';
import { nextModule } from '../src/modules.ts';
import { lessonURL } from '../src/session.ts';
import { getAiConfig, PanelConfigError, saveAiConfig } from '../src/panel-config.ts';

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

test('pengaturan AI mempertahankan API key kosong, menyembunyikan key, dan mendukung penghapusan', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wadhwani-panel-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.env');
  writeFileSync(file, 'OTHER_SETTING=keep\r\nAI_BASE_URL=http://localhost:20128/v1\r\nAI_API_KEY="existing-secret"\r\nAI_MODEL=model-one\r\n');

  const initial = getAiConfig(file);
  assert.equal(initial.ready, true);
  assert.equal('apiKey' in initial, false);

  const updated = saveAiConfig(file, {
    baseUrl: 'http://localhost:20128/v1',
    model: 'model-two',
    visionModel: 'vision-one',
    apiKey: '',
    clearApiKey: false,
  });
  assert.equal(updated.hasApiKey, true);
  assert.equal(updated.model, 'model-two');
  assert.match(readFileSync(file, 'utf8'), /OTHER_SETTING=keep\r\n/);
  assert.match(readFileSync(file, 'utf8'), /AI_API_KEY="existing-secret"/);

  const rotated = saveAiConfig(file, {
    baseUrl: 'http://localhost:20128/v1',
    model: 'model-two',
    visionModel: 'vision-one',
    apiKey: 'replacement-secret',
    clearApiKey: false,
  });
  assert.equal(rotated.hasApiKey, true);
  assert.equal(JSON.stringify(rotated).includes('replacement-secret'), false);
  assert.match(readFileSync(file, 'utf8'), /AI_API_KEY="replacement-secret"/);

  const removed = saveAiConfig(file, {
    baseUrl: 'https://router.example/v1',
    model: 'model-two',
    visionModel: '',
    apiKey: '',
    clearApiKey: true,
  });
  assert.equal(removed.hasApiKey, false);
  assert.equal(removed.ready, false);
});

test('pengaturan AI menolak endpoint invalid tanpa mengubah file', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wadhwani-panel-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.env');
  writeFileSync(file, 'AI_MODEL=model-one\nAI_API_KEY=existing-secret\n');
  const before = readFileSync(file, 'utf8');

  assert.throws(() => saveAiConfig(file, {
    baseUrl: 'javascript:alert(1)',
    model: 'model-two',
    visionModel: '',
    apiKey: '',
    clearApiKey: false,
  }), PanelConfigError);
  assert.equal(readFileSync(file, 'utf8'), before);
});

async function fixture(t, html) {
  const ctx = await browser.newContext();
  t.after(() => ctx.close());
  await ctx.route('**/*', r => r.fulfill({contentType:'text/html',body:html(new URL(r.request().url()).pathname)}));
  return ctx.newPage();
}
test('resume dari 6 memeriksa radio sungguhan dari soal 1', async t => {
  const p = await fixture(t, path => {
    const n = Number(path.slice(1));
    return '<h1>Modul Penilaian</h1>' + (!n ? '<a href=/6>Lanjutkan pengerjaan kuis yang terakhir</a>' : n === 3 ? '<button>Finish review</button>' : `<a href=/1>1</a><div class=que><span class=qno>${n}</span><p class=qtext>Contoh ${n}?</p><input type=radio name=a value=-1 checked hidden><label><input type=radio name=a>AA</label><label><input type=radio name=a id=b>BB</label></div><button onclick="if(b.checked) location.href='/${n+1}'">Halaman selanjutnya</button>`);
  });
  await p.goto('https://fixture.test/');
  const prompts = [];
  assert.equal(await runAssessment(p, async (_a,_n,_v,c) => { prompts.push(...c); return [2]; }), true);
  assert.deepEqual(prompts,['Contoh 1?','Contoh 2?']);
});
test('pilih konsep, jawab pertanyaan (4 mark), kirim, lihat hasil', async t => {
  const p = await fixture(t, () => `<main><span>Keluar dari latihan</span><section><p>Pilih satu konsep yang Anda gunakan</p><div><button onclick="box.hidden=false">Memahami konflik</button><button>Tenang</button></div></section><div id=box hidden><p>Bagaimana caranya? (4 mark)</p><textarea></textarea><button onclick="if(document.querySelector('textarea').value==='Draf')document.querySelector('main').innerHTML='<p>Skor Anda</p><p>Klik panah kanan di bawah untuk melanjutkan</p>'">Kirim</button></div></main>`);
  await p.goto('https://fixture.test/');
  let prompt;
  assert.equal(await runCollaboration(p,'Berkolaborasi',async q => { prompt=q; return 'Draf'; }, async () => 'instruksi tiruan'),true);
  assert.match(prompt,/Memahami konflik[\s\S]*4 mark/);
});
test('refleksi berupa perintah tanpa tanda tanya tetap dijawab', async t => {
  const p = await fixture(t, () => `<main><span>Keluar dari latihan</span><p>Jelaskan bagaimana Anda sebagai <strong>Desainer</strong> mengembangkan solusi inovatif.</p><textarea></textarea><button onclick="if(document.querySelector('textarea').value==='Draf')document.querySelector('main').innerHTML='<p>Skor Anda</p><p>Klik panah kanan di bawah untuk melanjutkan</p>'">Kirim</button></main>`);
  await p.goto('https://fixture.test/');
  let task;
  assert.equal(await runCollaboration(p,'Berkolaborasi',async (q, t) => { assert.match(q,/Desainer/); task = t; return 'Draf'; }, async () => 'instruksi tiruan'),true);
  assert.match(task, /Isi layar \(dari screenshot\):\ninstruksi tiruan/);
  assert.match(task, /Teks halaman aktivitas/);
});
test('pertanyaan lanjutan Bagaimana dengan titik dibaca setelah jawaban pertama', async t => {
  const p = await fixture(t, () => `<main><span>Keluar dari latihan</span><section id=history><p>Jelaskan bagaimana Anda sebagai Desainer mengembangkan solusi inovatif.</p></section><textarea></textarea><button>Kirim</button></main>`);
  await p.goto('https://fixture.test/');
  await p.evaluate(() => {
    let sent = 0;
    document.querySelector('button').onclick = () => {
      const box = document.querySelector('textarea');
      if (!box.value) return;
      if (++sent === 1) {
        document.querySelector('section').insertAdjacentHTML('beforeend','<p>Sebagai Desainer, saya membuat prototipe.</p><p>Bagaimana pemikiran desain yang Anda terapkan dalam aktivitas ini terkait dengan konsep pemikiran desain yang dipelajari dalam pelajaran.</p>');
        box.value = '';
      } else document.querySelector('main').innerHTML = '<p>Skor Anda</p><p>Klik panah kanan di bawah untuk melanjutkan</p>';
    };
  });
  const prompts = [];
  assert.equal(await runCollaboration(p,'Berkolaborasi', async q => { prompts.push(q); return 'Draf '+prompts.length; }, async () => 'instruksi tiruan'), true);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /^Bagaimana.*pelajaran\.$/);
});
test('centang baru setelah tepat satu refresh lalu buka Pasca kelas', async t => {
  let loads=0;
  const p = await fixture(t, () => `<button class=accordion-trigger>Di kelas ${loads++ ? '1':'0'}/1 Selesai</button><button class=accordion-trigger aria-expanded=false onclick="this.setAttribute('aria-expanded','true')">Pasca kelas</button>`);
  await p.goto('https://fixture.test/');
  assert.equal(await refreshAndOpenPost(p,'Berkolaborasi'),true);
  assert.equal(loads,2);
  assert.equal(await p.getByText('Pasca kelas').getAttribute('aria-expanded'),'true');
});
for (const done of [false,true]) test(`fallback daftar kursus: modul saat ini selesai=${done}`, async t => {
  const base='https://skilling.wadhwanifoundation.org/id/courses/test';
  const p = await fixture(t, path => path.endsWith('/test') ? `<button class=accordion-trigger>Modul A\n${done?1:0}/1 Pelajaran Telah Diselesaikan</button><button class=accordion-trigger aria-controls=b aria-expanded=false onclick="b.hidden=false">Modul B\n0/1 Pelajaran Telah Diselesaikan</button><div id=b hidden><a href="${base}/course-lesson/2/20">Pelajaran B</a></div>` : '<h2>Modul A</h2>');
  await p.goto(base+'/course-lesson/1/10');
  assert.equal(await nextModule(p),done);
  assert.equal(p.url(),base+(done?'/course-lesson/2/20':'/course-lesson/1/10'));
});

test('soal Lakukan/Jangan Lakukan: opsi dari tanda kutip, tiap pernyataan = soal berbeda (198 Pikirkan 1)', () => {
  const instr = ['Silahkan klik ikon audio untuk mendengarkan opsi. Pilih opsi yang tepat dan klik Kirim.',
    'Reviu setiap pernyataan dan identifikasi pernyataan mana yang ‘Lakukan’ (harus diikuti) atau ‘Jangan Lakukan’ (tidak seharusnya diikuti).'];
  assert.deepEqual([...quotedOptions(instr)], ['lakukan', 'jangan lakukan']);
  const slide = s => ['Lakukan', 'Jangan Lakukan', 'PIKIRKAN', 'Kirim', ...instr, s];
  const k1 = questionKey(slide('Anda harus belajar untuk tetap positif dan terorganisir.'));
  const k2 = questionKey(slide('Anda harus memiliki rencana yang jelas untuk mencapai tujuan yang ditentukan.'));
  assert.notEqual(k1, k2);
  // feedback yang muncul setelah Kirim nggak mengubah kunci
  assert.equal(questionKey([...slide('Anda harus belajar untuk tetap positif dan terorganisir.'), 'Lanjutkan']), k1);
  // soal biasa tanpa opsi dalam kutip: kunci lama (3 teks pertama)
  assert.equal(questionKey(['Apa itu A?', 'Opsi satu', 'Opsi dua', 'Teks feedback']), 'Apa itu A?|Opsi satu|Opsi dua');
  // 235 Pikirkan 2: opsi & instruksi sama, skenario beda → kunci beda; feedback setelah Kirim nggak ngubah kunci
  const sc = s => ['Pelanggan Saat Ini', 'Pelanggan Lama', 'Pelanggan Potensial', 'Pilih opsi yang tepat dan klik Kirim.', s];
  const salon = 'Sebuah salon rambut baru telah dibuka di kota. Saat pameran tahunan di kota tersebut, mereka membagikan brosur.';
  const kris = 'Kris dan Omar bertemu setelah sekian lama. Selama percakapan mereka, Omar bertanya apakah Kris masih mengunjungi toko.';
  assert.notEqual(questionKey(sc(salon)), questionKey(sc(kris)));
  assert.equal(questionKey([...sc(salon), 'Benar! Mereka adalah pelanggan potensial karena belum pernah membeli apa pun di salon ini.']), questionKey(sc(salon)));
  // 243 Pikirkan 2: pengantar panjang yang sama di depan, skenario beda di belakang → kunci tetap beda
  const intro = 'Berikut adalah beberapa skenario kantor yang mengikuti pola pikir yang berfokus pada pelanggan. Bacalah skenario ini.';
  const sk = s => [intro, 'Membangun hubungan yang kuat dengan pelanggan', 'Menunjukkan empati kepada pelanggan', s];
  assert.notEqual(questionKey(sk('Skenario 2 Karyawan: Terima kasih atas pembelian Anda. Silakan datang lagi. Pelanggan: Tentu saja.')),
    questionKey(sk('Skenario 3 Karyawan 1: Masukan pelanggan mengatakan bahwa mereka mengalami kesulitan menavigasi situs web.')));
});

test('opsi = teks dengan tepi kiri sejajar; label gambar "Kode Etik" dibuang (210 Pikirkan 2)', async t => {
  const p = await browser.newPage();
  t.after(() => p.close());
  const box = (txt, x, y, w) => `<div data-acc-text="${txt}" style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:40px">${txt}</div>`;
  await p.setContent(
    box('Tindakan apa yang mungkin diambil oleh perusahaan jika karyawan meminta dan menerima suap?', 40, 120, 900) +
    // lebar elemen teks ikut panjang tulisan (seperti di halaman asli)
    box('Pemutusan hubungan kerja', 90, 180, 240) + box('Mengeluarkan surat peringatan', 92, 240, 290) +
    box('Teguran', 90, 300, 80) + box('Tindakan Hukum', 91, 360, 150) + box('Kode Etik', 760, 190, 100));
  const items = await Promise.all((await p.$$('div[data-acc-text]')).map(async el => ({ text: await el.getAttribute('data-acc-text'), el })));
  assert.deepEqual((await alignedGroup(items, 1)).map(i => i.text),
    ['Pemutusan hubungan kerja', 'Mengeluarkan surat peringatan', 'Teguran', 'Tindakan Hukum']);
  // cuma 2 opsi sejajar (< 3) → nggak dipakai, cara lama
  assert.deepEqual(await alignedGroup(items.slice(0, 3), 1), []);
});

test('kunci jawaban: semua opsi harus tampil, bentrok → AI, pernyataan Lakukan/Jangan', () => {
  const md = `# Katalog\n\n## Materi A\n\n### slide S1 (Pick One)\nInstruksi: Pilih opsi yang tepat dan klik Kirim.\nSoal: Apa yang sebaiknya dilakukan Lina?\nJenis: multiplechoice (FreeFormPickOne)\n  [salah] Pulang lebih awal tanpa kabar.\n  [BENAR] Tetap bekerja sampai target tercapai.\n\n` +
    `## Materi B\n\n### slide S2 (Pick Many)\nJenis: multipleresponse (FreeFormPickMany)\n  [BENAR] Opsi satu yang benar\n  [salah] Opsi dua yang salah\n  [BENAR] Opsi tiga yang benar\n\n` +
    `### slide S3 (Pick One)\nJenis: multiplechoice (FreeFormPickOne)\n  [BENAR] Lakukan\n  [salah] Jangan Lakukan\n`;
  const entries = parseKatalog(md);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].course, 'Materi A');
  const statements = parseStatements(`- Materi C / S9: Anda dapat mengabaikan tenggat jika sibuk. | Penjelasan. => Don't\n`);
  const key = { entries, statements };
  // urutan di layar beda dari katalog, plus teks lain
  assert.deepEqual(keyAnswer(['Pilih opsi yang tepat dan klik Kirim.', 'Tetap bekerja sampai target tercapai', 'Pulang lebih awal tanpa kabar'], [], key), [2]);
  assert.deepEqual(keyAnswer(['Opsi tiga yang benar', 'Opsi dua yang salah', 'Opsi satu yang benar'], [], key), [1, 3]);
  // opsi entri nggak lengkap di layar → nggak dipakai
  assert.equal(keyAnswer(['Tetap bekerja sampai target tercapai', 'Opsi lain sama sekali'], [], key), null);
  // jawaban kunci sudah pernah salah di slide ini → AI
  assert.equal(keyAnswer(['Tetap bekerja sampai target tercapai', 'Pulang lebih awal tanpa kabar'], [['Tetap bekerja sampai target tercapai']], key), null);
  // id sama, jawaban beda (seperti 6PeLHdl6JUz) → bentrok → AI
  const clash = { entries: [entries[0], { ...entries[0], options: entries[0].options.map(o => ({ ...o, ok: !o.ok })) }], statements: [] };
  assert.equal(keyAnswer(['Tetap bekerja sampai target tercapai', 'Pulang lebih awal tanpa kabar', 'Apa yang sebaiknya dilakukan Lina?'], [], clash), null);
  // Lakukan / Jangan: dari pernyataan, bukan dari entri katalog "Lakukan/Jangan Lakukan"
  assert.deepEqual(keyAnswer(['Lakukan', 'Jangan Lakukan', 'Reviu setiap pernyataan …', 'Anda dapat mengabaikan tenggat jika sibuk.'], [], key), [2]);
  assert.equal(keyAnswer(['Lakukan', 'Jangan Lakukan', 'Pernyataan yang nggak ada di kunci.'], [], key), null);
});

test('kunci: bentrok antar materi diselesaikan judul pelajaran; hasil teramati ✅ menang, ❌ dihindari', () => {
  const opt = (ok) => [{ text: 'Tetap bekerja setelah sif selesai', ok }, { text: 'Pulang dan bilang target sudah tercapai', ok: !ok }];
  const key = { statements: [], entries: [
    { id: 'X', course: 'Menjaga Kualitas Kinerja Pekerjaan - Melakukan', type: 'multiplechoice', question: '', options: opt(true) },
    { id: 'X', course: 'Memahami Kesalahan dan Dampaknya', type: 'multiplechoice', question: '', options: opt(false) },
  ] };
  const screen = ['Pulang dan bilang target sudah tercapai', 'Tetap bekerja setelah sif selesai'];
  assert.equal(keyAnswer(screen, [], key, '', []), null); // tanpa judul → bentrok → AI
  assert.deepEqual(keyAnswer(screen, [], key, 'Menjaga Kualitas Kinerja Pekerjaan', []), [2]);
  assert.deepEqual(keyAnswer(screen, [], key, 'Memahami Kesalahan dan Dampaknya', []), [1]);
  // hasil teramati di pelajaran ini menang atas katalog
  const seenList = [{ lesson: 'Memahami Kesalahan dan Dampaknya', options: screen, correct: ['Tetap bekerja setelah sif selesai'], wrong: [], at: '' }];
  assert.deepEqual(keyAnswer(screen, [], key, 'Memahami Kesalahan dan Dampaknya', seenList), [2]);
  // di pelajaran lain hasil teramati itu nggak dipakai
  assert.deepEqual(keyAnswer(screen, [], key, 'Menjaga Kualitas Kinerja Pekerjaan', seenList), [2]);
  assert.ok(sameLesson('Strategi Menjaga Kualitas - Melakukan', 'Strategi Menjaga Kualitas'));
});

test('ulangi aktivitas yang terbuka: cuma item aktif, sekali, walau tercentang', async t => {
  const item = (name, { done = false, active = false } = {}) =>
    `<div class="toc__children_container${active ? ' toc__is_active' : ''}"><div class="toc-act-container" onclick="window.opened.push('${name}')">` +
    `<div class="activity-name-icon"><img class="no-js-ScormIcon"></div><div class="activity-name-section"><p>${name}</p></div>` +
    `${done ? '<img class="activityCheckIcon">' : ''}</div></div>`;
  const p = await fixture(t, () => `<script>window.opened=[]</script>` +
    item('Pikirkan 1', { done: true }) + item('Pikirkan 2', { done: true, active: true }) + item('Praktikkan', { done: true }));
  await p.goto('https://fixture.test/id/courses/x/course-lesson/214/1');
  assert.equal(await redoActiveItem(p), 'Pikirkan 2');
  const first = await openNextScormItem(p, new Set());
  assert.deepEqual([first?.name, first?.redo], ['Pikirkan 2', true]);
  // sekali saja: scan berikutnya semua tercentang → nggak ada yang dibuka lagi
  assert.equal(await openNextScormItem(p, new Set()), null);
  assert.deepEqual(await p.evaluate('window.opened'), ['Pikirkan 2']);
});

test('sidebar: bagian diproses berurutan & item terkunci (klik nggak aktif) dilewati', async t => {
  // Klik item → jadi aktif, kecuali yang "locked" (aktif tetap item sebelumnya, seperti 214 05.02)
  const item = (name, { done = false, active = false, locked = false } = {}) =>
    `<div class="toc__children_container${active ? ' toc__is_active' : ''}"><div class="toc-act-container" onclick="window.opened.push('${name}');${locked ? '' : `document.querySelectorAll('.toc__children_container').forEach(e=>e.classList.remove('toc__is_active'));this.parentElement.classList.add('toc__is_active');history.pushState({},'','/id/courses/x/course-lesson/214/'+'${name}'.length)`}">` +
    `<div class="activity-name-icon"><img class="no-js-ScormIcon"></div><div class="activity-name-section"><p>${name}</p></div>` +
    `${done ? '<img class="activityCheckIcon">' : ''}</div></div>`;
  const section = (label, open, body) =>
    `<button class="accordion-trigger" aria-expanded="${open}" onclick="const o=this.getAttribute('aria-expanded')!=='true';this.setAttribute('aria-expanded',o);this.nextElementSibling.style.display=o?'block':'none'">${label} 0/2 Selesai</button>` +
    `<div style="display:${open ? 'block' : 'none'}">${body}</div>`;
  const p = await fixture(t, () => `<script>window.opened=[]</script>` +
    section('Pra-Kelas', false, item('Pikirkan 1', { done: true, active: true }) + item('Pikirkan 2')) +
    section('Pasca kelas', true, item('Pelajari lebih lanjut', { locked: true })));
  await p.goto('https://fixture.test/id/courses/x/course-lesson/214/1');
  const skip = new Set();
  // Pasca kelas yang terbuka, tapi Pikirkan 2 (Pra-Kelas) duluan
  assert.equal((await openNextScormItem(p, skip))?.name, 'Pikirkan 2');
  await p.evaluate(`document.querySelectorAll('.toc__children_container')[1].querySelector('.toc-act-container').insertAdjacentHTML('beforeend','<img class="activityCheckIcon">')`);
  // Item terkunci: diklik 2×, yang aktif tetap Pikirkan 2 → dilewati, bukan dikerjakan atas nama yang salah
  assert.equal(await openNextScormItem(p, skip), null);
  assert.ok(skip.has('Pelajari lebih lanjut'));
  assert.deepEqual(await p.evaluate('window.opened'), ['Pikirkan 2', 'Pelajari lebih lanjut', 'Pelajari lebih lanjut']);
});

test('umpan balik: tiap grup radio = satu pertanyaan (231 Umpan Balik - Profesionalisme)', async t => {
  const p = await browser.newPage();
  t.after(() => p.close());
  const radios = (name, labels) => labels.map((l, i) => `<label><input type="radio" name="${name}" value="${i}"> ${l}</label>`).join(' ');
  await p.setContent(`<form>
    <div class="fitem"><div>(c008) 1. Setelah menyelesaikan materi Profesionalisme, saya merasa siap bekerja secara profesional.</div>
      <div>${radios('q1', ['Sangat Tidak Setuju', 'Tidak Setuju', 'Netral', 'Setuju', 'Sangat Setuju'])}</div></div>
    <div class="fitem"><div>(o008) 2. Seberapa besar kemungkinan Anda merekomendasikan Tutor Saya?</div>
      <div>${radios('q2', ['0','1','2','3','4','5','6','7','8','9','10'])}</div></div>
    <div class="fitem"><div>(o009) 3. Seberapa efektif fitur Tutor Saya?</div>
      <div>${radios('q3', ['Luar biasa efektif', 'Sangat efektif', 'Efektif', 'Agak efektif', 'Tidak efektif sama sekali'])}</div></div>
    <div class="fitem"><div>(o010) 4. Berikan contoh bagaimana Tutor Saya membantu Anda?</div><textarea name="q4"></textarea></div>
  </form>`);
  const groups = await readGroups(p.locator('form'));
  assert.equal(groups.length, 3);
  assert.match(groups[0].question, /siap bekerja secara profesional/);
  assert.doesNotMatch(groups[0].question, /Sangat Setuju/);
  assert.deepEqual(groups[1].labels, ['0','1','2','3','4','5','6','7','8','9','10']);
  assert.match(groups[2].question, /Seberapa efektif/);
  assert.equal(groups[2].labels[0], 'Luar biasa efektif');
});

test('panel: masalah yang nggak menghentikan bot jadi daftar, hilang kalau tercentang; tunggu-manual hilang saat jalan lagi', () => {
  panelSum.resetSummary();
  const feed = (...lines) => lines.forEach(l => panelSum.track(`[05.00.00] ${l}`));
  feed('=== Pelajaran (dikerjakan 0/8): 225/174344', 'Buka item: Pikirkan 3', '⚠ Masih belum tercentang: Pikirkan 3, Pikirkan 4 → cek manual');
  assert.equal(panelSum.sum.issues.size, 2);
  assert.equal(panelSum.sum.block, '');                       // bukan kotak "butuh bantuan"
  feed('=== Pelajaran (dikerjakan 1/8): 228/174348', '[centang] Pikirkan 3 tercentang setelah pindah item, 3 detik kemudian');
  assert.deepEqual([...panelSum.sum.issues.values()].map(i => `${i.lesson}|${i.item}`), ['225|Pikirkan 4']);
  assert.deepEqual([panelSum.sum.done, panelSum.sum.max, panelSum.sum.lesson], [1, 8, '228']);
  // dropdown nunggu diisi manual → block; bot lanjut → block hilang
  feed('⚠ Dropdown: opsi daftar nggak kebaca → isi manual di browser, bot nunggu (nggak klik Next)');
  assert.match(panelSum.sum.block, /tarik-turun/);
  feed('Soal sudah dijawab → Next');
  assert.equal(panelSum.sum.block, '');
  // baris diag teknis biasa nggak jadi masalah; diag "url | item | macet" jadi masalah
  feed('[diag] frame Storyline nggak ketemu. Frame: …', '[diag]   (kosong) → {"acc":0}');
  assert.equal(panelSum.sum.issues.size, 1);
  feed('[diag] https://x/course-lesson/228/1 | Praktikkan | SCORM macet → dilewati, cek manual', '[diag] Screenshot: logs\a.png');
  const prak = [...panelSum.sum.issues.values()].find(i => i.item === 'Praktikkan');
  assert.deepEqual([prak.why, prak.shot], ['macet, dilewati', 'logs\a.png']);
  // rekap akhir = sumber paling akurat
  feed('[rekap] terkonfirmasi (5): …', '[rekap] menunggu centang (0): —', '[rekap] perlu bantuan (1): 228 / Praktikkan');
  assert.deepEqual([...panelSum.sum.issues.values()].map(i => i.item), ['Praktikkan']);
  feed('✖ AI nggak bisa terhubung ke http://localhost:20128/v1');
  assert.match(panelSum.sum.fatal, /AI nggak bisa terhubung/);
});

test('dropdown teramati: ✅ dipakai, eliminasi kalau sisa satu, per id situasi (235 Question-N.png)', () => {
  const L = 'Jenis-Jenis Pelanggan I', O = ['Efektif', 'Efisien', 'Ekonomis'];
  const entry = (id, correct, wrong) => ({ lesson: L, options: ['#dropdown', id, ...O], correct, wrong, at: '' });
  const list = [entry('Question-1.png', ['Efektif'], [['Efisien']]), entry('Question-3.png', undefined, [['Ekonomis'], ['Efisien']])];
  assert.deepEqual(dropdownAnswer(L, 'Question-1.png', ['Ekonomis', 'Efisien', 'Efektif'], [], list), ['Efektif']);
  assert.deepEqual(dropdownAnswer(L, 'Question-3.png', O, [], list), ['Efektif']);   // eliminasi
  assert.equal(dropdownAnswer(L, 'Question-2.png', O, [], list), null);              // belum tahu → AI
  assert.deepEqual(dropdownAnswer(L, 'Question-2.png', O, [['Efisien'], ['Efektif']], list), ['Ekonomis']); // salah di run ini
  assert.equal(dropdownAnswer('Pelajaran lain', 'Question-1.png', O, [], list), null);
});

test('hasil teramati per soal: skenario beda dgn opsi sama nggak saling pakai; yang barusan ❌ nggak dipakai lagi', () => {
  const L = 'Jenis-Jenis Pelanggan I', O = ['Pelanggan Saat Ini', 'Pelanggan Lama', 'Pelanggan Potensial'];
  const key = { entries: [], statements: [] };
  const seenList = [{ lesson: L, options: O, qid: 'salon', correct: ['Pelanggan Potensial'], wrong: [], at: '' }];
  assert.deepEqual(keyAnswer(O, [], key, L, seenList, 'salon'), [3]);
  assert.equal(keyAnswer(O, [], key, L, seenList, 'kris'), null);                       // skenario lain → AI
  assert.equal(keyAnswer(O, [['Pelanggan Potensial']], key, L, seenList, 'salon'), null); // barusan salah
  // entri lama tanpa qid nggak dipakai kalau soal sekarang punya qid
  assert.equal(keyAnswer(O, [], key, L, [{ ...seenList[0], qid: undefined }], 'kris'), null);
});

test('alamat pelajaran versi UI Inggris (/en/) tetap dikenali', () => {
  const u = l => `https://skilling.wadhwanifoundation.org/${l}/courses/abc/course-lesson/53/174032`;
  assert.equal(lessonURL(u('id')), u('id'));
  assert.equal(lessonURL(u('en')), u('en'));
  assert.equal(lessonURL('https://contoh.com/en/courses/abc/course-lesson/53/174032'), undefined);
});

test('UI Inggris: bagian "1/1 Completed" dianggap selesai (61, 12.30)', async t => {
  const p = await fixture(t, () => '<button class=accordion-trigger>Di kelas<br>1/1 Completed</button><button class=accordion-trigger aria-expanded=false onclick="this.setAttribute(\'aria-expanded\',\'true\')">Pasca kelas<br>0/2 Completed</button>');
  await p.goto('https://fixture.test/');
  assert.equal(await refreshAndOpenPost(p, 'Berkolaborasi'), true);
});

test('soal Benar/Salah: opsi dikenali, diklik, dan feedback dibedakan dari opsi (61 Pikirkan 2)', async t => {
  const s = 'Komunikasi nonverbal melibatkan sinyal dan pesan yang disampaikan kepada orang lain.';
  const d = (x, a = '') => '<div data-acc-text="' + x + '" ' + a + '>' + x + '</div>';
  const p = await fixture(t, () => d('Pikirkan') + d(s) + d('Pernyataan tersebut Benar atau Salah? Pilih respons yang tepat dan klik Kirim.') +
    '<section id=o hidden>' + d('Benar', 'onclick="window.pick=1"') + d('Salah', 'onclick="window.pick=2"') + '</section>' +
    d('Kirim', 'onclick="fb.hidden=false"') + '<section id=fb hidden>' + d('Salah! Coba pikirkan kembali.') + '</section><script>setTimeout(()=>o.hidden=false,1500)</script>');
  await p.goto('https://fixture.test/');
  const wrong = new Map(), done = new Set(), seen = [];
  await answerPikirkan(p.mainFrame(), await visibleItems(p.mainFrame()), wrong, done, [], async (o) => { seen.push(...o); return [1]; });
  assert.deepEqual(seen, ['Benar', 'Salah']);
  assert.equal(await p.evaluate('window.pick'), 1);
  assert.equal(done.size, 0);
  assert.deepEqual([...wrong.values()], [[['Benar']]]); // feedback "Salah! …" menang, opsi "Benar" bukan feedback
  const k = x => questionKey(['Benar', 'Salah', 'Pernyataan tersebut Benar atau Salah?', x]);
  assert.notEqual(k('Pernyataan A.'), k('Pernyataan B.'));
});

test('narasi: tombol CC & wadah slide bukan subtitle, subtitle nggak berulang (61, 12.28)', async t => {
  const p = await fixture(t, () => '<div class="slide captions-on"><button id=captions class=captions>Show captions (Ctrl+Alt+C)</button><div class="tip caption-tip">Show captions (Ctrl+Alt+C)</div><div data-acc-text=x>Rectangle 1</div><div class=caption id=c>Baris satu.</div></div>');
  await p.goto('https://fixture.test/');
  const n = new Narration(), ctx = [];
  await n.tick(p.mainFrame(), 's');
  for (let i = 0; i < 20; i++) await p.evaluate('document.body.className = "a' + i + '"');
  await p.evaluate('c.textContent = "Baris dua."');
  await n.tick(p.mainFrame(), 's');
  await n.flush(ctx, p.mainFrame());
  assert.deepEqual(ctx, ['[narasi video] Baris satu. Baris dua.']);
});
