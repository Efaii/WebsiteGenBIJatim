"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Info,
  Loader2,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import {
  copyCmsPeriodDivisions,
  createCmsDivision,
  deleteCmsDivision,
  getCmsDivisionSetup,
  renameCmsDivision,
  type CmsDivision,
  type CmsDivisionSetup,
} from "@/lib/services/cms-master.service";
import { subscribeDivisionReadiness } from "./division-readiness-signal";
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

/*
 * Pengelola Divisi ber-scope (tiket #117 / T03).
 *
 * Dipakai halaman kepengurusan Sekretaris umum dan panel Admin Global untuk
 * scope yang dipilih. Komponen ini tidak pernah mengirim scope sendiri untuk
 * menentukan kewenangan: `periodId`/`commissariatId` adalah *permintaan*, dan
 * server tetap menurunkannya dari penugasan akun.
 *
 * Semua keadaan dibedakan dengan sengaja: memuat, gagal dimuat (dengan coba
 * lagi), kosong, dan hasil aksi. Kegagalan tidak pernah tampil sebagai "kosong".
 */

type FieldErrors = Record<string, string[]>;

const BADGE_OK = `${ADMIN_BADGE} border-emerald-200 bg-emerald-50 text-emerald-700`;
const BADGE_WARN = `${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-700`;
const BADGE_MUTED = `${ADMIN_BADGE} border-slate-200 bg-slate-50 text-slate-600`;
const BADGE_BLUE = `${ADMIN_BADGE} border-genbi-haze bg-genbi-light text-genbi-blue`;

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const response = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response;
    const message = response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
    const generic = (error as { message?: string }).message;
    if (typeof generic === "string" && generic.length > 0) return generic;
  }
  return "Operasi gagal. Coba lagi.";
};

const extractFieldErrors = (error: unknown): FieldErrors | undefined => {
  if (typeof error !== "object" || error === null) return undefined;
  const fields = (
    error as { response?: { data?: { error?: { fields?: unknown } } } }
  ).response?.data?.error?.fields;
  if (typeof fields !== "object" || fields === null) return undefined;
  const result: FieldErrors = {};
  for (const [key, value] of Object.entries(fields as Record<string, unknown>))
    if (Array.isArray(value))
      result[key] = value.filter((item): item is string => typeof item === "string");
  return Object.keys(result).length > 0 ? result : undefined;
};

/** Satu fakta kesiapan; tidak pernah diturunkan dari fakta lain. */
function ReadinessFact({
  label,
  value,
  detail,
  tone = "neutral",
  caution = false,
}: {
  label: string;
  value: string;
  detail: string;
  tone?: "neutral" | "ok" | "warn";
  /** `true` bila faktanya belum lengkap/tidak terbaca, bukan sekadar belum ada. */
  caution?: boolean;
}) {
  const badge = caution
    ? BADGE_MUTED
    : tone === "ok"
      ? BADGE_OK
      : tone === "warn"
        ? BADGE_WARN
        : BADGE_BLUE;
  return (
    <div className={`${SURFACE_MUTED} p-3`}>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </p>
      <p className="mt-1.5">
        <span className={badge}>{value}</span>
      </p>
      <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{detail}</p>
    </div>
  );
}

export type DivisionManagerProps = {
  /** Scope yang diminta; server tetap memutuskan kewenangannya. */
  periodId?: string;
  commissariatId?: string;
  /** `true` untuk Admin Global yang memang lintas scope. */
  crossScope?: boolean;
  /** Dipanggil setelah perubahan berhasil supaya halaman dapat menyegarkan. */
  onChanged?: () => void | Promise<void>;
  /** Sembunyikan panel kesiapan bila halaman induk sudah menampilkannya. */
  showReadiness?: boolean;
};

export function DivisionManager({
  periodId,
  commissariatId,
  crossScope = false,
  onChanged,
  showReadiness = true,
}: DivisionManagerProps) {
  const [setup, setSetup] = useState<CmsDivisionSetup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [newName, setNewName] = useState("");
  const [copyFromPeriodId, setCopyFromPeriodId] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [pendingDelete, setPendingDelete] = useState<CmsDivision | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<string | null>(null);

  const summaryRef = useRef<HTMLDivElement | null>(null);
  const newNameRef = useRef<HTMLInputElement | null>(null);
  const renameRef = useRef<HTMLInputElement | null>(null);
  const deleteCancelRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const result = await getCmsDivisionSetup({ periodId, commissariatId });
      setSetup(result);
    } catch (error) {
      // Gagal memuat bukan "kosong": setup dibuang supaya UI tidak menampilkan
      // daftar lama seolah masih benar.
      setSetup(null);
      setLoadError(extractMessage(error));
    } finally {
      setLoading(false);
    }
  }, [periodId, commissariatId]);

  /*
   * Muat ulang saat scope berubah, dan bersihkan keadaan formulir yang menempel
   * pada scope lama (galat aksi, catatan, galat field, baris yang sedang
   * diganti nama, dan konfirmasi hapus) supaya tidak ada sisa keputusan scope
   * sebelumnya yang terbawa.
   *
   * Seluruh setState berada di dalam IIFE async: memanggilnya secara sinkron di
   * badan efek memicu render berantai dan ditolak
   * `react-hooks/set-state-in-effect`. Penanda `cancelled` mencegah hasil
   * permintaan scope lama menimpa scope yang sedang aktif.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setSetup(null);
      setActionError(null);
      setNotice(null);
      setFieldErrors({});
      setRenamingId(null);
      setPendingDelete(null);
      setLoadError(null);
      try {
        const result = await getCmsDivisionSetup({ periodId, commissariatId });
        if (!cancelled) setSetup(result);
      } catch (error) {
        // Gagal memuat bukan "kosong": setup dibuang supaya UI tidak menampilkan
        // daftar lama seolah masih benar.
        if (!cancelled) {
          setSetup(null);
          setLoadError(extractMessage(error));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [periodId, commissariatId]);

  const focusSummary = useCallback(() => {
    // Ringkasan galat difokuskan supaya pengguna keyboard langsung menemukannya.
    window.requestAnimationFrame(() => summaryRef.current?.focus());
  }, []);

  /*
   * Muat ulang saat panel pengajuan akun (saudara di halaman yang sama)
   * mengubah jumlah pengajuan/akun: kartu kesiapan di bawah ini membaca angka
   * dari server, jadi tanpa muat ulang ia menampilkan angka basi tepat setelah
   * pengajuan dibuat.
   */
  useEffect(() => subscribeDivisionReadiness(() => void load()), [load]);

  useEffect(() => {
    if (renamingId) window.requestAnimationFrame(() => renameRef.current?.focus());
  }, [renamingId]);

  useEffect(() => {
    if (pendingDelete) window.requestAnimationFrame(() => deleteCancelRef.current?.focus());
  }, [pendingDelete]);

  const fail = useCallback(
    (error: unknown, fallback: string) => {
      const fields = extractFieldErrors(error);
      setFieldErrors(fields ?? {});
      setActionError(extractMessage(error) || fallback);
      focusSummary();
    },
    [focusSummary],
  );

  const run = useCallback(
    async (key: string, action: () => Promise<void>) => {
      setBusy(key);
      setActionError(null);
      setNotice(null);
      setFieldErrors({});
      try {
        await action();
      } catch (error) {
        fail(error, "Operasi gagal. Coba lagi.");
      } finally {
        setBusy(null);
        // Selalu rekonsiliasi dengan server, termasuk ketika aksi gagal di
        // tengah jalan, supaya UI tidak menampilkan keadaan yang sudah basi.
        await load();
        await onChanged?.();
      }
    },
    [fail, load, onChanged],
  );

  const closed = setup?.context.period.lifecycleStatus === "CLOSED";
  const readOnly = Boolean(closed) || setup?.context.canManageDivisions === false;

  const copySources = useMemo(
    () => (setup?.copySources ?? []).filter((source) => source.divisionCount > 0),
    [setup],
  );

  const sourceDivisions = useMemo(
    () => (copyFromPeriodId ? setup?.sourceDivisions[copyFromPeriodId] ?? [] : []),
    [setup, copyFromPeriodId],
  );

  const submitCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!setup) return;
    const scope = {
      commissariatId: setup.context.commissariat.id,
      periodId: setup.context.period.id,
      label: setup.context.period.label,
    };
    const name = newName.trim();
    if (!name) {
      setFieldErrors({ name: ["Nama Divisi wajib diisi."] });
      setActionError("Nama Divisi wajib diisi.");
      focusSummary();
      window.requestAnimationFrame(() => newNameRef.current?.focus());
      return;
    }
    void run("create", async () => {
      await createCmsDivision({ name, ...scope });
      setNewName("");
      setNotice(`Divisi "${name}" ditambahkan pada periode ${scope.label}.`);
    });
  };

  const submitRename = (event: FormEvent<HTMLFormElement>, division: CmsDivision) => {
    event.preventDefault();
    const name = renameDraft.trim();
    if (!name) {
      setFieldErrors({ name: ["Nama Divisi wajib diisi."] });
      setActionError("Nama Divisi wajib diisi.");
      focusSummary();
      return;
    }
    void run(`rename:${division.id}`, async () => {
      await renameCmsDivision(division.id, {
        name,
        expectedNameKey: division.effectiveNameKey,
      });
      setRenamingId(null);
      setRenameDraft("");
      setNotice(
        `Nama Divisi diubah menjadi "${name}". ID, akun, Awardee, dan program yang terhubung tidak berubah.`,
      );
    });
  };

  const submitCopy = () => {
    if (!setup) return;
    if (!copyFromPeriodId) {
      setActionError("Pilih periode sumber lebih dulu.");
      focusSummary();
      return;
    }
    const targetPeriodId = setup.context.period.id;
    void run("copy", async () => {
      const result = await copyCmsPeriodDivisions(targetPeriodId, copyFromPeriodId);
      setCopyFromPeriodId("");
      if (result.created > 0)
        setNotice(
          `${result.created} Divisi disalin dari ${result.sourceLabel} ke ${result.targetLabel}` +
            (result.skipped > 0
              ? `, ${result.skipped} dilewati karena namanya sudah ada.`
              : ".") +
            " Hanya nama yang disalin: akun, Awardee, program, dokumen, dan pemetaan tidak ikut.",
        );
      else
        setNotice(
          `Tidak ada Divisi baru disalin dari ${result.sourceLabel}; semua nama sudah ada di ${result.targetLabel}.`,
        );
    });
  };

  const submitDelete = () => {
    const division = pendingDelete;
    if (!division) return;
    void run(`delete:${division.id}`, async () => {
      await deleteCmsDivision(division.id);
      setPendingDelete(null);
      setNotice(`Divisi "${division.name}" dihapus. Tidak ada data turunan yang ikut terhapus.`);
    });
  };

  if (loading)
    return (
      <div className="space-y-3" aria-busy="true" aria-live="polite">
        <div className={`${SURFACE} h-28 animate-pulse`} />
        <div className={`${SURFACE} h-64 animate-pulse`} />
        <span className="sr-only">Memuat data Divisi…</span>
      </div>
    );

  if (loadError || !setup)
    return (
      <section className={`${SURFACE} px-6 py-12 text-center`}>
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
          <AlertTriangle className="h-6 w-6" aria-hidden />
        </span>
        <h2 className="mt-4 text-sm font-semibold text-slate-900">
          Data Divisi gagal dimuat
        </h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
          {loadError ?? "Respons setup tidak berisi data."} Daftar ini belum dapat
          dinyatakan kosong; muat ulang sebelum mengubah master.
        </p>
        <button
          type="button"
          className={`${BTN_CLEAN_PRIMARY} mt-5`}
          onClick={() => {
            setLoading(true);
            void load();
          }}
        >
          <RefreshCw className="h-4 w-4" aria-hidden />
          Coba lagi
        </button>
      </section>
    );

  const { context, divisions, readiness } = setup;

  return (
    <div className="space-y-5">
      {/* Ringkasan galat terfokus dengan tautan ke field bermasalah. */}
      <div ref={summaryRef} tabIndex={-1} className="outline-none">
        {actionError && (
          <div
            role="alert"
            aria-labelledby="division-errors"
            className="rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <h2 id="division-errors" className="font-semibold">
              Perubahan Divisi belum dapat disimpan
            </h2>
            <p className="mt-1 leading-relaxed">{actionError}</p>
            {Object.keys(fieldErrors).length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {Object.entries(fieldErrors).flatMap(([field, messages]) =>
                  messages.map((message) => (
                    <li key={`${field}:${message}`}>
                      <a href="#division-new-name" className="underline underline-offset-2">
                        {field === "name" ? `Nama Divisi: ${message}` : message}
                      </a>
                    </li>
                  )),
                )}
              </ul>
            )}
          </div>
        )}
        {notice && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-[10px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-relaxed text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>{notice}</span>
          </p>
        )}
      </div>

      {/* Konteks peran/scope/lifecycle selalu terlihat. */}
      <section className={`${SURFACE} p-5`} aria-label="Konteks kepengurusan">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">
              {context.role === "ADMIN_GLOBAL" ? "Admin Global" : "Sekretaris umum"} ·{" "}
              {context.commissariat.name} · Periode {context.period.label}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Nama Divisi adalah milik Komisariat–Periode ini dan tidak
              dinormalisasi antar-Komisariat. Divisi tidak pernah berpindah
              Komisariat/Periode dan tidak digabung otomatis.
            </p>
          </div>
          <span className={closed ? BADGE_WARN : BADGE_OK}>
            {closed ? "Periode ditutup · hanya-baca" : "Periode terbuka"}
          </span>
        </div>
        {readOnly && (
          <p
            className="mt-3 flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800"
            role="status"
          >
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              {closed
                ? "Periode ditutup: master Divisi hanya dapat dibaca. Histori tetap utuh dan tidak diubah oleh penyiapan periode baru."
                : "Akun ini tidak memiliki wewenang mengubah master Divisi."}
            </span>
          </p>
        )}
      </section>

      {/* Kesiapan: fakta terpisah, tidak pernah satu badge menyesatkan. */}
      {showReadiness && (
        <section className={`${SURFACE} p-5`} aria-label="Kesiapan kepengurusan">
          <h2 className="text-sm font-semibold text-slate-900">
            Kesiapan kepengurusan
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Empat fakta di bawah diukur terpisah: keterbukaan periode, Divisi
            yang tersedia, akun yang benar-benar aktif, dan konten yang sudah
            terbit. Satu tidak pernah disimpulkan dari yang lain.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <ReadinessFact
              label="Siklus periode"
              value={readiness.lifecycle.status === "OPEN" ? "Terbuka" : "Ditutup"}
              detail={readiness.lifecycle.note}
              tone={readiness.lifecycle.status === "OPEN" ? "ok" : "warn"}
            />
            <ReadinessFact
              label="Divisi tersedia"
              value={`${readiness.divisions.count} Divisi`}
              detail={
                readiness.divisions.nameKeyComplete
                  ? "Seluruh nama Divisi sudah memiliki kunci normalisasi, sehingga duplikat nama dijaga index unik."
                  : `${readiness.divisions.nameKeyMissing} Divisi warisan belum memiliki kunci normalisasi; jalankan backfill sebelum mengandalkan penjagaan duplikat sepenuhnya.`
              }
              tone={readiness.divisions.count > 0 ? "ok" : "warn"}
              caution={!readiness.divisions.nameKeyComplete}
            />
            <ReadinessFact
              label="Akun Sekretaris divisi"
              value={
                readiness.accounts.unavailable
                  ? "Tidak dapat dibaca"
                  : `${readiness.accounts.approvedDivisions ?? 0} dari ${readiness.divisions.count} Divisi`
              }
              detail={
                readiness.accounts.unavailable
                  ? "Pembacaan akun gagal, jadi jumlahnya tidak ditampilkan sebagai nol. Muat ulang sebelum menyimpulkan kesiapan."
                  : `${readiness.accounts.activeAccounts ?? 0} akun aktif pada scope ini. ` +
                    (readiness.accounts.divisionsWithoutAccount.length > 0
                      ? `Belum ada akun aktif untuk: ${readiness.accounts.divisionsWithoutAccount.join(", ")}. `
                      : "") +
                    readiness.accounts.note +
                    (readiness.accounts.pendingRequests === null
                      ? " Modul pengajuan akun belum tersedia, jadi jumlah pengajuan belum dapat ditampilkan."
                      : ` ${readiness.accounts.pendingRequests} pengajuan menunggu keputusan.`)
              }
              tone={
                readiness.accounts.unavailable
                  ? "neutral"
                  : (readiness.accounts.approvedDivisions ?? 0) > 0
                    ? "ok"
                    : "warn"
              }
              caution={readiness.accounts.unavailable}
            />
            <ReadinessFact
              label="Konten terbit"
              value={`${readiness.content.publishedAwardee} Awardee · ${readiness.content.publishedPrograms} Program`}
              detail={
                `Hanya baris terbit yang dihitung; draft tidak membuat periode terlihat siap. Profil dikelola per label periode (${readiness.content.profil.periodSlug}) dan ` +
                (readiness.content.profil.available
                  ? "sudah memiliki konten."
                  : "belum memiliki konten — kelengkapan Profil berdiri sendiri dan tidak diisi oleh Awardee atau Program kerja.")
              }
              tone={
                readiness.content.publishedAwardee > 0 ||
                readiness.content.publishedPrograms > 0
                  ? "ok"
                  : "neutral"
              }
            />
          </div>
        </section>
      )}

      {/* Mulai dari nol: formulir tambah selalu tersedia. */}
      <section className={`${SURFACE} p-5`}>
        <h2 className="text-sm font-semibold text-slate-900">Tambah Divisi</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Struktur baru dapat dibuat dari nol tanpa sumber periode lama. Nama
          resmi setempat dipakai apa adanya; perbedaan huruf besar/kecil dan
          spasi berlebih diabaikan hanya untuk pemeriksaan duplikat di dalam
          Komisariat–Periode ini.
        </p>
        <form className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={submitCreate} noValidate>
          <div className="flex-1">
            <label className={LABEL_CLEAN} htmlFor="division-new-name">
              Nama Divisi
            </label>
            <input
              id="division-new-name"
              ref={newNameRef}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="mis. Media Komunikasi"
              maxLength={191}
              disabled={readOnly || busy !== null}
              aria-invalid={fieldErrors.name ? true : undefined}
              aria-describedby={fieldErrors.name ? "division-new-name-error" : "division-new-name-help"}
              className={`${FIELD_CLEAN} mt-1.5 disabled:bg-slate-50`}
            />
            <p id="division-new-name-help" className="mt-1 text-[11px] leading-relaxed text-slate-400">
              Nama tampilan mengikuti nama resmi divisi di komisariat ini.
            </p>
            {fieldErrors.name && (
              <p id="division-new-name-error" className="mt-1 text-xs font-medium text-red-600">
                {fieldErrors.name[0]}
              </p>
            )}
          </div>
          <button
            type="submit"
            disabled={readOnly || busy !== null || !newName.trim()}
            className={BTN_CLEAN_PRIMARY}
          >
            {busy === "create" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Plus className="h-4 w-4" aria-hidden />
            )}
            Tambah Divisi
          </button>
        </form>
      </section>

      {/* Salin nama: opsional, hanya dari Komisariat yang sama. */}
      <section className={`${SURFACE} p-5`}>
        <h2 className="text-sm font-semibold text-slate-900">
          Salin nama Divisi dari periode lain
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Opsional. Hanya <strong className="font-semibold">nama</strong> yang
          disalin dan setiap salinan menjadi identitas Divisi baru di periode
          ini. Akun, Membership, program, dokumen, alias, dan histori keputusan
          tidak ikut tersalin. Periode sumber hanya dibaca.
        </p>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label className={LABEL_CLEAN} htmlFor="division-copy-source">
              Periode sumber
            </label>
            <select
              id="division-copy-source"
              value={copyFromPeriodId}
              onChange={(event) => setCopyFromPeriodId(event.target.value)}
              disabled={readOnly || busy !== null || copySources.length === 0}
              aria-describedby="division-copy-source-help"
              className={`${FIELD_CLEAN} mt-1.5 disabled:bg-slate-50 disabled:text-slate-400`}
            >
              <option value="">Mulai dari nol (tidak menyalin)</option>
              {copySources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.label} ({source.divisionCount} Divisi
                  {source.lifecycleStatus === "CLOSED" ? ", ditutup" : ""})
                </option>
              ))}
            </select>
            <p id="division-copy-source-help" className="mt-1 text-[11px] leading-relaxed text-slate-400">
              {copySources.length === 0
                ? "Belum ada periode lain di komisariat ini yang memiliki Divisi."
                : "Nama yang sudah ada di periode ini dilewati, tidak ditimpa."}
            </p>
          </div>
          <button
            type="button"
            disabled={readOnly || busy !== null || !copyFromPeriodId}
            onClick={submitCopy}
            className={BTN_CLEAN_SECONDARY}
          >
            {busy === "copy" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Copy className="h-4 w-4" aria-hidden />
            )}
            Salin nama
          </button>
        </div>
        {sourceDivisions.length > 0 && (
          <div className={`${SURFACE_MUTED} mt-3 p-3`}>
            <p className="text-xs font-semibold text-slate-600">
              Nama yang akan dipertimbangkan ({sourceDivisions.length})
            </p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {sourceDivisions.map((division) => (
                <li key={division.id} className={BADGE_MUTED}>
                  {division.name}
                </li>
              ))}
            </ul>
            <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-400">
              <Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
              Daftar ini hanya nama. Setelah tersalin, sesuaikan penamaannya
              lewat tindakan Ubah nama bila berbeda.
            </p>
          </div>
        )}
      </section>

      {/* Daftar Divisi */}
      {divisions.length === 0 ? (
        <section className={`${SURFACE} px-6 py-14 text-center`}>
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-genbi-light text-genbi-blue">
            <Network className="h-6 w-6" aria-hidden />
          </span>
          <h2 className="mt-4 text-sm font-semibold text-slate-900">
            Belum ada Divisi pada periode ini
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-slate-500">
            Mulai dari nol dengan formulir Tambah Divisi di atas, atau salin nama
            dari periode lain pada Komisariat yang sama. Periode tanpa Divisi
            belum siap dipakai mengimpor Awardee.
          </p>
        </section>
      ) : (
        <>
          {/* Desktop: tabel. */}
          <section className={`${SURFACE} hidden overflow-hidden md:block`}>
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                Divisi pada {context.commissariat.name} periode {context.period.label}
              </caption>
              <thead className={TABLE_HEAD}>
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Nama Divisi</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Akun aktif</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Pemakaian</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {divisions.map((division) => (
                  <tr key={division.id} className={`${TABLE_ROW} align-top`}>
                    <td className="px-4 py-3">
                      {renamingId === division.id ? (
                        <form
                          onSubmit={(event) => submitRename(event, division)}
                          className="flex flex-wrap items-center gap-2"
                          noValidate
                        >
                          <label className="sr-only" htmlFor={`rename-${division.id}`}>
                            Nama baru untuk Divisi {division.name}
                          </label>
                          <input
                            id={`rename-${division.id}`}
                            ref={renameRef}
                            value={renameDraft}
                            onChange={(event) => setRenameDraft(event.target.value)}
                            maxLength={191}
                            disabled={busy !== null}
                            aria-invalid={fieldErrors.name ? true : undefined}
                            className={`${FIELD_CLEAN} max-w-xs`}
                          />
                          <button type="submit" disabled={busy !== null} className={BTN_CLEAN_PRIMARY}>
                            {busy === `rename:${division.id}` ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                            ) : null}
                            Simpan nama
                          </button>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => {
                              setRenamingId(null);
                              setRenameDraft("");
                              setFieldErrors({});
                            }}
                            className={BTN_CLEAN_SECONDARY}
                          >
                            Batal
                          </button>
                          <p className="w-full text-[11px] leading-relaxed text-slate-400">
                            ID Divisi tidak berubah. Akun, Awardee, dan program
                            yang terhubung tetap menunjuk Divisi ini.
                          </p>
                        </form>
                      ) : (
                        <>
                          <p className="font-medium text-slate-900">{division.name}</p>
                          {division.nameKey === null && (
                            <p className="mt-1">
                              <span className={BADGE_MUTED}>Kunci nama belum di-backfill</span>
                            </p>
                          )}
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {division.account.activeAccounts > 0 ? (
                        <span className={BADGE_OK}>{division.account.activeAccounts} akun</span>
                      ) : (
                        <span className={BADGE_MUTED}>Belum ada</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {division.usage.description ? (
                        <span className={BADGE_WARN}>{division.usage.description}</span>
                      ) : (
                        <span className={BADGE_OK}>Belum dipakai</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={readOnly || busy !== null || renamingId === division.id}
                          onClick={() => {
                            setRenamingId(division.id);
                            setRenameDraft(division.name);
                            setActionError(null);
                            setNotice(null);
                            setFieldErrors({});
                          }}
                          className={BTN_CLEAN_SMALL}
                          aria-label={`Ubah nama Divisi ${division.name}`}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden />
                          Ubah nama
                        </button>
                        <button
                          type="button"
                          disabled={readOnly || busy !== null}
                          onClick={() => {
                            setPendingDelete(division);
                            setActionError(null);
                            setNotice(null);
                          }}
                          className={BTN_CLEAN_SMALL}
                          aria-label={`Hapus Divisi ${division.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {/* Mobile: satu kolom, aksi tetap tombol (bukan drag/hover). */}
          <ul className="space-y-3 md:hidden">
            {divisions.map((division) => (
              <li key={division.id} className={`${SURFACE} p-4`}>
                {renamingId === division.id ? (
                  <form onSubmit={(event) => submitRename(event, division)} className="space-y-3" noValidate>
                    <div>
                      <label className={LABEL_CLEAN} htmlFor={`rename-mobile-${division.id}`}>
                        Nama baru
                      </label>
                      <input
                        id={`rename-mobile-${division.id}`}
                        value={renameDraft}
                        onChange={(event) => setRenameDraft(event.target.value)}
                        maxLength={191}
                        disabled={busy !== null}
                        className={`${FIELD_CLEAN} mt-1.5`}
                      />
                    </div>
                    <div className="flex gap-2">
                      <button type="submit" disabled={busy !== null} className={BTN_CLEAN_PRIMARY}>
                        Simpan nama
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => {
                          setRenamingId(null);
                          setRenameDraft("");
                        }}
                        className={BTN_CLEAN_SECONDARY}
                      >
                        Batal
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <p className="font-medium text-slate-900">{division.name}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {division.account.activeAccounts > 0 ? (
                        <span className={BADGE_OK}>{division.account.activeAccounts} akun aktif</span>
                      ) : (
                        <span className={BADGE_MUTED}>Belum ada akun</span>
                      )}
                      {division.usage.description ? (
                        <span className={BADGE_WARN}>{division.usage.description}</span>
                      ) : (
                        <span className={BADGE_OK}>Belum dipakai</span>
                      )}
                    </div>
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        disabled={readOnly || busy !== null}
                        onClick={() => {
                          setRenamingId(division.id);
                          setRenameDraft(division.name);
                        }}
                        className={BTN_CLEAN_SECONDARY}
                      >
                        <Pencil className="h-4 w-4" aria-hidden />
                        Ubah nama
                      </button>
                      <button
                        type="button"
                        disabled={readOnly || busy !== null}
                        onClick={() => setPendingDelete(division)}
                        className={BTN_CLEAN_DANGER}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                        Hapus
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {/* Konfirmasi penghapusan dalam panel (bukan window.confirm). */}
      {pendingDelete && (
        <section
          className={`${SURFACE} border-red-200 p-5`}
          role="group"
          aria-labelledby="division-delete-title"
        >
          <h2 id="division-delete-title" className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <AlertTriangle className="h-4 w-4 text-red-600" aria-hidden />
            Hapus Divisi &ldquo;{pendingDelete.name}&rdquo;?
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            Penghapusan hanya berhasil bila Divisi ini benar-benar tidak dipakai.
            Bila masih ada akun, Awardee/Membership, Program kerja, pratinjau
            impor, pemetaan, atau histori keputusan yang menunjuknya, permintaan
            ditolak dan pemakainya disebutkan. Tidak ada akun, Membership,
            program, pratinjau, pemetaan, atau histori yang ikut terhapus.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={submitDelete}
              className={BTN_CLEAN_DANGER}
            >
              {busy === `delete:${pendingDelete.id}` ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden />
              )}
              Ya, hapus Divisi
            </button>
            <button
              type="button"
              ref={deleteCancelRef}
              disabled={busy !== null}
              onClick={() => setPendingDelete(null)}
              className={BTN_CLEAN_SECONDARY}
            >
              <X className="h-4 w-4" aria-hidden />
              Batal
            </button>
          </div>
        </section>
      )}

      {crossScope && (
        <p className="text-[11px] leading-relaxed text-slate-400">
          Admin Global mengelola lintas Komisariat. Panel ini hanya menampilkan
          satu Komisariat–Periode yang dipilih, sehingga perubahan tidak pernah
          menyentuh scope lain tanpa sengaja.
        </p>
      )}
    </div>
  );
}
