"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import {
  copyCmsPeriodDivisions,
  createCmsDivision,
  createCmsPeriod,
  deleteCmsDivision,
  deleteCmsPeriod,
  getCmsMasters,
  renameCmsDivision,
  type CmsMasterCommissariat,
  type CmsMasterDivision,
  type CmsMasterPeriod,
} from "@/lib/services/cms-master.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_DANGER,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  SURFACE_MUTED,
  TABLE_HEAD,
  TABLE_ROW,
} from "@/app/admin/ui";

import { PeriodClosurePanel } from "./PeriodClosurePanel";

const PERIOD_LABEL_PATTERN = /^\d{4}\/\d{4}$/;

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
    const generic = (error as { message?: string }).message;
    if (typeof generic === "string" && generic.length > 0) return generic;
  }
  return "Operasi gagal. Coba lagi.";
};

/** Galat per field dari envelope API, supaya ringkasan dapat menautkannya. */
const extractFieldErrors = (error: unknown): Record<string, string[]> => {
  if (typeof error !== "object" || error === null) return {};
  const fields = (
    error as { response?: { data?: { error?: { fields?: unknown } } } }
  ).response?.data?.error?.fields;
  if (typeof fields !== "object" || fields === null) return {};
  const result: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(fields as Record<string, unknown>))
    if (Array.isArray(value))
      result[key] = value.filter((item): item is string => typeof item === "string");
  return result;
};

const BADGE_OK = `${ADMIN_BADGE} border-emerald-200 bg-emerald-50 text-emerald-700`;
const BADGE_WARN = `${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-700`;

/**
 * Satu layar pengelolaan Komisariat → Periode → Divisi.
 *
 * Periode baru harus punya Divisi sebelum dapat dipakai Impor Awardee, jadi
 * periode tanpa Divisi ditandai "Belum siap dipakai impor" dan formulir tambah
 * periode menawarkan salin nama Divisi dari periode lain pada komisariat yang
 * sama. Nama Divisi tidak pernah dikarang di sini.
 */
export function MasterDataManager() {
  const [masters, setMasters] = useState<CmsMasterCommissariat[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedCommissariatId, setSelectedCommissariatId] = useState("");

  const [newPeriodLabel, setNewPeriodLabel] = useState("");
  const [copyFromPeriodId, setCopyFromPeriodId] = useState("");

  const [expandedPeriodId, setExpandedPeriodId] = useState<string | null>(null);
  const [divisionDrafts, setDivisionDrafts] = useState<Record<string, string>>(
    {},
  );
  /** Pilihan periode sumber per periode tujuan untuk aksi "Salin Divisi". */
  const [copySourceByPeriod, setCopySourceByPeriod] = useState<
    Record<string, string>
  >({});
  /** Divisi yang sedang diubah namanya, beserta draf namanya. */
  const [renamingDivisionId, setRenamingDivisionId] = useState<string | null>(
    null,
  );
  const [renameDraft, setRenameDraft] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const actionErrorRef = useRef<HTMLParagraphElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  const focusActionError = useCallback(() => {
    window.requestAnimationFrame(() => actionErrorRef.current?.focus());
  }, []);

  useEffect(() => {
    if (renamingDivisionId)
      window.requestAnimationFrame(() => renameInputRef.current?.focus());
  }, [renamingDivisionId]);

  const refresh = useCallback(async () => {
    const list = await getCmsMasters();
    setMasters(list);
    setSelectedCommissariatId((current) => {
      if (current && list.some((item) => item.id === current)) return current;
      return list[0]?.id ?? "";
    });
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        setLoadError(null);
        await refresh();
      } catch (error) {
        setLoadError(extractMessage(error));
      } finally {
        setLoaded(true);
      }
    })();
  }, [refresh]);

  const commissariat = useMemo(
    () => masters.find((item) => item.id === selectedCommissariatId) ?? null,
    [masters, selectedCommissariatId],
  );

  const periods = useMemo(() => commissariat?.periods ?? [], [commissariat]);

  /**
   * Periode lain pada komisariat yang sama, dipakai sebagai sumber salin Divisi.
   * Hanya periode ber-Divisi yang berguna sebagai sumber.
   */
  const otherPeriods = useMemo(
    () => periods.filter((period) => period.divisions.length > 0),
    [periods],
  );

  const run = async (key: string, action: () => Promise<void>) => {
    setBusyKey(key);
    setActionError(null);
    setNotice(null);
    setFieldErrors({});
    try {
      await action();
    } catch (error) {
      setFieldErrors(extractFieldErrors(error));
      setActionError(extractMessage(error));
      focusActionError();
    } finally {
      setBusyKey(null);
      // Selalu rekonsiliasi dengan server, termasuk saat aksi gagal di tengah,
      // supaya UI tidak menampilkan keadaan yang sudah tidak benar.
      try {
        await refresh();
      } catch (error) {
        setLoadError(extractMessage(error));
        setLoaded(true);
      }
    }
  };

  const addPeriod = () => {
    if (!commissariat) return;
    const label = newPeriodLabel.trim();
    if (!PERIOD_LABEL_PATTERN.test(label)) {
      setActionError(
        "Label periode harus berformat YYYY/YYYY, mis. 2026/2027.",
      );
      return;
    }
    const sourceId = copyFromPeriodId;
    void run("period:create", async () => {
      const created = await createCmsPeriod({
        commissariatId: commissariat.id,
        label,
      });
      setNewPeriodLabel("");
      setCopyFromPeriodId("");
      setExpandedPeriodId(created.id);
      if (sourceId) {
        const result = await copyCmsPeriodDivisions(created.id, sourceId);
        setNotice(
          `Periode ${created.label} dibuat. ${result.created} Divisi disalin dari ${result.sourceLabel}` +
            (result.skipped > 0
              ? `, ${result.skipped} dilewati karena sudah ada.`
              : "."),
        );
      } else {
        setNotice(
          `Periode ${created.label} dibuat. Tambahkan Divisi agar dapat dipakai impor Awardee.`,
        );
      }
    });
  };

  const addDivision = (period: CmsMasterPeriod) => {
    if (!commissariat) return;
    const name = (divisionDrafts[period.id] ?? "").trim();
    if (!name) return;
    void run(`division:create:${period.id}`, async () => {
      await createCmsDivision({
        name,
        commissariatId: commissariat.id,
        periodId: period.id,
      });
      setDivisionDrafts((prev) => ({ ...prev, [period.id]: "" }));
      setNotice(`Divisi "${name}" ditambahkan ke periode ${period.label}.`);
    });
  };

  const removeDivision = (period: CmsMasterPeriod, division: CmsMasterDivision) => {
    if (
      !window.confirm(
        `Hapus Divisi "${division.name}"? Penghapusan ditolak bila masih ada akun, Awardee, program, pratinjau impor, pemetaan, atau histori keputusan yang menunjuknya.`,
      )
    )
      return;
    void run(`division:delete:${division.id}`, async () => {
      await deleteCmsDivision(division.id);
      setNotice(`Divisi "${division.name}" dihapus.`);
    });
  };

  /**
   * Ganti nama Divisi pada periode mana pun, termasuk yang sudah ditutup.
   *
   * Admin Global tetap boleh memperbaiki penamaan resmi pada histori, dengan
   * catatan bahwa permintaan tetap melewati guard lifecycle Periode. Karena
   * itu periode tertutup tidak menampilkan tombol ini.
   *
   * Rename tidak pernah mengubah ID, Komisariat, atau Periode: akun, Awardee,
   * dan program yang sudah terhubung tetap menunjuk Divisi yang sama.
   */
  const renameDivision = (period: CmsMasterPeriod, division: CmsMasterDivision) => {
    const name = renameDraft.trim();
    if (!name) {
      setFieldErrors({ name: ["Nama Divisi wajib diisi."] });
      setActionError("Nama Divisi wajib diisi.");
      focusActionError();
      return;
    }
    void run(`division:rename:${division.id}`, async () => {
      await renameCmsDivision(division.id, { name });
      setRenamingDivisionId(null);
      setRenameDraft("");
      setNotice(
        `Nama Divisi diubah menjadi "${name}" pada periode ${period.label}. ID dan relasinya tidak berubah.`,
      );
    });
  };

  /**
   * Salin Divisi ke periode yang SUDAH ada.
   *
   * Kasus nyata: periode seperti 2026/2027 sudah dibuat lebih dulu (mis. lewat
   * seed) tetapi belum punya Divisi, sehingga impor Awardee mustahil. Tanpa
   * jalan ini, operator terpaksa mengetik ulang setiap nama Divisi satu per
   * satu. Tidak ada nama Divisi yang dikarang: seluruhnya disalin dari periode
   * sumber pada komisariat yang sama.
   */
  const copyDivisionsIntoPeriod = (
    period: CmsMasterPeriod,
    source: CmsMasterPeriod,
  ) => {
    if (!source || source.id === period.id) return;
    void run(`period:copy:${period.id}`, async () => {
      const result = await copyCmsPeriodDivisions(period.id, source.id);
      setNotice(
        result.created > 0
          ? `${result.created} Divisi disalin dari ${result.sourceLabel} ke ${period.label}` +
              (result.skipped > 0
                ? `, ${result.skipped} dilewati karena sudah ada.`
                : ".")
          : `Tidak ada Divisi baru disalin ke ${period.label}; semua nama sudah ada.`,
      );
    });
  };

  const removePeriod = (period: CmsMasterPeriod) => {
    if (
      !window.confirm(
        `Hapus periode ${period.label}? Tindakan ini tidak menghapus data turunannya dan akan ditolak bila periode masih dipakai.`,
      )
    )
      return;
    void run(`period:delete:${period.id}`, () => deleteCmsPeriod(period.id));
  };

  if (!loaded) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className={`${SURFACE} h-24 animate-pulse`} />
        <div className={`${SURFACE} h-64 animate-pulse`} />
      </div>
    );
  }

  if (loadError) {
    return (
      <section className={`${SURFACE} px-6 py-12 text-center`}>
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
          <AlertTriangle className="h-6 w-6" aria-hidden />
        </span>
        <p className="mt-4 text-sm font-semibold text-slate-900">
          Gagal memuat master data
        </p>
        <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
          {loadError}
        </p>
        <button
          type="button"
          className={`${BTN_CLEAN_PRIMARY} mt-5`}
          onClick={() => {
            setLoaded(false);
            void (async () => {
              try {
                setLoadError(null);
                await refresh();
              } catch (error) {
                setLoadError(extractMessage(error));
              } finally {
                setLoaded(true);
              }
            })();
          }}
        >
          <RefreshCw className="h-4 w-4" aria-hidden />
          Coba lagi
        </button>
      </section>
    );
  }

  if (masters.length === 0) {
    return (
      <section className={`${SURFACE} px-6 py-14 text-center`}>
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-genbi-light text-genbi-blue">
          <Building2 className="h-6 w-6" aria-hidden />
        </span>
        <p className="mt-4 text-sm font-semibold text-slate-900">
          Belum ada komisariat aktif
        </p>
        <p className="mt-1 text-sm text-slate-500">
          Periode dan Divisi hanya dapat dibuat untuk komisariat yang terdaftar.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Pemilih komisariat */}
      <section className={`${SURFACE} p-5`}>
        <div className="max-w-md">
          <label className={LABEL_CLEAN} htmlFor="master-commissariat">
            Komisariat
          </label>
          <select
            id="master-commissariat"
            value={selectedCommissariatId}
            onChange={(event) => {
              setSelectedCommissariatId(event.target.value);
              setExpandedPeriodId(null);
              setActionError(null);
              setNotice(null);
            }}
            className={`${FIELD_CLEAN} mt-1.5`}
          >
            {masters.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </div>
      </section>

      {actionError && (
        <p
          ref={actionErrorRef}
          tabIndex={-1}
          role="alert"
          className="rounded-[6px] border border-red-200 bg-red-50 px-3.5 py-3 text-sm leading-relaxed text-red-700 outline-none"
        >
          {actionError}
          {Object.keys(fieldErrors).length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {Object.entries(fieldErrors).flatMap(([, messages]) =>
                messages.map((message) => (
                  <li key={message}>
                    <a href="#master-new-period" className="underline underline-offset-2">
                      {message}
                    </a>
                  </li>
                )),
              )}
            </ul>
          )}
        </p>
      )}
      {notice && (
        <p className="rounded-[6px] border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm leading-relaxed text-emerald-700">
          {notice}
        </p>
      )}

      {/* Tambah periode */}
      <section className={`${SURFACE} space-y-4 p-5`}>
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Tambah periode</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Label berformat YYYY/YYYY, mis. 2026/2027. Setelah dibuat, tambahkan
            Divisi atau salin dari periode lain agar periode siap dipakai impor.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL_CLEAN} htmlFor="master-new-period">
              Label periode
            </label>
            <input
              id="master-new-period"
              value={newPeriodLabel}
              onChange={(event) => setNewPeriodLabel(event.target.value)}
              placeholder="2026/2027"
              inputMode="numeric"
              maxLength={9}
              className={`${FIELD_CLEAN} mt-1.5`}
            />
          </div>
          <div>
            <label className={LABEL_CLEAN} htmlFor="master-copy-source">
              Salin Divisi dari periode
            </label>
            <select
              id="master-copy-source"
              value={copyFromPeriodId}
              onChange={(event) => setCopyFromPeriodId(event.target.value)}
              disabled={periods.length === 0}
              className={`${FIELD_CLEAN} mt-1.5 disabled:bg-slate-50 disabled:text-slate-400`}
            >
              <option value="">Tidak menyalin (mulai kosong)</option>
              {periods.map((period) => (
                <option key={period.id} value={period.id}>
                  {period.label} ({period.divisions.length} Divisi)
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
              {periods.length === 0
                ? "Belum ada periode lain untuk disalin."
                : "Hanya menyalin nama Divisi yang sudah ada; tidak menimpa Divisi di periode baru."}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={busyKey !== null}
          onClick={addPeriod}
          className={BTN_CLEAN_PRIMARY}
        >
          {busyKey === "period:create" ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Plus className="h-4 w-4" aria-hidden />
          )}
          Tambah periode
        </button>
      </section>

      {/* Daftar periode */}
      {periods.length === 0 ? (
        <section className={`${SURFACE} px-6 py-14 text-center`}>
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-genbi-light text-genbi-blue">
            <CalendarDays className="h-6 w-6" aria-hidden />
          </span>
          <p className="mt-4 text-sm font-semibold text-slate-900">
            Belum ada periode
          </p>
          <p className="mt-1 text-sm text-slate-500">
            Tambahkan periode untuk komisariat ini lewat formulir di atas.
          </p>
        </section>
      ) : (
        <section className={`${SURFACE} overflow-hidden`}>
          <table className="w-full border-collapse text-left text-sm">
            <thead className={TABLE_HEAD}>
              <tr>
                <th className="px-4 py-3 font-semibold">Periode</th>
                <th className="px-4 py-3 font-semibold">Divisi</th>
                <th className="px-4 py-3 font-semibold">Punya Divisi?</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((period) => {
                const expanded = expandedPeriodId === period.id;
                const ready = period.divisions.length > 0;
                return (
                  <tr key={period.id} className={`${TABLE_ROW} align-top`}>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedPeriodId(expanded ? null : period.id)
                        }
                        aria-expanded={expanded}
                        className="inline-flex items-center gap-1.5 font-semibold text-slate-900 transition-colors hover:text-genbi-blue"
                      >
                        {expanded ? (
                          <ChevronDown className="h-4 w-4" aria-hidden />
                        ) : (
                          <ChevronRight className="h-4 w-4" aria-hidden />
                        )}
                        {period.label}
                      </button>
                      <p className="mt-1 text-xs text-slate-600">{period.lifecycleStatus === "CLOSED" ? "Ditutup · histori hanya-baca" : "Terbuka"}</p>
                      {expanded && (
                        <div className="mt-3 max-w-xl">
                          <PeriodClosurePanel periodId={period.id} onChanged={refresh} />
                          <fieldset disabled={period.lifecycleStatus === "CLOSED"} className="mt-3 min-w-0">
                          <div className={`${SURFACE_MUTED} p-3`}>
                            {period.divisions.length === 0 ? (
                              <p className="text-xs text-slate-500">
                                Belum ada Divisi pada periode ini.
                              </p>
                            ) : (
                              <ul className="space-y-1.5">
                                {period.divisions.map((division) => (
                                  <li
                                    key={division.id}
                                    className="flex flex-wrap items-center justify-between gap-2"
                                  >
                                    {renamingDivisionId === division.id ? (
                                      <form
                                        className="flex w-full flex-wrap items-center gap-2"
                                        noValidate
                                        onSubmit={(event) => {
                                          event.preventDefault();
                                          renameDivision(period, division);
                                        }}
                                      >
                                        <label
                                          className="sr-only"
                                          htmlFor={`rename-division-${division.id}`}
                                        >
                                          Nama baru untuk Divisi {division.name}
                                        </label>
                                        <input
                                          id={`rename-division-${division.id}`}
                                          ref={renameInputRef}
                                          value={renameDraft}
                                          onChange={(event) =>
                                            setRenameDraft(event.target.value)
                                          }
                                          maxLength={191}
                                          disabled={busyKey !== null}
                                          aria-invalid={
                                            fieldErrors.name ? true : undefined
                                          }
                                          className={`${FIELD_CLEAN} max-w-xs`}
                                        />
                                        <button
                                          type="submit"
                                          disabled={busyKey !== null}
                                          className={BTN_CLEAN_SECONDARY}
                                        >
                                          {busyKey ===
                                          `division:rename:${division.id}` ? (
                                            <Loader2
                                              className="h-4 w-4 animate-spin"
                                              aria-hidden
                                            />
                                          ) : (
                                            <Pencil
                                              className="h-3.5 w-3.5"
                                              aria-hidden
                                            />
                                          )}
                                          Simpan nama
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busyKey !== null}
                                          onClick={() => {
                                            setRenamingDivisionId(null);
                                            setRenameDraft("");
                                            setFieldErrors({});
                                          }}
                                          className={BTN_CLEAN_SMALL}
                                        >
                                          <X className="h-3.5 w-3.5" aria-hidden />
                                          Batal
                                        </button>
                                        <p className="w-full text-[11px] leading-relaxed text-slate-400">
                                          ID Divisi tidak berubah, dan akun,
                                          Awardee, serta program yang terhubung
                                          tetap menunjuk Divisi ini.
                                        </p>
                                      </form>
                                    ) : (
                                      <>
                                        <span className="text-sm text-slate-700">
                                          {division.name}
                                        </span>
                                        <span className="flex items-center gap-2">
                                          <button
                                            type="button"
                                            disabled={
                                              busyKey !== null ||
                                              period.lifecycleStatus === "CLOSED"
                                            }
                                            onClick={() => {
                                              setRenamingDivisionId(division.id);
                                              setRenameDraft(division.name);
                                              setActionError(null);
                                              setNotice(null);
                                              setFieldErrors({});
                                            }}
                                            className={BTN_CLEAN_SMALL}
                                            aria-label={`Ubah nama Divisi ${division.name}`}
                                          >
                                            <Pencil
                                              className="h-3.5 w-3.5"
                                              aria-hidden
                                            />
                                            Ubah nama
                                          </button>
                                          <button
                                            type="button"
                                            disabled={busyKey !== null}
                                            onClick={() =>
                                              removeDivision(period, division)
                                            }
                                            className={BTN_CLEAN_SMALL}
                                            aria-label={`Hapus Divisi ${division.name}`}
                                          >
                                            <Trash2
                                              className="h-3.5 w-3.5"
                                              aria-hidden
                                            />
                                            Hapus
                                          </button>
                                        </span>
                                      </>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}
                            <div className="mt-3 flex items-end gap-2">
                              <div className="flex-1">
                                <label
                                  className={LABEL_CLEAN}
                                  htmlFor={`division-${period.id}`}
                                >
                                  Divisi baru
                                </label>
                                <input
                                  id={`division-${period.id}`}
                                  value={divisionDrafts[period.id] ?? ""}
                                  onChange={(event) =>
                                    setDivisionDrafts((prev) => ({
                                      ...prev,
                                      [period.id]: event.target.value,
                                    }))
                                  }
                                  onKeyDown={(event) => {
                                    if (event.key === "Enter") {
                                      event.preventDefault();
                                      addDivision(period);
                                    }
                                  }}
                                  placeholder="Nama Divisi"
                                  maxLength={191}
                                  className={`${FIELD_CLEAN} mt-1`}
                                />
                              </div>
                              <button
                                type="button"
                                disabled={
                                  busyKey !== null ||
                                  !(divisionDrafts[period.id] ?? "").trim()
                                }
                                onClick={() => addDivision(period)}
                                className={BTN_CLEAN_SECONDARY}
                              >
                                {busyKey === `division:create:${period.id}` ? (
                                  <Loader2
                                    className="h-4 w-4 animate-spin"
                                    aria-hidden
                                  />
                                ) : (
                                  <Plus className="h-4 w-4" aria-hidden />
                                )}
                                Tambah
                              </button>
                            </div>
                            {period.divisions.length > 0 ? (
                              <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-slate-400">
                                <Copy className="h-3 w-3" aria-hidden />
                                Divisi di atas dipakai sebagai tujuan pemetaan
                                impor Awardee.
                              </p>
                            ) : null}

                            {/*
                             * Salin Divisi ke periode ini dari periode lain pada
                             * komisariat yang sama. Muncul selalu (bukan hanya
                             * saat menambah periode baru) supaya periode yang
                             * sudah terlanjur dibuat tanpa Divisi tetap dapat
                             * disiapkan tanpa mengetik ulang.
                             */}
                            {otherPeriods.length > 0 ? (
                              <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-genbi-line pt-3">
                                <div className="min-w-[200px] flex-1">
                                  <label
                                    className={LABEL_CLEAN}
                                    htmlFor={`copy-source-${period.id}`}
                                  >
                                    Salin Divisi dari periode
                                  </label>
                                  <select
                                    id={`copy-source-${period.id}`}
                                    value={copySourceByPeriod[period.id] ?? ""}
                                    onChange={(event) =>
                                      setCopySourceByPeriod((prev) => ({
                                        ...prev,
                                        [period.id]: event.target.value,
                                      }))
                                    }
                                    className={`${FIELD_CLEAN} mt-1`}
                                  >
                                    <option value="">Pilih periode sumber</option>
                                    {otherPeriods.map((source) => (
                                      <option key={source.id} value={source.id}>
                                        {source.label} ({source.divisions.length}{" "}
                                        Divisi)
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <button
                                  type="button"
                                  disabled={
                                    busyKey !== null ||
                                    !(copySourceByPeriod[period.id] ?? "")
                                  }
                                  onClick={() =>
                                    copyDivisionsIntoPeriod(
                                      period,
                                      otherPeriods.find(
                                        (source) =>
                                          source.id ===
                                          copySourceByPeriod[period.id],
                                      ) as CmsMasterPeriod,
                                    )
                                  }
                                  className={BTN_CLEAN_SECONDARY}
                                >
                                  {busyKey === `period:copy:${period.id}` ? (
                                    <Loader2
                                      className="h-4 w-4 animate-spin"
                                      aria-hidden
                                    />
                                  ) : (
                                    <Copy className="h-4 w-4" aria-hidden />
                                  )}
                                  Salin Divisi
                                </button>
                              </div>
                            ) : null}
                          </div>
                          </fieldset>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {period.divisions.length}
                    </td>
                    <td className="px-4 py-3">
                      {ready ? (
                        <span className={BADGE_OK}>Ada Divisi</span>
                      ) : (
                        <span className={BADGE_WARN}>Belum ada Divisi</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => removePeriod(period)}
                        className={BTN_CLEAN_DANGER}
                      >
                        {busyKey === `period:delete:${period.id}` ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                        ) : (
                          <Trash2 className="h-4 w-4" aria-hidden />
                        )}
                        Hapus
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
