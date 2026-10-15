"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Eye,
  History,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  X,
} from "lucide-react";
import {
  cancelCmsAwardeeChange,
  createCmsAwardee,
  getCmsAwardeeChangeHistory,
  saveCmsAwardeeChange,
  submitCmsAwardeeChange,
  type AwardeeWritePayload,
  type CmsAwardee,
  type CmsAwardeeOptions,
  type CmsAwardeeScope,
  type CmsMembershipChange,
} from "@/lib/services/cms-membership.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  SURFACE_MUTED,
  TABLE_HEAD,
  TABLE_ROW,
} from "../../ui";
import {
  AWARDEE_MEMBERSHIP_LABEL,
  AWARDEE_STATUS_BADGE,
  AWARDEE_STATUS_LABEL,
  awardeeStatusClass,
  CHANGE_STATUS_BADGE,
  CHANGE_STATUS_CLASS,
  CHANGE_STATUS_LABEL,
} from "./status";

/*
 * Pengelolaan Awardee manual (T07 / #121).
 *
 * Perubahan perilaku inti dibanding pengelola sebelumnya: menyunting entri yang
 * sudah TERBIT tidak lagi mengembalikan barisnya ke Draft. Perubahan disimpan
 * sebagai USULAN terpisah, sehingga halaman publik tetap menampilkan versi
 * lama selama penyuntingan dan peninjauan. Operator melihat status usulan dan
 * status publikasi sebagai dua fakta berbeda.
 */

const PER_PAGE_OPTIONS = [5, 10, 15, 20];
const DEFAULT_PER_PAGE = 10;

const PAGE_BUTTON =
  "inline-flex h-8 min-w-8 items-center justify-center rounded-[6px] border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 transition-colors duration-200 hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue/50 disabled:pointer-events-none disabled:opacity-40";

const PAGE_BUTTON_ACTIVE =
  "border-genbi-blue bg-genbi-blue text-white hover:border-genbi-blue hover:bg-genbi-blue hover:text-white";

/** Operasi idempoten per percobaan submit; diulang aman saat jaringan gagal. */
const newOperationId = (): string => {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto)
    return crypto.randomUUID();
  // Cadangan non-kriptografis: hanya untuk idempotensi, bukan kapabilitas.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const value = Math.floor(Math.random() * 16);
    return (char === "x" ? value : (value & 0x3) | 0x8).toString(16);
  });
};

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Gagal menyimpan data Awardee. Periksa koneksi ke API lalu coba lagi.";
};

const httpStatus = (error: unknown): number | null => {
  if (typeof error !== "object" || error === null) return null;
  const status = (error as { response?: { status?: unknown } }).response?.status;
  return typeof status === "number" ? status : null;
};

type FormState = {
  membershipId: string | null;
  changeId: string | null;
  expectedEditVersion: number | null;
  baselineContentVersion: number | null;
  /** Isi baris live: dipakai untuk kolom sebelum/sesudah dan pesan konteks. */
  livePublicationStatus: CmsAwardee["publicationStatus"];
  name: string;
  position: string;
  studyProgram: string;
  divisionId: string;
};

type FieldErrors = Partial<Record<"name" | "position" | "studyProgram", string>>;

const EMPTY_FORM: FormState = {
  membershipId: null,
  changeId: null,
  expectedEditVersion: null,
  baselineContentVersion: null,
  livePublicationStatus: "DRAFT",
  name: "",
  position: "",
  studyProgram: "",
  divisionId: "",
};

/** Nilai yang dibandingkan untuk menentukan formulir "kotor". */
const formSignature = (form: FormState): string =>
  [form.name, form.position, form.studyProgram, form.divisionId].join("\u0000");

export function AwardeeManager({
  items,
  options,
  scope,
  readOnly = true,
  periodId,
}: {
  items: CmsAwardee[];
  options: CmsAwardeeOptions;
  scope: CmsAwardeeScope;
  readOnly?: boolean;
  periodId: string;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(DEFAULT_PER_PAGE);
  const [form, setForm] = useState<FormState | null>(null);
  const [baselineSignature, setBaselineSignature] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [history, setHistory] = useState<{
    membershipId: string;
    rows: CmsMembershipChange[];
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [unsavedWarning, setUnsavedWarning] = useState(false);
  const errorSummaryRef = useRef<HTMLDivElement | null>(null);
  /*
   * Satu operationId per penyimpanan entri baru: percobaan ulang setelah
   * jaringan terputus memakai kunci yang sama, jadi server mengembalikan
   * usulan yang sama alih-alih membuat entri kedua.
   */
  const createOperationRef = useRef<string | null>(null);

  const dirty =
    form !== null && formSignature(form) !== baselineSignature;

  const activeProposals = useMemo(
    () => items.filter((item) => item.activeChange),
    [items],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) =>
      `${item.name} ${item.position} ${item.division?.name ?? ""} ${
        item.studyProgram
      } ${item.activeChange?.statusLabel ?? ""}`
        .toLowerCase()
        .includes(needle),
    );
  }, [items, query]);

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

  /** Nilai formulir dari usulan aktif (bila ada) atau dari baris live. */
  const openEdit = (item: CmsAwardee) => {
    const proposal = item.activeChange;
    const next: FormState = {
      membershipId: item.id,
      changeId: proposal?.id ?? null,
      expectedEditVersion: proposal?.editVersion ?? null,
      baselineContentVersion: item.contentVersion,
      livePublicationStatus: item.publicationStatus,
      /*
       * Draft yang sudah ada ditampilkan apa adanya supaya operator melanjutkan
       * pekerjaannya, bukan menyalin ulang nilai live dan kehilangan suntingan.
       */
      name: proposal?.name ?? item.name,
      position: proposal?.position ?? item.position,
      studyProgram: proposal?.studyProgram ?? item.studyProgram,
      divisionId: (proposal?.divisionId ?? item.divisionId) ?? "",
    };
    setForm(next);
    setBaselineSignature(formSignature(next));
    setError(null);
    setMessage(null);
    setConflict(null);
    setFieldErrors({});
    setUnsavedWarning(false);
    createOperationRef.current = null;
  };

  const openCreate = () => {
    const next: FormState = { ...EMPTY_FORM };
    setForm(next);
    setBaselineSignature(formSignature(next));
    setError(null);
    setMessage(null);
    setConflict(null);
    setFieldErrors({});
    setUnsavedWarning(false);
    createOperationRef.current = newOperationId();
  };

  /**
   * Tutup editor. Nilai yang belum disimpan TIDAK hilang diam-diam: operator
   * diberi peringatan eksplisit dan dapat kembali menyimpan.
   */
  const requestClose = () => {
    if (dirty) {
      setUnsavedWarning(true);
      return;
    }
    setForm(null);
    setUnsavedWarning(false);
  };

  const payloadOf = (state: FormState): AwardeeWritePayload => ({
    name: state.name.trim(),
    position: state.position.trim(),
    studyProgram: state.studyProgram.trim(),
    divisionId: state.divisionId || null,
  });

  const validate = (state: FormState): FieldErrors => {
    const errors: FieldErrors = {};
    if (!state.name.trim()) errors.name = "Nama wajib diisi.";
    if (!state.position.trim()) errors.position = "Jabatan wajib diisi.";
    if (!state.studyProgram.trim())
      errors.studyProgram = "Program studi wajib diisi.";
    return errors;
  };

  const focusSummary = () => {
    // Error ringkas difokuskan supaya pengguna keyboard tahu ada yang gagal.
    requestAnimationFrame(() => errorSummaryRef.current?.focus());
  };

  const save = async (): Promise<CmsMembershipChange | null> => {
    if (!form) return null;
    const errors = validate(form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setError("Lengkapi kolom yang ditandai sebelum menyimpan.");
      focusSummary();
      return null;
    }

    setBusy(true);
    setError(null);
    setConflict(null);
    try {
      const saved = form.membershipId
        ? await saveCmsAwardeeChange({
            membershipId: form.membershipId,
            changeId: form.changeId,
            fields: payloadOf(form),
            expectedEditVersion: form.expectedEditVersion ?? undefined,
            baselineContentVersion: form.baselineContentVersion ?? undefined,
          })
        : await createCmsAwardee(
            payloadOf(form),
            createOperationRef.current ?? undefined,
          );

      /*
       * Formulir tetap terbuka dan berpindah ke usulan yang baru disimpan,
       * sehingga "simpan lalu pratinjau" dan kembali ke editor mempertahankan
       * catatan yang sama.
       */
      setForm((current) =>
        current
          ? {
              ...current,
              changeId: saved.id,
              expectedEditVersion: saved.editVersion,
              membershipId: saved.membershipId,
            }
          : current,
      );
      setBaselineSignature(formSignature(form));
      setMessage(
        form.livePublicationStatus === "PUBLISHED" || form.membershipId
          ? "Perubahan tersimpan sebagai usulan. Versi publik tetap tayang sampai admin global menyetujui."
          : "Awardee baru tersimpan sebagai Draft usulan. Ajukan agar disetujui admin global.",
      );
      createOperationRef.current = null;
      router.refresh();
      return saved;
    } catch (err) {
      const status = httpStatus(err);
      if (status === 409) {
        setConflict(
          `${extractMessage(err)} Muat ulang halaman untuk mengambil versi terbaru sebelum menyimpan lagi.`,
        );
      } else {
        setError(extractMessage(err));
      }
      focusSummary();
      return null;
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await save();
  };

  /**
   * Simpan lalu buka pratinjau direktori dengan usulan ini dipilih.
   *
   * Menyimpan TIDAK PERNAH mengajukan atau menerbitkan; pratinjau hanya
   * membaca. Membuka tab baru membuat formulir di tab ini tetap utuh saat
   * operator kembali dari pratinjau.
   */
  const saveAndPreview = async () => {
    const saved = await save();
    if (!saved) return;
    const params = new URLSearchParams({
      periodId,
      changeId: saved.id,
    });
    window.open(`/admin/awardee/pratinjau?${params.toString()}`, "_blank");
  };

  const submit = async (change: CmsMembershipChange) => {
    setBusy(true);
    setError(null);
    setConflict(null);
    try {
      await submitCmsAwardeeChange(change.id, change.editVersion);
      setMessage("Usulan diajukan untuk disetujui admin global.");
      setForm(null);
      setUnsavedWarning(false);
      router.refresh();
    } catch (err) {
      if (httpStatus(err) === 409) {
        setConflict(`${extractMessage(err)} Muat ulang data sebelum mencoba lagi.`);
      } else {
        setError(extractMessage(err));
      }
      focusSummary();
    } finally {
      setBusy(false);
    }
  };

  const cancelProposal = async (change: CmsMembershipChange) => {
    const reason = window.prompt(
      "Alasan membatalkan usulan ini (wajib diisi):",
      "",
    );
    if (!reason || !reason.trim()) return;
    setBusy(true);
    setError(null);
    setConflict(null);
    try {
      await cancelCmsAwardeeChange({
        changeId: change.id,
        reason: reason.trim(),
        expectedEditVersion: change.editVersion,
      });
      setMessage("Usulan dibatalkan. Data terbit tidak berubah.");
      setForm(null);
      setUnsavedWarning(false);
      router.refresh();
    } catch (err) {
      setError(extractMessage(err));
      focusSummary();
    } finally {
      setBusy(false);
    }
  };

  const loadHistory = async (membershipId: string) => {
    if (history?.membershipId === membershipId) {
      setHistory(null);
      return;
    }
    setHistory({ membershipId, rows: [], loading: true, error: null });
    try {
      const rows = await getCmsAwardeeChangeHistory(membershipId);
      setHistory({ membershipId, rows, loading: false, error: null });
    } catch (err) {
      setHistory({
        membershipId,
        rows: [],
        loading: false,
        error: extractMessage(err),
      });
    }
  };

  const readOnlyNotice = scope.readOnlyReason;

  return (
    <div className="space-y-4">
      <section className={`${SURFACE} p-4 md:p-5`}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <label className={LABEL_CLEAN} htmlFor="awardee-cari">
              Cari
            </label>
            <input
              id="awardee-cari"
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              placeholder="Nama, jabatan, divisi, prodi, atau status usulan"
              className={`${FIELD_CLEAN} mt-1`}
            />
          </div>
          <button
            type="button"
            disabled={readOnly}
            onClick={openCreate}
            title={readOnly ? (readOnlyNotice ?? undefined) : undefined}
            className={BTN_CLEAN_PRIMARY}
          >
            <Plus className="h-4 w-4" aria-hidden />
            Tambah Awardee
          </button>
          <a
            href={`/admin/awardee/pratinjau?periodId=${encodeURIComponent(periodId)}`}
            target="_blank"
            rel="noreferrer"
            className={BTN_CLEAN_SECONDARY}
          >
            <Eye className="h-4 w-4" aria-hidden />
            Pratinjau direktori
          </a>
        </div>

        {/* Alasan hanya-baca dijelaskan, bukan sekadar tombol yang hilang. */}
        {readOnly && readOnlyNotice ? (
          <p className={`${SURFACE_MUTED} mt-4 p-3 text-xs leading-relaxed text-slate-600`}>
            {readOnlyNotice} Histori Komisariat ini tetap dapat dibaca tanpa
            batas periode.
          </p>
        ) : null}

        {activeProposals.length > 0 ? (
          <p className="mt-4 text-xs text-slate-500">
            {activeProposals.length} Awardee memiliki usulan aktif. Data terbit
            tetap tayang sampai usulan disetujui.
          </p>
        ) : null}
      </section>

      {conflict ? (
        <div
          role="alert"
          className={`${SURFACE} flex items-start gap-2 border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-800`}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{conflict}</span>
        </div>
      ) : null}

      {error ? (
        <div
          ref={errorSummaryRef}
          tabIndex={-1}
          role="alert"
          className={`${SURFACE} border-red-200 bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-700`}
        >
          {error}
        </div>
      ) : null}

      {message ? (
        <p
          role="status"
          className={`${SURFACE} border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-relaxed text-emerald-700`}
        >
          {message}
        </p>
      ) : null}

      {form ? (
        <section className={`${SURFACE} p-4 md:p-6`}>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {form.membershipId ? "Ubah Awardee" : "Tambah Awardee"}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  {form.livePublicationStatus === "PUBLISHED"
                    ? "Entri ini sudah terbit. Perubahan disimpan sebagai usulan terpisah dan versi publik tetap tampil sampai disetujui."
                    : "Perubahan disimpan sebagai draft usulan, lalu diajukan untuk disetujui admin global."}
                </p>
              </div>
              {dirty ? (
                <span className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`}>
                  Belum disimpan
                </span>
              ) : null}
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className={LABEL_CLEAN} htmlFor="awardee-nama">
                  Nama
                </label>
                <input
                  id="awardee-nama"
                  value={form.name}
                  maxLength={191}
                  disabled={busy}
                  aria-invalid={Boolean(fieldErrors.name)}
                  aria-describedby={fieldErrors.name ? "awardee-nama-error" : undefined}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                  className={`${FIELD_CLEAN} mt-1`}
                />
                {fieldErrors.name ? (
                  <p id="awardee-nama-error" className="mt-1 text-xs font-medium text-red-600">
                    {fieldErrors.name}
                  </p>
                ) : null}
              </div>
              <div>
                <label className={LABEL_CLEAN} htmlFor="awardee-jabatan">
                  Jabatan
                </label>
                <input
                  id="awardee-jabatan"
                  value={form.position}
                  maxLength={191}
                  disabled={busy}
                  aria-invalid={Boolean(fieldErrors.position)}
                  aria-describedby={
                    fieldErrors.position ? "awardee-jabatan-error" : undefined
                  }
                  onChange={(event) =>
                    setForm({ ...form, position: event.target.value })
                  }
                  className={`${FIELD_CLEAN} mt-1`}
                />
                {fieldErrors.position ? (
                  <p
                    id="awardee-jabatan-error"
                    className="mt-1 text-xs font-medium text-red-600"
                  >
                    {fieldErrors.position}
                  </p>
                ) : null}
              </div>
              <div>
                <label className={LABEL_CLEAN} htmlFor="awardee-divisi">
                  Divisi
                </label>
                <select
                  id="awardee-divisi"
                  value={form.divisionId}
                  disabled={busy}
                  onChange={(event) =>
                    setForm({ ...form, divisionId: event.target.value })
                  }
                  className={`${FIELD_CLEAN} mt-1`}
                >
                  <option value="">(tanpa divisi)</option>
                  {options.divisions.map((division) => (
                    <option key={division.id} value={division.id}>
                      {division.name}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-slate-500">
                  Anggota tanpa Divisi sah dan ditampilkan sebagai &ldquo;-&rdquo;
                  di halaman publik.
                </p>
              </div>
              <div>
                <label className={LABEL_CLEAN} htmlFor="awardee-prodi">
                  Program studi
                </label>
                <input
                  id="awardee-prodi"
                  value={form.studyProgram}
                  maxLength={191}
                  disabled={busy}
                  aria-invalid={Boolean(fieldErrors.studyProgram)}
                  aria-describedby={
                    fieldErrors.studyProgram ? "awardee-prodi-error" : undefined
                  }
                  onChange={(event) =>
                    setForm({ ...form, studyProgram: event.target.value })
                  }
                  className={`${FIELD_CLEAN} mt-1`}
                />
                {fieldErrors.studyProgram ? (
                  <p
                    id="awardee-prodi-error"
                    className="mt-1 text-xs font-medium text-red-600"
                  >
                    {fieldErrors.studyProgram}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={busy}
                className={BTN_CLEAN_PRIMARY}
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : null}
                {busy ? "Menyimpan..." : "Simpan draft"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveAndPreview()}
                className={BTN_CLEAN_SECONDARY}
              >
                <Eye className="h-4 w-4" aria-hidden />
                Simpan &amp; pratinjau
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={requestClose}
                className={BTN_CLEAN_SECONDARY}
              >
                <X className="h-4 w-4" aria-hidden />
                Tutup
              </button>
            </div>

            {unsavedWarning ? (
              <div
                role="alert"
                className="rounded-[6px] border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-800"
              >
                <p className="font-semibold">
                  Ada perubahan yang belum disimpan.
                </p>
                <p className="mt-1">
                  Simpan sebagai draft dulu, atau tutup dan kehilangan
                  perubahan ini.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void save()}
                    className={BTN_CLEAN_SMALL}
                  >
                    Simpan draft
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setForm(null);
                      setUnsavedWarning(false);
                    }}
                    className={BTN_CLEAN_SMALL}
                  >
                    Tutup tanpa menyimpan
                  </button>
                </div>
              </div>
            ) : null}
          </form>
        </section>
      ) : null}

      {filtered.length === 0 ? (
        <div className={`${SURFACE} flex flex-col items-center px-6 py-14 text-center`}>
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-genbi-light text-genbi-blue">
            <Search className="h-5 w-5" aria-hidden />
          </span>
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {items.length === 0
              ? "Belum ada data Awardee pada periode ini"
              : "Tidak ada Awardee yang cocok"}
          </p>
          <p className="mt-1 max-w-md text-sm leading-relaxed text-slate-500">
            {items.length === 0
              ? "Mulai dengan menambah entri pertama, atau pilih periode histori lain di atas."
              : "Ubah kata kunci atau bersihkan pencarian."}
          </p>
        </div>
      ) : (
        <div className={`${SURFACE} overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className={TABLE_HEAD}>
                <tr>
                  <th className="px-5 py-3 font-semibold">Nama</th>
                  <th className="px-5 py-3 font-semibold">Jabatan</th>
                  <th className="px-5 py-3 font-semibold">Divisi</th>
                  <th className="px-5 py-3 font-semibold">Prodi</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold">Usulan</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-genbi-line">
                {pageItems.map((item) => {
                  const proposal = item.activeChange;
                  return (
                    <tr key={item.id} className={TABLE_ROW}>
                      <td className="max-w-[240px] px-5 py-3.5 font-medium text-slate-900">
                        {item.name}
                        {proposal?.status === "REJECTED" &&
                        proposal.rejectionReason ? (
                          <span className="mt-0.5 block text-xs font-normal leading-relaxed text-red-700">
                            Catatan: {proposal.rejectionReason}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-5 py-3.5 text-slate-600">
                        {item.position}
                      </td>
                      <td className="px-5 py-3.5 text-slate-600">
                        {item.division?.name ?? "-"}
                      </td>
                      <td className="px-5 py-3.5 text-slate-600">
                        {item.studyProgram}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="flex flex-wrap gap-1.5">
                          <span
                            className={`${AWARDEE_STATUS_BADGE} ${awardeeStatusClass(
                              item.publicationStatus,
                            )}`}
                          >
                            {AWARDEE_STATUS_LABEL[item.publicationStatus] ??
                              item.publicationStatus}
                          </span>
                          {item.membershipStatus === "INACTIVE" ? (
                            <span className={`${ADMIN_BADGE} border-slate-200 bg-slate-100 text-slate-600`}>
                              {AWARDEE_MEMBERSHIP_LABEL.INACTIVE}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        {proposal ? (
                          <span
                            className={`${CHANGE_STATUS_BADGE} ${CHANGE_STATUS_CLASS[proposal.status]}`}
                          >
                            {CHANGE_STATUS_LABEL[proposal.status]}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void loadHistory(item.id)}
                            aria-expanded={history?.membershipId === item.id}
                            className={BTN_CLEAN_SMALL}
                          >
                            <History className="h-3.5 w-3.5" aria-hidden />
                            Riwayat
                          </button>
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => openEdit(item)}
                            className={BTN_CLEAN_SMALL}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                            {proposal ? "Lanjutkan" : "Ubah"}
                          </button>
                          {proposal && proposal.status === "DRAFT" ? (
                            <button
                              type="button"
                              disabled={readOnly || busy}
                              onClick={() => void submit(proposal)}
                              className={BTN_CLEAN_SMALL}
                            >
                              <Send className="h-3.5 w-3.5" aria-hidden />
                              Ajukan
                            </button>
                          ) : null}
                          {proposal &&
                          (proposal.status === "DRAFT" ||
                            proposal.status === "SUBMITTED") ? (
                            <button
                              type="button"
                              disabled={readOnly || busy}
                              onClick={() => void cancelProposal(proposal)}
                              className={BTN_CLEAN_SMALL}
                            >
                              <X className="h-3.5 w-3.5" aria-hidden />
                              Batalkan
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {history ? (
            <div className="border-t border-genbi-line bg-genbi-soft/40 px-5 py-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Riwayat usulan
                </h3>
                <button
                  type="button"
                  onClick={() => setHistory(null)}
                  className={BTN_CLEAN_SMALL}
                >
                  Tutup riwayat
                </button>
              </div>
              {history.loading ? (
                <p className="mt-3 flex items-center gap-2 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Memuat riwayat...
                </p>
              ) : history.error ? (
                /* Gagal memuat dibedakan dari riwayat kosong. */
                <p className="mt-3 text-sm leading-relaxed text-red-700" role="alert">
                  {history.error} Riwayat ini tidak dapat dipastikan kosong.
                </p>
              ) : history.rows.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">
                  Belum ada usulan tercatat untuk Awardee ini.
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {history.rows.map((row) => (
                    <li
                      key={row.id}
                      className="rounded-[6px] border border-genbi-line bg-white px-3.5 py-2.5"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`${CHANGE_STATUS_BADGE} ${CHANGE_STATUS_CLASS[row.status]}`}
                        >
                          {CHANGE_STATUS_LABEL[row.status]}
                        </span>
                        <span className="text-xs font-semibold text-slate-700">
                          {row.kindLabel}
                        </span>
                        <span className="text-xs text-slate-400">
                          {new Date(row.createdAt).toLocaleString("id-ID")}
                        </span>
                      </div>
                      <ul className="mt-1.5 space-y-0.5">
                        {row.diff
                          .filter((entry) => entry.changed)
                          .map((entry) => (
                            <li key={entry.field} className="text-xs text-slate-600">
                              <span className="font-medium">{entry.label}:</span>{" "}
                              {entry.before} → {entry.after}
                            </li>
                          ))}
                      </ul>
                      {row.rejectionReason ? (
                        <p className="mt-1 text-xs leading-relaxed text-red-700">
                          Ditolak: {row.rejectionReason}
                        </p>
                      ) : null}
                      {row.cancellationReason ? (
                        <p className="mt-1 text-xs leading-relaxed text-slate-500">
                          Dibatalkan: {row.cancellationReason}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-genbi-line px-5 py-4">
            <p className="text-xs text-slate-500">
              Menampilkan {startIndex + 1}-
              {Math.min(startIndex + perPage, filtered.length)} dari{" "}
              {filtered.length} Awardee
            </p>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500">Per halaman</span>
              <select
                value={perPage}
                onChange={(event) => {
                  setPerPage(Number(event.target.value));
                  setPage(1);
                }}
                aria-label="Jumlah per halaman"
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
                  <span key={`gap-${index}`} className="px-1 text-xs text-slate-400">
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

      {activeProposals.length > 0 ? (
        <section className={`${SURFACE} p-4`}>
          <h2 className="text-sm font-semibold text-slate-900">
            Usulan aktif pada periode ini
          </h2>
          <ul className="mt-3 space-y-2">
            {activeProposals.map((item) => {
              const proposal = item.activeChange!;
              return (
                <li
                  key={proposal.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-genbi-line px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900">
                      {proposal.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {proposal.kindLabel} ·{" "}
                      {proposal.submittedAt
                        ? `Diajukan ${new Date(proposal.submittedAt).toLocaleString("id-ID")}`
                        : "Belum diajukan"}
                    </p>
                  </div>
                  <span
                    className={`${CHANGE_STATUS_BADGE} ${CHANGE_STATUS_CLASS[proposal.status]}`}
                  >
                    {CHANGE_STATUS_LABEL[proposal.status]}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {unsavedWarning && !form ? (
        <div className={`${SURFACE} flex items-center gap-2 px-4 py-3`} role="alert">
          <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden />
          <span className="text-sm text-amber-800">
            Ada perubahan yang belum disimpan.
          </span>
          <button
            type="button"
            onClick={() => setUnsavedWarning(false)}
            className={BTN_CLEAN_SMALL}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            Kembali
          </button>
        </div>
      ) : null}
    </div>
  );
}
