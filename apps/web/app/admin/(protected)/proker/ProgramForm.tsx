"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  CalendarClock,
  FileText,
  Image as ImageIcon,
  Info,
  Loader2,
  Save,
} from "lucide-react";
import {
  createCmsProgram,
  updateCmsProgram,
  cmsProgramScheduleMode,
  type CmsProgramItem,
  type CmsProgramScheduleMode,
  type ProgramWritePayload,
} from "@/lib/services/cms-program.service";
import {
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  SURFACE_MUTED,
} from "../../ui";
import { RichTextEditor } from "../rich-text/RichTextEditor";
import {
  ProgramErrorSummary,
  ProgramFieldError,
  ProgramSavedNotice,
} from "./ProgramFormFeedback";
import { ProgramScheduleFields } from "./ProgramScheduleFields";
import { ProgramMediaManager } from "./ProgramMediaManager";

/*
 * Formulir Program Kerja manual (T09 / issue #123).
 *
 * Struktur satu formulir dengan bagian yang jelas:
 *   A. Identitas & rencana   — judul, deskripsi naratif, tujuan, format, jadwal
 *   B. Hasil                 — KPI/Target, Dampak, Evaluasi (editor bersama)
 *   C. Dokumentasi           — pengelola galeri/cover T10 (#124), tersimpan sendiri
 *   D. Dokumen               — seam T11 (Proposal/LPJ), panel baseline terpisah
 *
 * Prinsip yang dipegang:
 * - DRAFT BOLEH BELUM LENGKAP. Tombol simpan tidak pernah dinonaktifkan karena
 *   isian kurang; kelengkapan hanya diperiksa server saat pengajuan.
 * - PAYLOAD NON-DESTRUKTIF. Hanya field yang benar-benar disunting yang
 *   dikirim, sehingga konten lama tidak terhapus oleh payload yang lebih pendek.
 * - DESKRIPSI ADALAH PROSA. Tidak ada pemeriksaan kualitas semantik dan tidak
 *   ada penulisan ulang teks pengguna.
 * - PERINGATAN BELUM TERSIMPAN sebelum meninggalkan halaman dan sebelum
 *   pratinjau, supaya pratinjau tidak menampilkan data basi.
 */

/** Field yang dilacak untuk status "belum tersimpan". */
type FormState = {
  title: string;
  description: string;
  objectives: string;
  format: string;
  scheduleMode: CmsProgramScheduleMode;
  startDate: string;
  endDate: string;
  dateLabel: string;
  kpiTukTarget: string;
  dampak: string;
  evaluasi: string;
};

const initialFormState = (program?: CmsProgramItem): FormState => ({
  title: program?.namaProker ?? "",
  description: program?.deskripsiProker ?? "",
  objectives: (program?.objectives ?? []).join("\n"),
  format: program?.formatPelaksanaan ?? "",
  /*
   * Mode EFEKTIF dipakai untuk tampilan.
   *
   * Baris warisan menyimpan `scheduleMode` null, sehingga mode-nya disimpulkan
   * dari kolom jadwal yang ada (`cmsProgramScheduleMode`, aturan yang sama
   * dengan server). Tanpa langkah ini, baris "Setiap hari Senin" tampil seolah
   * belum punya jadwal dan labelnya tidak dapat disunting.
   *
   * Menyimpulkan di sini TIDAK menulis apa pun: `initial` dan `form` memakai
   * nilai yang sama, jadi tidak ada perubahan yang terdeteksi dan payload simpan
   * tidak memuat kunci jadwal sama sekali. Mode tersimpan baru ditulis ketika
   * pengguna benar-benar menyunting jadwalnya.
   */
  scheduleMode: program ? cmsProgramScheduleMode(program) : null,
  startDate: program?.startDate?.slice(0, 10) ?? "",
  endDate: program?.endDate?.slice(0, 10) ?? "",
  dateLabel: program?.dateLabel ?? "",
  kpiTukTarget: program?.kpiTukTarget ?? "",
  dampak: program?.dampak ?? "",
  evaluasi: program?.evaluasi ?? "",
});

/** Bandingkan state formulir dengan nilai awal untuk mendeteksi suntingan. */
const isDirty = (current: FormState, initial: FormState): boolean =>
  (Object.keys(current) as Array<keyof FormState>).some(
    (key) => current[key] !== initial[key],
  );

type ApiFieldErrors = Record<string, string[]>;

const extractError = (
  error: unknown,
): { message: string; fields: ApiFieldErrors } => {
  if (typeof error === "object" && error !== null) {
    const payload = (
      error as {
        response?: {
          data?: { error?: { message?: string; fields?: ApiFieldErrors } };
        };
      }
    ).response?.data?.error;
    const fields = payload?.fields;
    if (typeof payload?.message === "string" && payload.message.length > 0)
      return {
        message: payload.message,
        fields: fields && typeof fields === "object" ? fields : {},
      };
  }
  return {
    message:
      "Gagal menyimpan Program Kerja. Periksa koneksi ke API lalu coba lagi.",
    fields: {},
  };
};

/** Bentuk aksi yang dijalankan setelah simpan berhasil. */
type AfterSave = "stay" | "preview";

export function ProgramForm({
  program,
  canManage = true,
  scope,
}: {
  program?: CmsProgramItem;
  canManage?: boolean;
  /**
   * Konteks penugasan terkunci (Komisariat–Periode–Divisi) untuk ditampilkan
   * sebagai keterangan. Nilai ini TIDAK pernah dikirim balik ke server.
   */
  scope?: {
    commissariatName: string | null;
    periodLabel: string | null;
    periodOpen: boolean;
    divisionName: string | null;
  } | null;
}) {
  const router = useRouter();
  const initial = useMemo(() => initialFormState(program), [program]);
  const [form, setForm] = useState<FormState>(initial);
  const [busy, setBusy] = useState<AfterSave | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ApiFieldErrors>({});
  const summaryRef = useRef<HTMLDivElement>(null);

  const editing = Boolean(program);
  const editable =
    canManage &&
    (!program || ["DRAFT", "REJECTED"].includes(program.publicationStatus));
  const dirty = isDirty(form, initial);

  const set = useCallback(<K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    // Galat kolom dibersihkan begitu pengguna menyentuhnya lagi.
    setFieldErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  /*
   * Peringatan sebelum meninggalkan halaman dengan suntingan belum tersimpan.
   * `beforeunload` menangani tutup tab/muat ulang; navigasi dalam aplikasi
   * ditangani tombol Batal yang meminta konfirmasi.
   */
  useEffect(() => {
    if (!editable || !dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Sebagian peramban masih memakai returnValue.
      event.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty, editable]);

  const objectiveLines = useMemo(
    () =>
      form.objectives
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    [form.objectives],
  );

  /**
   * Payload tulis.
   *
   * Saat menyunting, HANYA field yang berubah yang dikirim. Ini yang membuat
   * simpan tidak destruktif: field baru yang belum dikenal formulir ini (mis.
   * galeri/cover dari T10) tidak ikut dikirim, sehingga tidak terhapus.
   */
  const buildPayload = useCallback((): ProgramWritePayload => {
    const payload: ProgramWritePayload = {
      title: form.title.trim(),
      description: form.description.trim(),
      format: form.format.trim(),
      objectives: objectiveLines,
      kpiTukTarget: form.kpiTukTarget,
      dampak: form.dampak,
      evaluasi: form.evaluasi,
      scheduleMode: form.scheduleMode,
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      dateLabel: form.dateLabel.trim() || null,
    };
    if (!editing) return payload;

    const changed: ProgramWritePayload = {};
    if (form.title.trim() !== initial.title.trim()) changed.title = payload.title;
    if (form.description.trim() !== initial.description.trim())
      changed.description = payload.description;
    if (form.format.trim() !== initial.format.trim()) changed.format = payload.format;
    if (form.objectives !== initial.objectives) changed.objectives = payload.objectives;
    if (form.kpiTukTarget !== initial.kpiTukTarget)
      changed.kpiTukTarget = payload.kpiTukTarget;
    if (form.dampak !== initial.dampak) changed.dampak = payload.dampak;
    if (form.evaluasi !== initial.evaluasi) changed.evaluasi = payload.evaluasi;
    if (form.scheduleMode !== initial.scheduleMode || form.startDate !== initial.startDate || form.endDate !== initial.endDate || form.dateLabel !== initial.dateLabel) {
      changed.scheduleMode = payload.scheduleMode;
      changed.startDate = payload.startDate;
      changed.endDate = payload.endDate;
      changed.dateLabel = payload.dateLabel;
    }
    return changed;
  }, [editing, form, initial, objectiveLines]);

  const submit = async (after: AfterSave) => {
    if (!editable) return;
    setBusy(after);
    setError(null);
    setMessage(null);
    setFieldErrors({});
    try {
      const payload = buildPayload();
      let id = program?.id;
      if (editing && program) {
        await updateCmsProgram(program.id, payload);
      } else {
        const created = await createCmsProgram(payload);
        id = created.id;
      }
      /*
       * Pratinjau SELALU didahului simpan draft, dan simpan draft TIDAK PERNAH
       * menerbitkan: status publikasi tidak disentuh jalur ini.
       */
      if (after === "preview" && id) {
        router.push(`/admin/proker/${id}/pratinjau`);
        return;
      }
      setMessage(
        editing ? "Perubahan tersimpan sebagai draft." : "Draft tersimpan.",
      );
      if (!editing && id) {
        router.replace(`/admin/proker/${id}`);
        router.refresh();
        return;
      }
      router.refresh();
    } catch (err) {
      const extracted = extractError(err);
      setError(extracted.message);
      setFieldErrors(extracted.fields);
      if (Object.keys(extracted.fields).length > 0) summaryRef.current?.focus();
    } finally {
      setBusy(null);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit("stay");
  };

  const leave = () => {
    if (dirty && !window.confirm("Ada perubahan yang belum tersimpan. Tinggalkan halaman ini?"))
      return;
    router.push("/admin/proker");
  };

  const fieldError = (key: string) => fieldErrors[key];
  const describedBy = (key: string) =>
    fieldError(key) ? `proker-${key}-error` : undefined;

  const lockedScope = scope ?? null;
  const mode = form.scheduleMode;

  return (
    <form onSubmit={onSubmit} className="space-y-6" noValidate>
      <div ref={summaryRef} tabIndex={-1} className="outline-none">
        <ProgramErrorSummary
          errors={fieldErrors}
          onFocusField={(field) => {
            const target = document.getElementById(`proker-${field}`);
            target?.focus();
            target?.scrollIntoView({ block: "center", behavior: "smooth" });
          }}
        />
      </div>

      {error && !Object.keys(fieldErrors).length && (
        <p
          role="alert"
          className="rounded-[6px] border border-red-200 bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-700"
        >
          {error}
        </p>
      )}
      <ProgramSavedNotice message={message} />

      {/* ---------------------------------------------------------------- */}
      {/* Konteks penugasan terkunci                                       */}
      {/* ---------------------------------------------------------------- */}
      {lockedScope && (
        <section aria-label="Konteks penugasan" className={`${SURFACE_MUTED} p-4`}>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Konteks penugasan (terkunci dari akun)
          </h2>
          <dl className="mt-2 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-slate-500">Komisariat</dt>
              <dd className="font-semibold text-slate-900">
                {lockedScope.commissariatName ?? "Belum tertaut"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Periode</dt>
              <dd className="font-semibold text-slate-900">
                {lockedScope.periodLabel ?? "Belum tertaut"}
                {lockedScope.periodOpen ? null : (
                  <span className="ml-2 font-normal text-amber-700">(ditutup)</span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Divisi</dt>
              <dd className="font-semibold text-slate-900">
                {lockedScope.divisionName ?? "Belum tertaut"}
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-xs leading-relaxed text-slate-500">
            Nilai ini tidak dapat diubah dari formulir; Program Kerja selalu
            masuk ke Komisariat, Periode, dan Divisi penugasan akun Anda.
          </p>
        </section>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* A. Identitas & rencana                                           */}
      {/* ---------------------------------------------------------------- */}
      <section className={`${SURFACE} p-5 md:p-6`} aria-labelledby="bagian-identitas">
        <h2
          id="bagian-identitas"
          className="text-sm font-semibold text-slate-900"
        >
          A. Identitas &amp; rencana
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Judul, deskripsi naratif, tujuan, format pelaksanaan, dan jadwal.
          Draft boleh disimpan walau bagian ini belum lengkap.
        </p>

        <div className="mt-5 space-y-5">
          <div>
            <label className={LABEL_CLEAN} htmlFor="proker-title">
              Judul Program Kerja
            </label>
            <input
              id="proker-title"
              value={form.title}
              maxLength={160}
              disabled={!editable}
              aria-invalid={Boolean(fieldError("title")) || undefined}
              aria-describedby={describedBy("title")}
              onChange={(event) => set("title", event.target.value)}
              className={`${FIELD_CLEAN} mt-1`}
            />
            <ProgramFieldError id="proker-title-error" messages={fieldError("title")} />
          </div>

          <div>
            <label className={LABEL_CLEAN} htmlFor="proker-description">
              Deskripsi kegiatan
            </label>
            <textarea
              id="proker-description"
              value={form.description}
              rows={6}
              maxLength={20000}
              disabled={!editable}
              aria-invalid={Boolean(fieldError("description")) || undefined}
              aria-describedby={describeDescription(describedBy("description"))}
              onChange={(event) => set("description", event.target.value)}
              className={`${FIELD_CLEAN} mt-1`}
              placeholder="Tuliskan latar belakang dan rencana kegiatan dalam paragraf."
            />
            <p id="proker-description-hint" className="mt-1 text-xs leading-relaxed text-slate-400">
              Paragraf naratif biasa — bukan daftar dan bukan HTML. Isi Anda
              tidak diubah atau dinilai otomatis.
            </p>
            <ProgramFieldError
              id="proker-description-error"
              messages={fieldError("description")}
            />
          </div>

          <div>
            <label className={LABEL_CLEAN} htmlFor="proker-objectives">
              Tujuan (satu per baris)
            </label>
            <textarea
              id="proker-objectives"
              value={form.objectives}
              rows={4}
              disabled={!editable}
              aria-invalid={Boolean(fieldError("objectives")) || undefined}
              aria-describedby={describedBy("objectives")}
              onChange={(event) => set("objectives", event.target.value)}
              className={`${FIELD_CLEAN} mt-1`}
            />
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Tampil sebagai daftar butir di halaman publik.
            </p>
            <ProgramFieldError
              id="proker-objectives-error"
              messages={fieldError("objectives")}
            />
          </div>

          <div>
            <label className={LABEL_CLEAN} htmlFor="proker-format">
              Format pelaksanaan
            </label>
            <input
              id="proker-format"
              value={form.format}
              maxLength={120}
              placeholder="mis. Offline, Online, Hybrid"
              disabled={!editable}
              aria-invalid={Boolean(fieldError("format")) || undefined}
              aria-describedby={describedBy("format")}
              onChange={(event) => set("format", event.target.value)}
              className={`${FIELD_CLEAN} mt-1`}
            />
            <ProgramFieldError id="proker-format-error" messages={fieldError("format")} />
          </div>

          <ProgramScheduleFields
            mode={mode}
            startDate={form.startDate}
            endDate={form.endDate}
            dateLabel={form.dateLabel}
            disabled={!editable}
            errors={fieldErrors}
            onChange={(field, value) => {
              /*
               * `scheduleMode` punya tipe sendiri (union + null), sedangkan tiga
               * kolom lainnya adalah teks. Pemisahan ini menjaga tipe tetap
               * tepat tanpa `any`, dan `null` dari pemilih mode diterjemahkan
               * menjadi mode "belum ditentukan".
               */
              if (field === "scheduleMode") {
                set("scheduleMode", (value as CmsProgramScheduleMode) ?? null);
                return;
              }
              set(field, value ?? "");
            }}
          />
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* B. Hasil                                                         */}
      {/* ---------------------------------------------------------------- */}
      <section className={`${SURFACE} p-5 md:p-6`} aria-labelledby="bagian-hasil">
        <h2 id="bagian-hasil" className="text-sm font-semibold text-slate-900">
          B. Hasil
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          KPI/Target diisi saat perencanaan. Dampak dan Evaluasi biasanya baru
          terisi setelah kegiatan berlangsung — keduanya tidak diwajibkan untuk
          mengajukan Program Kerja.
        </p>

        <div className="mt-5 space-y-6">
          <RichTextField
            id="proker-kpiTukTarget"
            label="KPI / Target"
            required
            hint="Tulis sebagai paragraf, daftar poin, atau daftar bernomor. Enter melanjutkan daftar; Enter pada butir kosong mengakhirinya."
            value={form.kpiTukTarget}
            error={fieldError("kpiTukTarget")}
            disabled={!editable}
            onChange={(html) => set("kpiTukTarget", html)}
          />
          <RichTextField
            id="proker-dampak"
            label="Dampak"
            hint="Hasil yang dirasakan sasaran kegiatan. Boleh dikosongkan selama kegiatan belum berlangsung."
            value={form.dampak}
            error={fieldError("dampak")}
            disabled={!editable}
            onChange={(html) => set("dampak", html)}
          />
          <RichTextField
            id="proker-evaluasi"
            label="Evaluasi"
            hint="Catatan evaluasi setelah kegiatan. Boleh dikosongkan pada tahap perencanaan."
            value={form.evaluasi}
            error={fieldError("evaluasi")}
            disabled={!editable}
            onChange={(html) => set("evaluasi", html)}
          />
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* C. Dokumentasi — pengelola galeri/cover T10 (#124)               */}
      {/* ---------------------------------------------------------------- */}
      <section className={`${SURFACE} p-5 md:p-6`} aria-labelledby="bagian-dokumentasi">
        <h2
          id="bagian-dokumentasi"
          className="flex items-center gap-2 text-sm font-semibold text-slate-900"
        >
          <ImageIcon className="h-4 w-4 text-genbi-blue" aria-hidden />
          C. Dokumentasi
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Sampai enam gambar berurutan, salah satunya menjadi cover pada daftar
          Program Kerja. Cover tetap menjadi anggota galeri dan bukan gambar
          tambahan.
        </p>
        {editing && program ? (
          <div className="mt-4">
            {/*
              Pengelola galeri menyimpan perubahannya sendiri (unggah, urutan,
              cover, hapus) dan TIDAK ikut ke dalam payload teks di atas.
              Pemisahan ini disengaja: satu unggahan gagal tidak boleh
              membatalkan suntingan judul/jadwal, dan sebaliknya menyimpan teks
              tidak boleh mengklaim galeri tersimpan.
            */}
            <ProgramMediaManager
              program={program}
              canManage={canManage}
              disabledReason={
                !canManage
                  ? "Hanya sekretaris divisi pemilik Program Kerja ini yang dapat mengubah galerinya."
                  : !editable
                    ? `Program Kerja berstatus ${program.publicationStatus} tidak dapat diubah langsung. Perubahan media pada program terbit diajukan lewat revisi.`
                    : null
              }
            />
          </div>
        ) : (
          <div
            className={`${SURFACE_MUTED} mt-4 flex flex-col items-center justify-center border-dashed px-6 py-10 text-center`}
          >
            <ImageIcon className="h-7 w-7 text-slate-300" aria-hidden />
            <p className="mt-3 text-sm font-medium text-slate-500">
              Simpan draft terlebih dahulu sebelum menambahkan dokumentasi.
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-400">
              <Info className="h-3.5 w-3.5" aria-hidden />
              Program Kerja tanpa foto tetap dapat diajukan.
            </p>
          </div>
        )}
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* D. Dokumen — seam T11                                            */}
      {/* ---------------------------------------------------------------- */}
      <section className={`${SURFACE} p-5 md:p-6`} aria-labelledby="bagian-dokumen">
        <h2
          id="bagian-dokumen"
          className="flex items-center gap-2 text-sm font-semibold text-slate-900"
        >
          <FileText className="h-4 w-4 text-genbi-blue" aria-hidden />
          D. Dokumen
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Proposal dan LPJ bersifat privat dan hanya dapat diunduh akun CMS yang
          berhak. Format PDF maksimal 10 MB.
        </p>
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          Panel unggah, ganti, dan unduh Proposal/LPJ berada pada{" "}
          <span className="font-semibold text-slate-700">panel dokumen</span> di
          halaman kelola Program Kerja ini, di bawah bagian Kelola isi. Setelah
          Program Kerja terbit, penggantian dokumen disimpan sebagai usulan yang
          menunggu revisi disetujui; dokumen yang tayang tidak berubah lebih dulu.
        </p>
        {!editing ? (
          <p className="mt-2 text-xs leading-relaxed text-slate-500">
            Simpan draft terlebih dahulu bila ingin mengunggah Proposal dari
            panel dokumen; sebelum tersimpan, panel itu belum tersedia.
          </p>
        ) : null}
        {/*
          Unggahan Proposal TIDAK diwajibkan sebelum mengajukan, dan LPJ TIDAK
          PERNAH diwajibkan pada draft: server hanya memeriksa judul, deskripsi,
          KPI/Target, format, dan jadwal saat transisi SUBMITTED
          (`assertSubmittable`). Salinan tombol unggah hidup di `ProgramArtifacts`
          (panel dokumen) supaya berkas tidak diunggah dari dua tempat berbeda.
          Salinan ini TIDAK boleh menyebut syarat yang tidak ditegakkan server.
        */}
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* Aksi                                                             */}
      {/* ---------------------------------------------------------------- */}
      <div className="sticky bottom-0 -mx-4 border-t border-genbi-line bg-white/95 px-4 py-3 backdrop-blur md:mx-0 md:rounded-[10px] md:border">
        <div className="flex flex-wrap items-center gap-3">
          {editable && (
            <>
              <button
                type="submit"
                disabled={busy !== null || !dirty}
                className={BTN_CLEAN_PRIMARY}
              >
                {busy === "stay" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Save className="h-4 w-4" aria-hidden />
                )}
                {busy === "stay"
                  ? "Menyimpan..."
                  : editing
                    ? "Simpan draft"
                    : "Simpan draft"}
              </button>
              <button
                type="button"
                disabled={busy !== null || !dirty}
                onClick={() => void submit("preview")}
                className={BTN_CLEAN_SECONDARY}
              >
                {busy === "preview" && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                )}
                Simpan draft &amp; pratinjau
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={leave}
                className={BTN_CLEAN_SECONDARY}
              >
                Batal
              </button>
              <p className="text-xs leading-relaxed text-slate-500">
                {dirty
                  ? "Ada perubahan belum tersimpan."
                  : "Belum ada perubahan pada formulir."}
              </p>
            </>
          )}
          {!editable && program && (
            <p className="text-xs leading-relaxed text-slate-500">
              {canManage
                ? `Program Kerja berstatus ${program.publicationStatus} tidak dapat disunting dari formulir ini.`
                : "Hanya sekretaris divisi pemilik Program Kerja ini yang dapat menyuntingnya."}
            </p>
          )}
        </div>
        {/*
          Pratinjau selalu didahului simpan draft. Menyimpan untuk pratinjau
          TIDAK PERNAH mengajukan atau menerbitkan Program Kerja.
        */}
        {editable && (
          <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-slate-400">
            <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            Menyimpan tidak mengajukan atau menerbitkan apa pun, dan tidak
            mengubah status pelaksanaan kegiatan.
          </p>
        )}
      </div>
    </form>
  );
}

/**
 * Satu field teks kaya beserta label, petunjuk, dan galat inline.
 *
 * `key` pada editor dikunci dari nilai AWAL field (`initialHtml`) supaya
 * instance editor tidak pernah dibuat ulang saat pengguna mengetik — membuat
 * ulang berarti kursor melompat dan riwayat undo hilang. Penguncian ini juga
 * yang membuat berpindah record memuat ulang editor dengan benar.
 */
function RichTextField({
  id,
  label,
  hint,
  value,
  error,
  disabled,
  onChange,
  required = false,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  error?: string[];
  disabled: boolean;
  onChange: (html: string) => void;
  required?: boolean;
}) {
  /*
   * Kunci editor diambil SEKALI dari nilai saat komponen pertama dirender, lalu
   * tidak pernah berubah. Membacanya dari `value` setiap render akan membuat
   * editor dibuat ulang di tengah pengetikan (kursor melompat, undo hilang),
   * sedangkan `useRef(...).current` saat render dilarang React karena nilainya
   * belum tentu terpasang pada render pertama.
   *
   * `useState` dengan initializer adalah bentuk yang benar: nilainya tetap
   * stabil lintas render, dan berpindah record tetap memuat ulang editor karena
   * komponen ini di-`key` oleh pemanggilnya.
   */
  const [editorKey] = useState(() => `${id}:${value}`);
  const describedBy = error ? `${id}-error` : `${id}-hint`;
  return (
    <div>
      <span className={LABEL_CLEAN}>
        {label}
        {required ? (
          <span className="ml-1 font-normal text-slate-400">
            (wajib saat diajukan)
          </span>
        ) : (
          <span className="ml-1 font-normal text-slate-400">(opsional)</span>
        )}
      </span>
      <div className="mt-1">
        <RichTextEditor
          key={editorKey}
          id={id}
          label={label}
          describedBy={describedBy}
          invalid={Boolean(error)}
          disabled={disabled}
          initialHtml={value}
          onChange={onChange}
          minHeightClass="min-h-[180px]"
        />
      </div>
      <p id={`${id}-hint`} className="mt-1 text-xs leading-relaxed text-slate-400">
        {hint}
      </p>
      <ProgramFieldError id={`${id}-error`} messages={error} />
    </div>
  );
}

/**
 * Deskripsi tidak boleh kehilangan petunjuk "paragraf naratif" ketika ada galat;
 * karena itu kedua id digabung untuk `aria-describedby`.
 */
const describeDescription = (errorId: string | undefined): string =>
  errorId ? `proker-description-hint ${errorId}` : "proker-description-hint";

export default ProgramForm;
