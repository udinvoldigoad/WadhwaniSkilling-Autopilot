import type { Page } from 'playwright';
import { lessonURL } from './session.js';
import { log } from './log.js';

// Periksa daftar kursus di tab sementara sehingga posisi asal tetap tersedia jika ambigu.
export async function nextModule(page: Page): Promise<boolean> {
  const lesson = lessonURL(page.url());
  if (!lesson) return false;
  const course = lesson.split('/course-lesson/')[0];
  const catalog = await page.context().newPage();
  const no = (why: string) => { log(`[modul] gagal cari modul berikutnya: ${why}`); return false; };
  try {
    await catalog.goto(course);
    const modules = catalog.locator('button.accordion-trigger:visible');
    await modules.first().waitFor({timeout: 8000});
    // Teks Inggris = perkiraan (belum di-recon); nggak cocok → alasan + teks aslinya tercatat di log
    const progress = /(\d+)\s*\/\s*(\d+)\s*(?:Pelajaran\s+(?:yang\s+)?Telah Diselesaikan|Lessons?\s+(?:Have Been\s+)?Completed)/i;
    const titles = await modules.allInnerTexts();
    let current = -1;
    for (const [i, text] of titles.entries()) {
      const title = text.replace(progress, '').trim();
      if (title && await page.getByText(title, {exact:true}).and(page.locator(':visible')).count()) {
        if (current !== -1) return no(`judul modul cocok lebih dari satu (${title})`);
        current = i;
      }
    }
    if (current < 0) return no(`judul modul nggak ada di halaman pelajaran (${titles.length} modul di daftar)`);
    for (let i = current; i < titles.length; i++) {
      const m = titles[i].match(progress);
      if (!m || +m[2] <= 0 || +m[1] > +m[2]) return no(`progres nggak kebaca: ${titles[i].replace(/\s+/g, ' ').slice(0, 100)}`);
      if (+m[1] === +m[2]) continue;
      if (i === current) return no(`modul ini belum selesai: ${titles[i].replace(/\s+/g, ' ').slice(0, 100)}`);
      const trigger = modules.nth(i), id = await trigger.getAttribute('aria-controls');
      if (!id) return no('accordion tanpa aria-controls');
      if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
      const panel = catalog.locator(`[id=${JSON.stringify(id)}]`);
      const links = panel.locator('a[href*="/course-lesson/"]:visible');
      await links.first().waitFor({timeout:5000});
      for (const link of await links.all()) {
        const row = link.locator('xpath=ancestor-or-self::*[self::li or contains(@class,"toc__children_container")][1]');
        if (await row.locator('.activityCheckIcon').count() || await link.locator('.activityCheckIcon').count()) continue;
        const target = lessonURL(await link.evaluate(a => (a as HTMLAnchorElement).href));
        if (!target?.startsWith(course + '/course-lesson/') || target === lesson) return no('tautan pelajaran nggak valid');
        await page.goto(target);
        if (lessonURL(page.url()) !== target) return no('halaman tujuan nggak terbuka');
        log(`[modul] Buka ${titles[i].replace(progress,'').trim()}`);
        return true;
      }
      return no('nggak ada pelajaran yang belum selesai di modul berikutnya');
    }
    return no('semua modul sesudahnya sudah selesai');
  } catch (e) { return no(String(e).split('\n')[0].slice(0, 150)); } finally { await catalog.close(); }
}
