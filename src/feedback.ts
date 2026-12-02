import type { Frame, Locator, Page } from 'playwright';
import { AiDownError, draftShortAnswer, pickAnswers } from './ai.js';
import { log, sleep } from './log.js';
import { itemDone } from './nav.js';

type Group = { name: string; question: string; labels: string[] };

/**
 * Pertanyaan survei di form: tiap grup radio (atribut `name`) = satu pertanyaan, plus textarea.
 * 231 "Umpan Balik - Profesionalisme" (05.28): skala setuju, nilai 0–10 (ikon wajah), skala efektif, isian
 * → dulu cuma 1 grup yang didukung ("Pilihan survei tidak terbaca sebagai satu grup").
 */
// Fungsi di dalam evaluate TANPA fungsi bernama (const x = () => …): tsx menyisipkan `__name` → "__name is not
// defined" di browser (ketahuan lewat tes regresi; catatan lama di CLAUDE.md). Callback anonim inline aman.
export async function readGroups(form: Locator): Promise<Group[]> {
  return form.evaluate((root) => {
    const byName = new Map<string, HTMLInputElement[]>();
    for (const el of Array.from(root.querySelectorAll<HTMLInputElement>('input[type=radio]'))) {
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      if (!byName.has(el.name)) byName.set(el.name, []);
      byName.get(el.name)!.push(el);
    }
    const out: Group[] = [];
    for (const [name, els] of byName) {
      const labels: string[] = [];
      for (const e of els) {
        const t = e.labels?.[0]?.innerText || e.getAttribute('aria-label') || e.closest('label')?.innerText ||
          e.nextSibling?.textContent || e.parentElement?.innerText || '';
        labels.push(t.replace(/\s+/g, ' ').trim());
      }
      const labelLen = labels.join(' ').length;
      // Wadah terkecil yang memuat SEMUA radio grup ini (+ teks pertanyaan) → pertanyaan = isi wadah tanpa label opsi
      let box: HTMLElement | null = els[0].parentElement;
      while (box && box !== root && !els.every((e) => box!.contains(e))) box = box.parentElement;
      while (box && box !== root && (box.innerText || '').replace(/\s+/g, ' ').trim().length <= labelLen + 5) box = box.parentElement;
      let question = (box?.innerText || '').replace(/\s+/g, ' ').trim();
      for (const l of labels) if (l) question = question.replace(l, ' ');
      out.push({ name, question: question.replace(/\s+/g, ' ').trim().slice(0, 300), labels });
    }
    return out;
  });
}

async function textareaQuestion(t: Locator) {
  return t.evaluate((el) => {
    let box: HTMLElement | null = el.parentElement;
    for (let i = 0; i < 5 && box && (box.innerText || '').trim().length < 10; i++) box = box.parentElement;
    return (box?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  });
}

async function fillForm(frame: Frame, form: Locator) {
  const context = (await form.innerText()).slice(0, 4000);
  const groups = await readGroups(form);
  for (const g of groups) {
    if (g.labels.length < 2 || g.labels.some((l) => !l)) throw new Error(`Opsi pertanyaan "${g.question.slice(0, 60)}" tidak terbaca`);
    const [choice] = await pickAnswers(g.labels, 1, [], [
      'Ini survei umpan balik/pendapat peserta (bukan kuis). Pilih jawaban yang wajar untuk peserta yang merasa terbantu oleh kursus.',
      `Pertanyaan: ${g.question}`,
    ]);
    const radio = form.locator(`input[type=radio][name="${g.name}"]`).nth(choice - 1);
    await radio.check({ force: true }).catch(async () => { await radio.click({ force: true }); });
    log(`[umpan balik] ${g.question.slice(0, 70)} → ${g.labels[choice - 1]}`);
  }
  const areas = form.locator('textarea:visible');
  for (let i = 0; i < await areas.count(); i++) {
    const t = areas.nth(i);
    if ((await t.inputValue().catch(() => '')).trim()) continue;
    const q = await textareaQuestion(t);
    const text = await draftShortAnswer(q, context);
    await t.fill(text);
    log(`[umpan balik] isian "${q.slice(0, 60)}" → ${text.slice(0, 100)}`);
  }
  if (!groups.length && !(await areas.count())) throw new Error('Formulir tanpa pertanyaan yang bisa diisi');
  void frame;
}

export async function runFeedback(page: Page, name: string): Promise<boolean> {
  let opened = false;
  try {
    const until = Date.now() + 30_000;
    while (Date.now() < until) {
      for (const frame of page.frames()) {
        const action = (re: RegExp) => frame.getByRole('button', { name: re }).or(frame.getByRole('link', { name: re }));
        const submit = action(/^serahkan jawaban anda$/i);
        if (await submit.isVisible()) {
          const form = submit.locator('xpath=ancestor::form[1]');
          await fillForm(frame, form);
          await submit.click();
          log('[umpan balik] Jawaban diserahkan');
          for (let i = 0; i < 40; i++) {
            if (await itemDone(page, name)) return true;
            if (!frame.isDetached() && !(await submit.isVisible()) && await frame.getByText(/^(terima kasih|thank you|jawaban anda (?:telah |berhasil )?(?:disimpan|dikirim))/i).first().isVisible()) return true;
            // Isian wajib yang terlewat → Moodle tampilkan pesan error di form
            if (!frame.isDetached() && await frame.getByText(/wajib diisi|required|harus diisi/i).first().isVisible().catch(() => false))
              throw new Error('Ada pertanyaan wajib yang belum terisi (lihat form)');
            await sleep(250);
          }
          await page.reload();
          await page.locator('.toc__children_container').filter({ hasText: name }).locator('.activityCheckIcon').first().waitFor({timeout: 15_000});
          return true;
        }
        const start = action(/^jawablah pertanyaan$/i);
        if (!opened && await start.isVisible()) { await start.click(); opened = true; break; }
      }
      await sleep(300);
    }
    throw new Error('Formulir tidak ditemukan');
  } catch (error) {
    if (error instanceof AiDownError) throw error;
    log(`[umpan balik] ${error instanceof Error ? error.message : error} → berhenti untuk diperiksa`);
    return false;
  }
}
