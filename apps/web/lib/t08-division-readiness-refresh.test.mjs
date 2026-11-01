import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

/*
 * Regresi D-1 (#138 / #143): kartu kesiapan Divisi di halaman Kepengurusan
 * pernah menampilkan "0 pengajuan menunggu keputusan" tepat setelah Sekretaris
 * umum mengirim enam pengajuan, karena panel pengajuan memperbarui daftarnya
 * sendiri sementara kartu kesiapan tidak pernah dimuat ulang.
 *
 * Dua sisi harus ada bersamaan: pengirim sinyal (panel pengajuan) dan pendengar
 * yang benar-benar memuat ulang data (kartu kesiapan). Menguji salah satunya
 * saja akan lulus meski fitur ini mati.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

const panel = read('../app/admin/(protected)/kepengurusan/AccountRequestPanel.tsx');
const manager = read('../app/admin/(protected)/kepengurusan/DivisionManager.tsx');
const signal = read('../app/admin/(protected)/kepengurusan/division-readiness-signal.ts');

test('panel pengajuan memberi tahu setelah pengajuan berhasil dikirim', () => {
  assert.match(panel, /notifyDivisionReadinessChanged\(\)/, 'panel harus memberi tahu perubahan kesiapan');
  const noticeIndex = panel.indexOf('menunggu keputusan Admin Global');
  const notifyIndex = panel.indexOf('notifyDivisionReadinessChanged()');
  assert.ok(noticeIndex > -1 && notifyIndex > noticeIndex, 'pemberitahuan harus berada di jalur sukses, setelah notice pengajuan');
});

test('kartu kesiapan memuat ulang saat diberi tahu', () => {
  assert.match(manager, /subscribeDivisionReadiness\(\(\) => void load\(\)\)/, 'kartu kesiapan harus memuat ulang data, bukan sekadar berlangganan');
});

test('sinyal tidak menyimpan keadaan dan dapat dilepas', () => {
  assert.match(signal, /export const subscribeDivisionReadiness/, 'sinyal harus menyediakan langganan');
  assert.match(signal, /export const notifyDivisionReadinessChanged/, 'sinyal harus menyediakan pemberitahuan');
  assert.match(signal, /listeners\.delete\(listener\)/, 'langganan harus dapat dilepas saat komponen dibongkar');
});
