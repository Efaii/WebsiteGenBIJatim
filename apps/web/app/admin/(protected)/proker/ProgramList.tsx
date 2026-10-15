"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, History, ListFilter, Plus } from "lucide-react";
import {
  cmsProgramScheduleLabel,
  type CmsProgramItem,
} from "@/lib/services/cms-program.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  TABLE_HEAD,
  TABLE_ROW,
} from "../../ui";
import {
  EMPTY_VALUE,
  PROGRAM_EXECUTION_LABEL,
  PROGRAM_STATUS_LABEL,
  programExecutionClass,
  programStatusClass,
} from "./status";

const PER_PAGE_OPTIONS = [5, 10, 15, 20];
const DEFAULT_PER_PAGE = 10;

const PAGE_BUTTON =
  "inline-flex h-8 min-w-8 items-center justify-center rounded-[6px] border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 transition-colors duration-150 hover:border-slate-400 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue/50 disabled:pointer-events-none disabled:opacity-40";

const PAGE_BUTTON_ACTIVE =
  "border-genbi-blue bg-genbi-blue text-white hover:border-genbi-blue hover:bg-genbi-blue hover:text-white";

export type ProgramListVariant = "division" | "cross";

/**
 * Tabel Program Kerja area admin (dua varian).
 *
 * - `division`: riwayat divisi sekretaris (`/admin/proker`), aksi "Kelola".
 * - `cross`: daftar lintas komisariat (`/admin/proker/lintas`), aksi "Detail".
 *
 * Pencarian, filter komisariat/periode/status, dan pagination berjalan di sisi
 * klien atas data yang sudah dimuat (jumlah baris kecil). Status pelaksanaan
 * dan status publikasi selalu ditampilkan sebagai dua kolom terpisah. Di layar
 * sempit tabel diganti daftar kartu supaya informasi tidak terpotong; tabel
 * tetap bisa digeser mendatar di layar sedang.
 */
export function ProgramList({
  programs,
  variant,
}: {
  programs: CmsProgramItem[];
  variant: ProgramListVariant;
}) {
  const [query, setQuery] = useState("");
  const [komisariat, setKomisariat] = useState("");
  const [periode, setPeriode] = useState("");
  const [status, setStatus] = useState("");
  const [pelaksanaan, setPelaksanaan] = useState("");
  const [perPage, setPerPage] = useState(DEFAULT_PER_PAGE);
  const [page, setPage] = useState(1);

  const isCross = variant === "cross";

  const komisariatOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const program of programs) {
      if (program.commissariat) {
        map.set(program.commissariat.slug, program.commissariat.name);
      }
    }
    return [...map.entries()]
      .map(([slug, name]) => ({ slug, name }))
      .sort((left, right) => left.name.localeCompare(right.name, "id"));
  }, [programs]);

  const periodeOptions = useMemo(() => {
    const labels = new Set<string>();
    for (const program of programs) {
      if (komisariat && program.commissariat?.slug !== komisariat) continue;
      if (program.periodLabel) labels.add(program.periodLabel);
    }
    return [...labels].sort((left, right) => left.localeCompare(right, "id"));
  }, [programs, komisariat]);

  const statusOptions = useMemo(() => {
    const values = new Set<string>();
    for (const program of programs) values.add(program.publicationStatus);
    return [...values].sort();
  }, [programs]);

  const pelaksanaanOptions = useMemo(() => {
    const values = new Set<string>();
    for (const program of programs) values.add(program.executionStatus);
    return [...values].sort();
  }, [programs]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return programs.filter((program) => {
      if (komisariat && program.commissariat?.slug !== komisariat) return false;
      if (periode && program.periodLabel !== periode) return false;
      if (status && program.publicationStatus !== status) return false;
      if (pelaksanaan && program.executionStatus !== pelaksanaan) return false;
      if (needle) {
        const haystack =
          `${program.namaProker} ${program.divisi} ${program.commissariat?.name ?? ""} ${program.periodLabel ?? ""}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
  }, [programs, query, komisariat, periode, status, pelaksanaan]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * perPage;
  const pageItems = filtered.slice(startIndex, startIndex + perPage);

  const pageNumbers: Array<number | "gap"> = [];
  let previous = 0;
  for (let candidate = 1; candidate <= totalPages; candidate += 1) {
    const isEdge = candidate === 1 || candidate === totalPages;
    const isNear = Math.abs(candidate - currentPage) <= 1;
    if (isEdge || isNear) {
      if (previous && candidate - previous > 1) pageNumbers.push("gap");
      pageNumbers.push(candidate);
      previous = candidate;
    }
  }

  const anyFilter =
    Boolean(query.trim()) ||
    Boolean(komisariat) ||
    Boolean(periode) ||
    Boolean(status) ||
    Boolean(pelaksanaan);

  const clearFilters = () => {
    setQuery("");
    setKomisariat("");
    setPeriode("");
    setStatus("");
    setPelaksanaan("");
    setPage(1);
  };

  const emptyState = (() => {
    if (programs.length === 0) {
      return {
        icon: History,
        title: "Belum ada Program Kerja",
        body: isCross
          ? "Belum ada Program Kerja yang tercatat pada scope yang dapat Anda lihat."
          : "Mulai dengan membuat draft pertama untuk divisi Anda.",
        action: (isCross ? null : "new") as null | "new" | "clear",
      };
    }
    if (anyFilter) {
      return {
        icon: ListFilter,
        title: "Tidak ada Program Kerja yang cocok",
        body: "Ubah kata kunci atau bersihkan filter yang aktif.",
        action: "clear" as const,
      };
    }
    return {
      icon: History,
      title: "Daftar kosong",
      body: "Belum ada baris yang dapat ditampilkan.",
      action: null,
    };
  })();

  return (
    <div className="space-y-4">
      <section className={`${SURFACE} p-4`}>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <div className="md:col-span-2 xl:col-span-1">
            <label className={LABEL_CLEAN} htmlFor="proker-cari">
              Cari
            </label>
            <input
              id="proker-cari"
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              placeholder="Judul, komisariat, atau divisi"
              className={`${FIELD_CLEAN} mt-1`}
            />
          </div>
          {isCross && (
            <div>
              <label className={LABEL_CLEAN} htmlFor="proker-komisariat">
                Komisariat
              </label>
              <select
                id="proker-komisariat"
                value={komisariat}
                onChange={(event) => {
                  setKomisariat(event.target.value);
                  setPeriode("");
                  setPage(1);
                }}
                className={`${FIELD_CLEAN} mt-1`}
              >
                <option value="">Semua komisariat</option>
                {komisariatOptions.map((option) => (
                  <option key={option.slug} value={option.slug}>
                    {option.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className={LABEL_CLEAN} htmlFor="proker-periode">
              Periode
            </label>
            <select
              id="proker-periode"
              value={periode}
              onChange={(event) => {
                setPeriode(event.target.value);
                setPage(1);
              }}
              className={`${FIELD_CLEAN} mt-1`}
            >
              <option value="">Semua periode</option>
              {periodeOptions.map((label) => (
                <option key={label} value={label}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLEAN} htmlFor="proker-status">
              Status publikasi
            </label>
            <select
              id="proker-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
              className={`${FIELD_CLEAN} mt-1`}
            >
              <option value="">Semua status</option>
              {statusOptions.map((value) => (
                <option key={value} value={value}>
                  {PROGRAM_STATUS_LABEL[value] ?? value}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLEAN} htmlFor="proker-pelaksanaan">
              Status pelaksanaan
            </label>
            <select
              id="proker-pelaksanaan"
              value={pelaksanaan}
              onChange={(event) => {
                setPelaksanaan(event.target.value);
                setPage(1);
              }}
              className={`${FIELD_CLEAN} mt-1`}
            >
              <option value="">Semua pelaksanaan</option>
              {pelaksanaanOptions.map((value) => (
                <option key={value} value={value}>
                  {PROGRAM_EXECUTION_LABEL[value] ?? value}
                </option>
              ))}
            </select>
          </div>
        </div>
        {anyFilter && (
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-genbi-line pt-3">
            <p className="text-xs text-slate-500" role="status">
              {filtered.length} dari {programs.length} Program Kerja cocok.
            </p>
            <button
              type="button"
              onClick={clearFilters}
              className={BTN_CLEAN_SMALL}
            >
              Bersihkan filter
            </button>
          </div>
        )}
      </section>

      {filtered.length === 0 ? (
        <div
          className={`${SURFACE} flex flex-col items-center px-6 py-14 text-center`}
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-[8px] bg-genbi-soft text-genbi-blue">
            <emptyState.icon className="h-6 w-6" aria-hidden />
          </span>
          <p className="mt-4 text-sm font-semibold text-slate-900">
            {emptyState.title}
          </p>
          <p className="mt-1 max-w-md text-sm text-slate-500">
            {emptyState.body}
          </p>
          {emptyState.action === "new" && (
            <Link
              href="/admin/proker/baru"
              className={`${BTN_CLEAN_PRIMARY} mt-5`}
            >
              <Plus className="h-4 w-4" aria-hidden />
              Tambah Program Kerja
            </Link>
          )}
          {emptyState.action === "clear" && (
            <button
              type="button"
              onClick={clearFilters}
              className={`${BTN_CLEAN_SECONDARY} mt-5`}
            >
              Bersihkan filter
            </button>
          )}
        </div>
      ) : (
        <div className={`${SURFACE} overflow-hidden`}>
          {/* Mobile: daftar kartu, tanpa geser mendatar. */}
          <ul className="divide-y divide-genbi-line lg:hidden">
            {pageItems.map((item) => (
              <li key={item.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 text-sm font-semibold text-slate-900">
                    {item.namaProker}
                  </p>
                  <Link
                    href={`/admin/proker/${item.id}`}
                    className={BTN_CLEAN_SMALL}
                  >
                    {isCross ? "Detail" : "Kelola"}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  {isCross && (
                    <div className="col-span-2">
                      <dt className="font-semibold text-slate-500">Komisariat</dt>
                      <dd className="mt-0.5 text-slate-700">
                        {item.commissariat?.name ?? EMPTY_VALUE}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="font-semibold text-slate-500">Divisi</dt>
                    <dd className="mt-0.5 text-slate-700">
                      {item.divisi || EMPTY_VALUE}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold text-slate-500">Periode</dt>
                    <dd className="mt-0.5 text-slate-700">
                      {item.periodLabel ?? EMPTY_VALUE}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="font-semibold text-slate-500">Jadwal</dt>
                    <dd className="mt-0.5 text-slate-700">
                      {cmsProgramScheduleLabel(item) ?? EMPTY_VALUE}
                    </dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span
                    className={`${ADMIN_BADGE} ${programExecutionClass(
                      item.executionStatus,
                    )}`}
                  >
                    {PROGRAM_EXECUTION_LABEL[item.executionStatus] ??
                      item.executionStatus}
                  </span>
                  <span
                    className={`${ADMIN_BADGE} ${programStatusClass(
                      item.publicationStatus,
                    )}`}
                  >
                    {PROGRAM_STATUS_LABEL[item.publicationStatus] ??
                      item.publicationStatus}
                  </span>
                </div>
              </li>
            ))}
          </ul>

          {/* Desktop/tablet: tabel clean. */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[880px] text-left text-sm">
              <caption className="sr-only">
                Daftar Program Kerja beserta periode, jadwal, status
                pelaksanaan, dan status publikasi.
              </caption>
              <thead className={TABLE_HEAD}>
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Program
                  </th>
                  {isCross ? (
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Komisariat / Divisi
                    </th>
                  ) : (
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Divisi
                    </th>
                  )}
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Periode
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Jadwal
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Pelaksanaan
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    Publikasi
                  </th>
                  <th scope="col" className="px-4 py-3">
                    <span className="sr-only">Aksi</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-genbi-line">
                {pageItems.map((item) => (
                  <tr key={item.id} className={TABLE_ROW}>
                    <th
                      scope="row"
                      className="max-w-[320px] px-4 py-3 text-left font-medium text-slate-900"
                    >
                      {item.namaProker}
                    </th>
                    <td className="px-4 py-3 text-slate-600">
                      {isCross ? (
                        <>
                          <span className="block text-slate-700">
                            {item.commissariat?.name ?? EMPTY_VALUE}
                          </span>
                          <span className="block text-xs text-slate-500">
                            {item.divisi || EMPTY_VALUE}
                          </span>
                        </>
                      ) : (
                        item.divisi || EMPTY_VALUE
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                      {item.periodLabel ?? EMPTY_VALUE}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {cmsProgramScheduleLabel(item) ?? EMPTY_VALUE}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`${ADMIN_BADGE} ${programExecutionClass(
                          item.executionStatus,
                        )}`}
                      >
                        {PROGRAM_EXECUTION_LABEL[item.executionStatus] ??
                          item.executionStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`${ADMIN_BADGE} ${programStatusClass(
                          item.publicationStatus,
                        )}`}
                      >
                        {PROGRAM_STATUS_LABEL[item.publicationStatus] ??
                          item.publicationStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/admin/proker/${item.id}`}
                        className={BTN_CLEAN_SMALL}
                      >
                        {isCross ? "Detail" : "Kelola"}
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-genbi-line px-4 py-3">
            <p className="text-xs text-slate-500">
              Menampilkan {startIndex + 1}-
              {Math.min(startIndex + perPage, filtered.length)} dari{" "}
              {filtered.length} Program Kerja
            </p>

            <div className="flex items-center gap-2">
              <label htmlFor="proker-per-page" className="text-xs text-slate-500">
                Per halaman
              </label>
              <select
                id="proker-per-page"
                value={perPage}
                onChange={(event) => {
                  setPerPage(Number(event.target.value));
                  setPage(1);
                }}
                className={`${FIELD_CLEAN} w-auto px-2 py-1 text-xs`}
              >
                {PER_PAGE_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>

            <nav className="flex items-center gap-1" aria-label="Navigasi halaman">
              <button
                type="button"
                onClick={() => setPage(Math.max(1, currentPage - 1))}
                disabled={currentPage === 1}
                className={PAGE_BUTTON}
              >
                Sebelumnya
              </button>
              {pageNumbers.map((entry, index) =>
                entry === "gap" ? (
                  <span
                    key={`gap-${index}`}
                    className="px-1 text-xs text-slate-400"
                    aria-hidden
                  >
                    ...
                  </span>
                ) : (
                  <button
                    key={entry}
                    type="button"
                    onClick={() => setPage(entry)}
                    aria-current={entry === currentPage ? "page" : undefined}
                    className={`${PAGE_BUTTON} ${
                      entry === currentPage ? PAGE_BUTTON_ACTIVE : ""
                    }`}
                  >
                    {entry}
                  </button>
                ),
              )}
              <button
                type="button"
                onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                disabled={currentPage === totalPages}
                className={PAGE_BUTTON}
              >
                Berikutnya
              </button>
            </nav>
          </div>
        </div>
      )}

      {!isCross && programs.length === 0 && (
        <p className="text-xs text-slate-500">
          Riwayat ini hanya memuat Program Kerja divisi Anda.
        </p>
      )}
      {isCross && (
        <p className="text-xs text-slate-500">
          Proposal dan LPJ dapat diunduh pada Program Kerja yang sudah disetujui;
          Admin Global dapat membuka dokumen saat pengajuan menunggu review.
          Dokumen yang masih berupa usulan pengganti hanya terbuka untuk Admin
          Global.
        </p>
      )}
    </div>
  );
}
