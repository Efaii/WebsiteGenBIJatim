"use client";

import { useMemo, useState } from "react";
import { KeyRound, ListFilter, Loader2, Power, Search, ShieldAlert, X } from "lucide-react";
import type { CmsOperatorAccount } from "@/lib/services/cms-account.service";
import { ADMIN_ROLE_LABELS } from "../../../nav";
import {
  ADMIN_BADGE,
  BTN_CLEAN_DANGER,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  TABLE_HEAD,
  TABLE_ROW,
} from "../../../ui";
import {
  filterAkun,
  formatTanggal,
  isAkunContoh,
  jenisAkun,
  scopeText,
  sortAkun,
  type AkunFilter,
} from "./akun-tabel";

/*
 * Tabel Akun Operator.
 *
 * Tujuan tampilan ini: terbaca seperti tabel basis data — satu baris satu akun,
 * kolom tetap, tanpa lencana bertumpuk. Tiga keputusan yang membentuknya:
 *
 * 1. Akun contoh (seed pengembangan) DIPISAH dari akun sungguhan, tidak
 *    dicampur dalam satu daftar. Bawaannya disembunyikan, karena di produksi
 *    akun itu hanya derau: semuanya sudah nonaktif dan tidak boleh dipakai.
 * 2. Saring di sisi klien. Daftar akun operator berukuran puluhan, bukan
 *    ribuan, jadi tidak perlu endpoint baru.
 * 3. Status dipecah menjadi dua kolom yang berbeda artinya — "Aktif" (boleh
 *    login) dan "Kredensial" (apakah masih ada password sementara). Dulu
 *    keduanya bertumpuk sebagai lencana sehingga sulit dibaca.
 */

const PERAN_OPTIONS: Array<{ value: AkunFilter["peran"]; label: string }> = [
  { value: "", label: "Semua peran" },
  { value: "ADMIN_GLOBAL", label: "Admin global" },
  { value: "SEKRETARIS_UMUM", label: "Sekretaris umum" },
  { value: "SEKRETARIS_DIVISI", label: "Sekretaris divisi" },
];

const STATUS_OPTIONS: Array<{ value: AkunFilter["status"]; label: string }> = [
  { value: "", label: "Semua status" },
  { value: "ACTIVE", label: "Aktif" },
  { value: "DISABLED", label: "Nonaktif" },
];

const EMPTY_FILTER: AkunFilter = { cari: "", peran: "", status: "" };

const deliveryLabel = (account: CmsOperatorAccount): string => {
  if (!account.credential) return "—";
  if (account.credential.status === "AVAILABLE") return "Siap diserahkan";
  if (account.credential.status === "DISCLOSING") return "Sedang ditampilkan";
  if (account.credential.status === "COMPLETED") return "Sudah diserahkan";
  if (account.credential.status === "EXPIRED") return "Kedaluwarsa";
  return "Dibatalkan";
};

const deliveryTone = (account: CmsOperatorAccount): string => {
  if (!account.credential) return "text-slate-400";
  if (account.credential.status === "AVAILABLE") return "text-amber-700";
  if (account.credential.status === "DISCLOSING") return "text-genbi-blue";
  if (account.credential.status === "COMPLETED") return "text-emerald-700";
  return "text-slate-500";
};

function StatusCell({ account }: { account: CmsOperatorAccount }) {
  return (
    <span className="flex flex-col gap-1">
      <span
        className={`${ADMIN_BADGE} w-fit ${
          account.status === "ACTIVE"
            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
            : "border-slate-200 bg-slate-100 text-slate-600"
        }`}
      >
        {account.status === "ACTIVE" ? "Aktif" : "Nonaktif"}
      </span>
      {account.assignment?.periodLifecycleStatus === "CLOSED" ? (
        <span className="text-[11px] text-slate-500">Periode ditutup</span>
      ) : null}
      {account.status === "ACTIVE" && account.mustChangePassword ? (
        <span className="text-[11px] text-amber-700">Belum ganti password</span>
      ) : null}
    </span>
  );
}

function ActionsCell({
  account,
  resetState,
  busy,
  onReset,
  onToggle,
  onOpenCredential,
}: {
  account: CmsOperatorAccount;
  resetState: { disabled: boolean; reason: string };
  busy: string | null;
  onReset: () => void;
  onToggle: () => void;
  onOpenCredential: () => void;
}) {
  const disclosable =
    account.credential &&
    (account.credential.status === "AVAILABLE" || account.credential.status === "DISCLOSING");
  const disabled = busy !== null;
  return (
    <span className="flex flex-nowrap items-center justify-end gap-1.5">
      {disclosable ? (
        <button
          type="button"
          disabled={disabled}
          onClick={onOpenCredential}
          className={BTN_CLEAN_SMALL}
          title="Buka kredensial sementara"
        >
          <KeyRound className="h-3.5 w-3.5" aria-hidden />
          Kredensial
        </button>
      ) : null}
      <button
        type="button"
        disabled={disabled || resetState.disabled}
        onClick={onReset}
        className={resetState.disabled ? BTN_CLEAN_SMALL : BTN_CLEAN_DANGER}
        title={resetState.reason}
      >
        <KeyRound className="h-3.5 w-3.5" aria-hidden />
        Reset
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={onToggle}
        className={BTN_CLEAN_SMALL}
        title={
          account.status === "ACTIVE"
            ? "Nonaktifkan akun: sesi dicabut dan klaim scope dilepas."
            : "Aktifkan kembali akun; kredensial tidak dibuat ulang."
        }
      >
        {busy === `status:${account.id}` ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        ) : (
          <Power className="h-3.5 w-3.5" aria-hidden />
        )}
        {account.status === "ACTIVE" ? "Nonaktifkan" : "Aktifkan"}
      </button>
    </span>
  );
}

type BarisProps = {
  account: CmsOperatorAccount;
  resetState: { disabled: boolean; reason: string };
  busy: string | null;
  onReset: () => void;
  onToggle: () => void;
  onOpenCredential: () => void;
};

function BarisAkun({ account, ...aksi }: BarisProps) {
  const contoh = isAkunContoh(account.username);
  return (
    <tr className={TABLE_ROW}>
      <td className="px-3 py-2.5 align-top">
        <span className="flex items-center gap-1.5">
          <span className="font-medium text-slate-900">{account.name}</span>
          {contoh ? (
            <span
              className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`}
              title="Akun contoh dari data pengembangan; jangan dipakai di produksi."
            >
              Contoh
            </span>
          ) : null}
        </span>
        <span className="mt-0.5 block font-mono text-[11px] text-slate-500">
          {account.username}
        </span>
      </td>
      <td className="px-3 py-2.5 align-top text-slate-700">{ADMIN_ROLE_LABELS[account.role]}</td>
      <td className="px-3 py-2.5 align-top text-slate-700">{scopeText(account.assignment)}</td>
      <td className="px-3 py-2.5 align-top">
        <StatusCell account={account} />
      </td>
      <td className={`px-3 py-2.5 align-top text-xs ${deliveryTone(account)}`}>
        {deliveryLabel(account)}
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 align-top text-xs text-slate-500">
        {formatTanggal(account.createdAt)}
      </td>
      <td className="px-3 py-2.5 align-top">
        <ActionsCell account={account} {...aksi} />
      </td>
    </tr>
  );
}

export function AkunTabel({
  accounts,
  busy,
  resetStateFor,
  onReset,
  onToggle,
  onOpenCredential,
}: {
  accounts: CmsOperatorAccount[];
  busy: string | null;
  resetStateFor: (account: CmsOperatorAccount) => { disabled: boolean; reason: string };
  onReset: (account: CmsOperatorAccount) => void;
  onToggle: (account: CmsOperatorAccount) => void;
  onOpenCredential: (account: CmsOperatorAccount) => void;
}) {
  const [filter, setFilter] = useState<AkunFilter>(EMPTY_FILTER);
  const [tampilkanContoh, setTampilkanContoh] = useState(false);

  const produksi = useMemo(
    () => accounts.filter((item) => jenisAkun(item.username) === "PRODUKSI"),
    [accounts],
  );
  const contoh = useMemo(
    () => accounts.filter((item) => jenisAkun(item.username) === "CONTOH"),
    [accounts],
  );

  const produksiTersaring = useMemo(() => sortAkun(filterAkun(produksi, filter)), [produksi, filter]);
  const contohTersaring = useMemo(() => sortAkun(filterAkun(contoh, filter)), [contoh, filter]);

  const adaFilter = Boolean(filter.cari.trim() || filter.peran || filter.status);
  const baris = tampilkanContoh ? [...produksiTersaring, ...contohTersaring] : produksiTersaring;

  const ubah = <K extends keyof AkunFilter>(kunci: K, nilai: AkunFilter[K]) =>
    setFilter((prev) => ({ ...prev, [kunci]: nilai }));

  return (
    <div className="space-y-3">
      <section className={`${SURFACE} p-3`}>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] xl:items-end">
          <div>
            <label className={LABEL_CLEAN} htmlFor="akun-cari">
              Cari
            </label>
            <div className="relative mt-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden
              />
              <input
                id="akun-cari"
                type="search"
                value={filter.cari}
                onChange={(event) => ubah("cari", event.target.value)}
                placeholder="Nama, username, komisariat, atau divisi"
                className={`${FIELD_CLEAN} pl-8`}
              />
            </div>
          </div>
          <div>
            <label className={LABEL_CLEAN} htmlFor="akun-peran">
              Peran
            </label>
            <select
              id="akun-peran"
              value={filter.peran}
              onChange={(event) => ubah("peran", event.target.value as AkunFilter["peran"])}
              className={`${FIELD_CLEAN} mt-1`}
            >
              {PERAN_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLEAN} htmlFor="akun-status">
              Status
            </label>
            <select
              id="akun-status"
              value={filter.status}
              onChange={(event) => ubah("status", event.target.value as AkunFilter["status"])}
              className={`${FIELD_CLEAN} mt-1`}
            >
              {STATUS_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => setFilter(EMPTY_FILTER)}
            disabled={!adaFilter}
            className={BTN_CLEAN_SMALL}
          >
            <X className="h-3.5 w-3.5" aria-hidden />
            Bersihkan
          </button>
        </div>
      </section>

      {contoh.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-amber-200 bg-amber-50/70 px-3 py-2">
          <p className="flex items-start gap-2 text-xs leading-relaxed text-amber-900">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              {contoh.length} akun contoh dari data pengembangan terpisah dari daftar di bawah dan
              bawaannya disembunyikan. Akun ini tidak boleh dipakai di produksi. Di database
              produksi akun contoh sudah dihapus; penanda ini muncul lagi hanya bila data
              pengembangan terimpor ulang.
            </span>
          </p>
          <button
            type="button"
            onClick={() => setTampilkanContoh((prev) => !prev)}
            className={BTN_CLEAN_SMALL}
            aria-pressed={tampilkanContoh}
          >
            {tampilkanContoh ? "Sembunyikan akun contoh" : "Tampilkan akun contoh"}
          </button>
        </div>
      ) : null}

      <div className={`${SURFACE} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-genbi-line px-3 py-2">
          <p className="text-xs text-slate-500">
            {baris.length === accounts.length
              ? `${baris.length} akun`
              : `${baris.length} dari ${accounts.length} akun`}
            {adaFilter ? " cocok dengan filter" : ""}
            {contoh.length > 0 && !tampilkanContoh
              ? ` · ${contoh.length} akun contoh disembunyikan`
              : ""}
          </p>
        </div>

        {baris.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-12 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-genbi-light text-genbi-blue">
              <ListFilter className="h-5 w-5" aria-hidden />
            </span>
            <p className="mt-3 text-sm font-semibold text-slate-900">
              {accounts.length === 0 ? "Belum ada akun operator" : "Tidak ada akun yang cocok"}
            </p>
            <p className="mt-1 max-w-md text-sm text-slate-500">
              {accounts.length === 0
                ? "Mulai dengan membuat akun Sekretaris umum untuk periode yang sedang disiapkan."
                : "Ubah kata kunci atau bersihkan filter yang aktif."}
            </p>
            {adaFilter ? (
              <button
                type="button"
                onClick={() => setFilter(EMPTY_FILTER)}
                className={`${BTN_CLEAN_SMALL} mt-3`}
              >
                Bersihkan filter
              </button>
            ) : null}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-left text-sm">
              <thead className={TABLE_HEAD}>
                <tr>
                  <th className="px-3 py-2 font-semibold">Akun</th>
                  <th className="px-3 py-2 font-semibold">Peran</th>
                  <th className="px-3 py-2 font-semibold">Scope</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Kredensial</th>
                  <th className="px-3 py-2 font-semibold">Dibuat</th>
                  <th className="px-3 py-2 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-genbi-line">
                {baris.map((account) => (
                  <BarisAkun
                    key={account.id}
                    account={account}
                    resetState={resetStateFor(account)}
                    busy={busy}
                    onReset={() => onReset(account)}
                    onToggle={() => onToggle(account)}
                    onOpenCredential={() => onOpenCredential(account)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
