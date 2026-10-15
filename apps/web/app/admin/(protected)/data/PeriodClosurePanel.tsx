"use client";

import { useState } from "react";
import { closeCmsPeriod, getCmsPeriodClosureInventory, resolveCmsPeriodWork, type PeriodClosureInventory } from "@/lib/services/cms-master.service";
import { BTN_CLEAN_DANGER, BTN_CLEAN_SECONDARY, FIELD_CLEAN, LABEL_CLEAN, SURFACE_MUTED } from "@/app/admin/ui";

const message = (error: unknown) => {
  const failure = error as { response?: { data?: { error?: { message?: string } } }; message?: string };
  return failure.response?.data?.error?.message ?? failure.message ?? "Permintaan gagal. Muat ulang inventaris sebelum mencoba lagi.";
};

/**
 * Panel penutupan satu Periode.
 *
 * Batas yang disengaja, dan sebabnya:
 * - Inventaris dimuat atas permintaan (bukan otomatis) supaya panel tidak
 *   menahan lock Periode setiap kali daftar master dirender; karena itu keadaan
 *   "belum diperiksa" dibedakan dari "diperiksa dan kosong".
 * - `resolvable` datang dari server (registry resolver), bukan dari daftar
 *   status yang di-hardcode di sini — jenis blocker dari tiket downstream tetap
 *   dapat diselesaikan tanpa mengubah komponen ini.
 * - Tidak ada jalur force-close. Selama `unresolvedCount > 0` tombol penutupan
 *   tetap nonaktif, dan server menolak penutupan yang sama dengan 409.
 */
export function PeriodClosurePanel({ periodId, onChanged }: { periodId: string; onChanged: () => Promise<void> }) {
  const [inventory, setInventory] = useState<PeriodClosureInventory | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [selected, setSelected] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    setBusy(true); setError(null); setConfirming(false);
    try { setInventory(await getCmsPeriodClosureInventory(periodId)); setChecked(true); }
    catch (error) { setInventory(null); setChecked(true); setError(message(error)); }
    finally { setBusy(false); }
  };

  const closed = inventory?.period.lifecycleStatus === "CLOSED";
  // Server-decided: never infer resolvability from a hardcoded status list here.
  const resolvable = inventory?.records.filter(item => item.resolvable) ?? [];
  const unresolvable = (inventory?.records.length ?? 0) - resolvable.length;
  const blockKindsWithoutResolver = (inventory?.items ?? []).filter(item => item.count > 0 && !item.kind);

  const apply = async (resolve: boolean) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      if (resolve) {
        const item = resolvable.find(item => `${item.kind}:${item.id}` === selected);
        if (!item) throw new Error("Pilih satu pekerjaan untuk diselesaikan.");
        await resolveCmsPeriodWork(periodId, { kind: item.kind, id: item.id, reason });
        setNotice("Pekerjaan diarsipkan/dibatalkan secara eksplisit. Data terbit tetap utuh.");
      } else {
        await closeCmsPeriod(periodId, reason);
        setNotice("Periode ditutup. Histori dan Berita tetap dapat diakses.");
      }
      setReason(""); setSelected(""); setConfirming(false);
      setInventory(await getCmsPeriodClosureInventory(periodId));
      setChecked(true);
      await onChanged();
    } catch (error) {
      setError(message(error)); setConfirming(false);
      // An ambiguous failure is not success; require a fresh inventory before retry.
      setInventory(null);
    } finally { setBusy(false); }
  };

  return <section className={`${SURFACE_MUTED} mt-3 space-y-3 p-3`} aria-label="Penutupan periode" aria-busy={busy}>
    <button type="button" disabled={busy} onClick={() => void load()} className={BTN_CLEAN_SECONDARY}>{busy ? "Memuat…" : checked ? "Periksa ulang pekerjaan" : "Periksa pekerjaan & penutupan"}</button>
    {error && <p role="alert" tabIndex={-1} className="text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
    {checked && !inventory && !error && <p className="text-sm text-slate-600">Inventaris tidak tersedia.</p>}
    {inventory && <>
      <p className="text-sm font-semibold">{closed ? "Ditutup · hanya-baca" : "Terbuka"} — {inventory.period.label}</p>
      {inventory.items.length === 0
        ? <p className="text-xs text-slate-600">Tidak ada jenis pekerjaan yang dilaporkan.</p>
        : <ul className="space-y-1 text-xs">{inventory.items.map(item => <li key={item.key}>{item.label}: <strong>{item.count}</strong></li>)}</ul>}
      {inventory.unresolvedCount === 0
        ? <p className="text-xs text-emerald-700">Tidak ada pekerjaan tertunda. Penutupan biasa dapat dilakukan.</p>
        : <p className="text-xs text-amber-800">Ada {inventory.unresolvedCount} pekerjaan tertunda. Penutupan biasa ditolak sampai semuanya diselesaikan atau sengaja ditinggalkan dengan alasan.</p>}
      {blockKindsWithoutResolver.length > 0 && <p className="text-xs text-amber-800">Modul berikut belum menyediakan tindakan penyelesaian di sini: {blockKindsWithoutResolver.map(item => item.label).join(", ")}. Selesaikan dari halaman modul masing-masing; penutupan tetap ditolak sampai bersih.</p>}
      <p className="text-xs text-slate-600">Penutupan mengunci Awardee, Program kerja dan provisioning baru. Tidak menghapus publikasi, mencabut sesi, menonaktifkan akun, atau menghentikan Berita. Kesiapan Divisi dan publikasi terpisah dari status ini.</p>
      {!closed && <>
        {inventory.unresolvedCount > 0 && <>
          <p className="text-xs text-amber-800">Selesaikan pengajuan/review melalui halaman Persetujuan. Draft yang ditinggalkan dapat diarsipkan satu per satu dengan alasan. Membuang batch tidak mengarsipkan Awardee yang sudah dibuatnya; periksa tiap Awardee secara terpisah.</p>
          {inventory.records.length > 0 && <details><summary className="cursor-pointer text-sm">Lihat pekerjaan belum selesai ({inventory.records.length})</summary><ul className="mt-2 space-y-1 text-xs">{inventory.records.map(item => <li key={`${item.kind}:${item.id}`}>{item.label} · {item.kind} · {item.status}{item.resolvable ? "" : " · perlu tindakan di modulnya"}</li>)}</ul></details>}
          {resolvable.length > 0 ? <div>
            <label htmlFor={`resolve-${periodId}`} className={LABEL_CLEAN}>Pekerjaan yang sengaja ditinggalkan</label>
            <select id={`resolve-${periodId}`} className={`${FIELD_CLEAN} w-full`} value={selected} onChange={event => { setSelected(event.target.value); setConfirming(false); }}>
              <option value="">Pilih satu pekerjaan</option>{resolvable.map(item => <option key={`${item.kind}:${item.id}`} value={`${item.kind}:${item.id}`}>{item.label} · {item.kind} · {item.status}</option>)}
            </select>
          </div> : unresolvable > 0 ? <p className="text-xs text-amber-800">Tidak ada pekerjaan yang dapat diarsipkan dari sini; sisanya harus diproses melalui persetujuan biasa atau modulnya.</p> : null}
        </>}
        <div><label htmlFor={`closure-reason-${periodId}`} className={LABEL_CLEAN}>{selected ? "Alasan meninggalkan pekerjaan" : "Alasan penutupan"}</label><textarea id={`closure-reason-${periodId}`} className={`${FIELD_CLEAN} w-full`} maxLength={2000} required value={reason} onChange={event => { setReason(event.target.value); setConfirming(false); }} /></div>
        {confirming ? <div className="space-y-2" role="group" aria-label="Konfirmasi tindakan">
          <p className="text-sm">{selected ? "Arsipkan/batalkan hanya pekerjaan yang dipilih? Histori disimpan; publikasi tidak berubah." : "Tutup periode ini? Tidak ada pembukaan kembali atau jalur koreksi histori biasa."}</p>
          <button type="button" disabled={busy} onClick={() => void apply(Boolean(selected))} className={BTN_CLEAN_DANGER}>Ya, {selected ? "selesaikan pekerjaan" : "tutup periode"}</button>{" "}<button type="button" disabled={busy} onClick={() => setConfirming(false)} className={BTN_CLEAN_SECONDARY}>Batal</button>
        </div> : <button type="button" className={BTN_CLEAN_DANGER} disabled={busy || !reason.trim() || (!selected && inventory.unresolvedCount > 0)} onClick={() => setConfirming(true)}>{selected ? "Arsipkan/batalkan pekerjaan…" : "Tutup periode…"}</button>}
      </>}
    </>}
  </section>;
}
