"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import {
  CMS_PROGRAM_MEDIA_LIMITS_FALLBACK,
  cmsProgramGalleryCanSave,
  cmsProgramMediaLimitHint,
  deleteCmsProgramMedia,
  getCmsProgramMedia,
  updateCmsProgramGallery,
  uploadCmsProgramMedia,
  type CmsProgramItem,
  type CmsProgramMediaImage,
  type CmsProgramMediaLimits,
  type CmsProgramMediaState,
} from "@/lib/services/cms-program.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE_MUTED,
} from "../../ui";
import { programMediaSrc } from "@/lib/utils";

/*
 * Pengelola galeri + cover Program Kerja (T10 / issue #124).
 *
 * Keputusan yang membentuk seluruh komponen ini:
 *
 * 1. SATU BERKAS PER PERMINTAAN. Setiap berkas punya statusnya sendiri
 *    (menunggu / mengunggah / berhasil / gagal) dan tombol ulangnya sendiri,
 *    sehingga satu kegagalan tidak memaksa operator mengulang unggahan yang
 *    sudah berhasil.
 * 2. URUTAN DAN COVER DISIMPAN BERSAMA. Mengubah urutan atau memilih cover
 *    hanya tersimpan lewat satu tombol "Simpan galeri", sehingga tidak ada
 *    keadaan setengah tersimpan yang tampak seperti sukses.
 * 3. TIDAK ADA SUKSES PALSU. Selama ada unggahan yang masih berjalan atau
 *    gagal, tombol simpan dinyatakan tertahan dan alasannya disebutkan; galeri
 *    tidak pernah dilaporkan tersimpan saat berkas yang diperlukan belum siap.
 * 4. COVER ADALAH ANGGOTA GALERI. Menandai cover tidak menggandakan berkas dan
 *    tidak mengubah urutan; badge "Cover" menempel pada thumbnail yang sama.
 * 5. URUTAN DAPAT DIOPERASIKAN KEYBOARD. Tombol naik/turun, bukan drag-and-drop.
 * 6. FOTO WARISAN TIDAK PERNAH DISUNTING DI TEMPAT. Anggota `derived` berasal
 *    dari `foto1..foto6`/`ProgramKerjaPhoto` dan tidak punya id kelolaan; untuk
 *    mengubah urutan/cover-nya, operator menyalinnya ke galeri kelolaan lebih
 *    dulu. Ini yang membuat arsip hasil rekonsiliasi tidak pernah dimutasi
 *    diam-diam oleh aksi UI.
 */

type UploadStatus = "pending" | "uploading" | "done" | "failed";

type UploadEntry = {
  /** Kunci stabil per berkas yang dipilih; bukan nama, karena bisa sama. */
  key: string;
  file: File;
  status: UploadStatus;
  error: string | null;
};

/** Pesan galat dari envelope API; jatuh ke pesan umum bila bentuknya lain. */
const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const payload = (
      error as {
        response?: { data?: { error?: { message?: string; fields?: Record<string, string[]> } } };
      }
    ).response?.data?.error;
    if (payload?.fields) {
      const first = Object.values(payload.fields).flat().find(Boolean);
      if (first) return first;
    }
    if (typeof payload?.message === "string" && payload.message.length > 0)
      return payload.message;
  }
  return "Gagal menghubungi server. Periksa koneksi ke API lalu coba lagi.";
};

const formatBytes = (size: number): string =>
  size >= 1024 * 1024
    ? `${(size / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(size / 1024))} KB`;

/**
 * Salinan lokal galeri yang sedang disunting.
 *
 * Dipisahkan dari respons server supaya urutan/cover yang belum disimpan tidak
 * hilang saat daftar dimuat ulang, dan supaya tombol simpan punya sesuatu yang
 * benar-benar dapat dibandingkan.
 */
type DraftGallery = {
  order: string[];
  coverId: string | null;
  alt: Record<string, string>;
};

const draftFromImages = (images: CmsProgramMediaImage[]): DraftGallery => ({
  order: images.filter((image) => image.id).map((image) => image.id as string),
  coverId: images.find((image) => image.isCover)?.id ?? null,
  alt: Object.fromEntries(
    images.filter((image) => image.id).map((image) => [image.id as string, image.alt ?? ""]),
  ),
});

const sameOrder = (left: string[], right: string[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index]);

const UploadStatusBadge = ({ status }: { status: UploadStatus }) => {
  if (status === "uploading")
    return (
      <span className={`${ADMIN_BADGE} border-genbi-line bg-genbi-soft text-slate-600`}>
        <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden />
        Mengunggah
      </span>
    );
  if (status === "done")
    return (
      <span className={`${ADMIN_BADGE} border-emerald-200 bg-emerald-50 text-emerald-700`}>
        <CheckCircle2 className="mr-1 h-3 w-3" aria-hidden />
        Berhasil
      </span>
    );
  if (status === "failed")
    return (
      <span className={`${ADMIN_BADGE} border-red-200 bg-red-50 text-red-700`}>
        <AlertTriangle className="mr-1 h-3 w-3" aria-hidden />
        Gagal
      </span>
    );
  return (
    <span className={`${ADMIN_BADGE} border-slate-200 bg-white text-slate-500`}>
      Menunggu
    </span>
  );
};

export function ProgramMediaManager({
  program,
  revisionId = null,
  canManage,
  disabledReason,
}: {
  program: CmsProgramItem;
  /** Cakupan yang disunting: `null` = galeri program, terisi = revisi ditahan. */
  revisionId?: string | null;
  canManage: boolean;
  /** Alasan galeri tidak dapat diubah; ditampilkan apa adanya bila ada. */
  disabledReason?: string | null;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const initialImages = program.mediaImages ?? [];
  const [images, setImages] = useState<CmsProgramMediaImage[]>(initialImages);
  const [draft, setDraft] = useState<DraftGallery>(() => draftFromImages(initialImages));
  const [limits, setLimits] = useState<CmsProgramMediaLimits>(
    CMS_PROGRAM_MEDIA_LIMITS_FALLBACK,
  );
  const [uploads, setUploads] = useState<UploadEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  const managed = images.filter((image) => image.id);
  const derived = images.filter((image) => !image.id);
  const hasDerived = derived.length > 0;

  /*
   * Adopsi keadaan server harus MONOTONIK.
   *
   * Unggahan berjalan paralel, sehingga respons yang lebih tua dapat mendarat
   * belakangan. Tanpa penjaga ini, respons unggahan pertama — yang memuat lebih
   * sedikit gambar — menimpa keadaan yang lebih baru, dan kartu yang sudah
   * muncul menghilang kembali (D16).
   */
  const requestSeq = useRef(0);
  const appliedSeq = useRef(0);

  /** Nomor urut permintaan; dipakai `adopt` untuk menolak respons basi. */
  const beginRequest = useCallback(() => {
    requestSeq.current += 1;
    return requestSeq.current;
  }, []);

  /**
   * Terapkan respons server sebagai keadaan baru yang sudah tersimpan.
   *
   * `seq` adalah nomor urut saat permintaan DIMULAI. Respons dengan nomor lebih
   * kecil daripada yang sudah diterapkan diabaikan.
   */
  const adopt = useCallback((state: CmsProgramMediaState, seq?: number) => {
    if (typeof seq === "number") {
      if (seq < appliedSeq.current) return;
      appliedSeq.current = seq;
    }
    setImages(state.images);
    setDraft(draftFromImages(state.images));
    setLimits(state.limits);
  }, []);

  const uploading = uploads.some((entry) => entry.status === "uploading");
  const failed = uploads.filter((entry) => entry.status === "failed");
  const pending = uploads.filter((entry) => entry.status === "pending");

  /*
   * Suntingan yang belum tersimpan: urutan, cover, atau teks alternatif.
   *
   * Perbandingannya dilakukan terhadap keadaan yang BENAR-BENAR tersimpan
   * (bukan terhadap prop awal), sehingga memuat ulang setelah unggah tidak
   * membuat tombol simpan menyala palsu.
   */
  const saved = useMemo(() => draftFromImages(images), [images]);
  const dirty = useMemo(
    () =>
      !sameOrder(draft.order, saved.order) ||
      draft.coverId !== saved.coverId ||
      Object.entries(draft.alt).some(([id, value]) => (saved.alt[id] ?? "") !== value),
    [draft, saved],
  );

  /**
   * Alasan simpan ditahan.
   *
   * Inilah yang mencegah "sukses palsu": galeri TIDAK PERNAH dilaporkan
   * tersimpan saat ada berkas yang masih diunggah atau gagal, karena berkas itu
   * bagian dari galeri yang sedang disusun.
   */
  const blockedReason = useMemo(() => {
    if (!canManage) return disabledReason ?? "Galeri ini tidak dapat diubah.";
    if (uploading) return "Tunggu sampai unggahan selesai sebelum menyimpan.";
    if (failed.length > 0)
      return "Perbaiki atau ulangi unggahan yang gagal sebelum menyimpan galeri.";
    if (pending.length > 0) return "Mulai unggahan yang masih menunggu.";
    if (hasDerived && dirty)
      return "Salin foto arsip ke galeri kelolaan sebelum mengubah urutan atau covernya.";
    if (!cmsProgramGalleryCanSave(images))
      return "Pilih salah satu gambar sebagai cover sebelum menyimpan.";
    return null;
  }, [
    canManage,
    disabledReason,
    uploading,
    failed.length,
    pending.length,
    hasDerived,
    dirty,
    images,
  ]);

  const refresh = useCallback(async () => {
    const seq = beginRequest();
    try {
      const state = await getCmsProgramMedia(program.id, revisionId);
      adopt(state, seq);
    } catch {
      /*
       * Kegagalan muat ulang tidak diklaim sebagai keadaan kosong: daftar lama
       * dipertahankan dan pesan galat di permukaan.
       */
      setError("Gagal memuat ulang galeri. Muat ulang halaman untuk memastikan keadaan terbaru.");
    }
  }, [adopt, beginRequest, program.id, revisionId]);

  /*
   * Cakupan REVISI tidak datang sebagai prop: `program.mediaImages` adalah galeri
   * versi terbit. Tanpa pemuatan saat mount, panel revisi menampilkan galeri live
   * sampai operator menekan "Muat ulang", sehingga gambar yang sudah diunggah ke
   * revisi tidak terlihat dan slotnya tampak kosong (D17).
   *
   * Cakupan program tidak perlu dimuat: prop-nya sudah berasal dari server yang
   * merender halaman ini.
   */
  useEffect(() => {
    if (!revisionId) return;
    /*
     * `cancelled` mencegah respons cakupan LAMA diadopsi setelah operator
     * berpindah revisi — tanpa itu, galeri revisi yang sudah ditinggalkan dapat
     * menimpa galeri revisi yang sedang dibuka.
     */
    let cancelled = false;
    const seq = beginRequest();
    void (async () => {
      try {
        const state = await getCmsProgramMedia(program.id, revisionId);
        if (!cancelled) adopt(state, seq);
      } catch {
        if (!cancelled)
          setError(
            "Gagal memuat galeri revisi ini. Muat ulang halaman untuk memastikan keadaan terbaru.",
          );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adopt, beginRequest, program.id, revisionId]);

  /* ----------------------------- unggah ----------------------------- */

  const uploadOne = useCallback(
    async (entry: UploadEntry) => {
      setUploads((current) =>
        current.map((item) =>
          item.key === entry.key ? { ...item, status: "uploading", error: null } : item,
        ),
      );
      try {
        const seq = beginRequest();
        const state = await uploadCmsProgramMedia(program.id, entry.file, revisionId);
        adopt(state, seq);
        setUploads((current) =>
          current.map((item) =>
            item.key === entry.key ? { ...item, status: "done", error: null } : item,
          ),
        );
        setFieldErrors({});
        setError(null);
      } catch (err) {
        const text = extractMessage(err);
        setUploads((current) =>
          current.map((item) =>
            item.key === entry.key ? { ...item, status: "failed", error: text } : item,
          ),
        );
      }
    },
    [adopt, beginRequest, program.id, revisionId],
  );

  const selectFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setMessage(null);
    setError(null);
    /*
     * Ruang dihitung dari keadaan TERSIMPAN (`images`) ditambah entri yang
     * benar-benar belum selesai.
     *
     * Entri berstatus "done" sudah ikut teradopsi ke `images`, jadi ikut
     * menghitungnya akan mengurangi ruang DUA KALI: operator memilih enam berkas
     * pada galeri kosong, berkas keenam ditolak padahal galeri belum penuh (H1).
     */
    const inFlight = uploads.filter(
      (entry) => entry.status === "pending" || entry.status === "uploading",
    ).length;
    const room = Math.max(0, limits.maxImages - images.length - inFlight);
    const accepted: UploadEntry[] = [];
    for (const file of Array.from(files)) {
      if (accepted.length >= room) break;
      const key = `${file.name}:${file.size}:${file.lastModified}:${accepted.length}`;
      accepted.push({ key, file, status: "pending", error: null });
    }
    if (accepted.length === 0) {
      setError(
        `Galeri sudah berisi ${images.length} gambar. Maksimal ${limits.maxImages} gambar termasuk cover.`,
      );
      return;
    }
    if (accepted.length < files.length)
      setError(
        `Hanya ${accepted.length} berkas yang diantrekan: galeri maksimal ${limits.maxImages} gambar termasuk cover.`,
      );
    setUploads((current) => [...current, ...accepted]);
    /*
     * Setelah SELURUH antrean selesai, keadaan disegarkan sekali lagi.
     *
     * Penjaga monotonik pada `adopt` mencegah respons basi menimpa yang baru,
     * tetapi ia tidak dapat menjamin himpunan akhirnya lengkap. Pemuatan ulang
     * ini yang membuat keadaan akhir selalu sama dengan keadaan tersimpan di
     * server, berapa pun urutan responsnya (D16).
     */
    void Promise.allSettled(accepted.map((entry) => uploadOne(entry))).then(() => refresh());
  };

  const retryOne = (entry: UploadEntry) => void uploadOne(entry);

  const dismissUpload = (key: string) =>
    setUploads((current) => current.filter((entry) => entry.key !== key));

  /* --------------------------- urutan & cover --------------------------- */

  const move = (assetId: string, delta: number) => {
    setDraft((current) => {
      const order = [...current.order];
      const index = order.indexOf(assetId);
      const target = index + delta;
      if (index === -1 || target < 0 || target >= order.length) return current;
      [order[index], order[target]] = [order[target], order[index]];
      return { ...current, order };
    });
  };

  const selectCover = (assetId: string) =>
    setDraft((current) => ({ ...current, coverId: assetId }));

  const setAlt = (assetId: string, value: string) =>
    setDraft((current) => ({ ...current, alt: { ...current.alt, [assetId]: value } }));

  /** Urutan tampil: galeri kelolaan mengikuti draft, arsip menyusul di bawah. */
  const orderedManaged = useMemo(() => {
    const byId = new Map(managed.map((image) => [image.id as string, image]));
    return draft.order.map((id) => byId.get(id)).filter((image): image is CmsProgramMediaImage => Boolean(image));
  }, [draft.order, managed]);

  /* ------------------------------ simpan ------------------------------ */

  const save = async () => {
    if (blockedReason) return;
    setBusy("save");
    setError(null);
    setMessage(null);
    setFieldErrors({});
    try {
      const state = await updateCmsProgramGallery(
        program.id,
        {
          order: draft.order,
          cover: draft.coverId,
          alt: draft.alt,
          complete: true,
        },
        revisionId,
      );
      adopt(state);
      setMessage("Galeri tersimpan.");
      router.refresh();
    } catch (err) {
      setError(extractMessage(err));
      const fields = (
        err as { response?: { data?: { error?: { fields?: Record<string, string[]> } } } }
      ).response?.data?.error?.fields;
      if (fields) setFieldErrors(fields);
    } finally {
      setBusy(null);
    }
  };

  /* ------------------------------ hapus ------------------------------ */

  const remove = async (image: CmsProgramMediaImage) => {
    if (!image.id) {
      setError(
        "Foto arsip tidak dapat dihapus dari sini. Foto hasil rekonsiliasi dipertahankan sebagai dokumentasi historis.",
      );
      return;
    }
    const isCover = image.isCover;
    const others = orderedManaged.filter((candidate) => candidate.id !== image.id);
    /*
     * Menghapus cover saat gambar lain tersisa MEMINTA pengganti; server juga
     * menolaknya, jadi permintaan yang pasti gagal tidak pernah dikirim.
     */
    let replacement: string | null = null;
    if (isCover && others.length > 0) {
      const chosen =
        typeof window !== "undefined"
          ? window.prompt(
              `"${image.filename}" adalah cover. Pilih cover pengganti dengan menuliskan nomor urutnya (1-${others.length}).`,
              "1",
            )
          : null;
      if (chosen === null) return;
      const index = Number.parseInt(chosen, 10) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= others.length) {
        setError("Nomor cover pengganti tidak valid; penghapusan dibatalkan.");
        return;
      }
      replacement = others[index].id as string;
    } else if (others.length > 0) {
      replacement = null;
    }

    if (
      typeof window !== "undefined" &&
      !window.confirm(`Hapus "${image.filename}" dari galeri?`)
    )
      return;

    setBusy(`delete:${image.id}`);
    setError(null);
    setMessage(null);
    try {
      const state = await deleteCmsProgramMedia(program.id, image.id, {
        replacementCoverId: replacement,
        revisionId,
      });
      adopt(state);
      setMessage(
        replacement
          ? "Gambar dihapus dan cover pengganti diterapkan."
          : "Gambar dihapus.",
      );
      router.refresh();
    } catch (err) {
      setError(extractMessage(err));
    } finally {
      setBusy(null);
    }
  };

  /* --------------------------- foto warisan --------------------------- */

  const hint = cmsProgramMediaLimitHint(limits);
  const room = Math.max(0, limits.maxImages - images.length);

  return (
    <div className="space-y-4">
      <p className="text-xs leading-relaxed text-slate-500">{hint}</p>

      {/* Batas + sisa kapasitas, supaya angka terlihat sebelum memilih berkas. */}
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${ADMIN_BADGE} border-slate-200 bg-white text-slate-600`}>
          {images.length} dari {limits.maxImages} gambar
        </span>
        {images.some((image) => image.isCover) ? (
          <span className={`${ADMIN_BADGE} border-genbi-line bg-genbi-soft text-genbi-blue`}>
            <Star className="mr-1 h-3 w-3" aria-hidden />
            Cover dipilih
          </span>
        ) : (
          <span className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-700`}>
            Belum ada cover
          </span>
        )}
        {dirty && (
          <span className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-700`}>
            Perubahan belum tersimpan
          </span>
        )}
      </div>

      {/* ------------------------------ unggah ------------------------------ */}
      {canManage && (
        <div className={`${SURFACE_MUTED} p-3`}>
          <label className={LABEL_CLEAN} htmlFor="proker-media-file">
            Tambah gambar
          </label>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <input
              id="proker-media-file"
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={room === 0 || uploading}
              aria-describedby="proker-media-hint"
              onChange={(event) => {
                selectFiles(event.target.files);
                // Reset supaya memilih berkas yang sama lagi tetap memicu event.
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
              className={`${FIELD_CLEAN} min-w-0 flex-1 px-2 py-1.5 text-xs file:mr-2 file:rounded-[4px] file:border-0 file:bg-white file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-genbi-blue`}
            />
            <span className="text-xs text-slate-500">
              {room === 0
                ? "Galeri penuh; hapus satu gambar untuk menambah."
                : `Sisa ${room} slot.`}
            </span>
          </div>
          <p id="proker-media-hint" className="mt-1.5 text-xs leading-relaxed text-slate-400">
            Satu berkas gagal dapat diulang sendiri tanpa mengunggah ulang yang
            sudah berhasil.
          </p>

          {uploads.length > 0 && (
            <ul className="mt-3 space-y-2">
              {uploads.map((entry) => (
                <li
                  key={entry.key}
                  className="flex flex-wrap items-center gap-2 rounded-[6px] border border-genbi-line bg-white px-2.5 py-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block break-all text-xs font-medium text-slate-700">
                      {entry.file.name}
                    </span>
                    <span className="block text-[11px] text-slate-400">
                      {formatBytes(entry.file.size)}
                    </span>
                    {entry.error && (
                      <span role="alert" className="mt-0.5 block text-[11px] leading-relaxed text-red-600">
                        {entry.error}
                      </span>
                    )}
                  </span>
                  <UploadStatusBadge status={entry.status} />
                  {entry.status === "failed" && (
                    <button
                      type="button"
                      onClick={() => retryOne(entry)}
                      className={BTN_CLEAN_SMALL}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                      Ulangi
                    </button>
                  )}
                  {entry.status !== "uploading" && (
                    <button
                      type="button"
                      onClick={() => dismissUpload(entry.key)}
                      className={BTN_CLEAN_SMALL}
                      aria-label={`Hapus ${entry.file.name} dari daftar unggahan`}
                    >
                      Tutup
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* ------------------------------ galeri ------------------------------ */}
      {orderedManaged.length === 0 && derived.length === 0 ? (
        <div
          className={`${SURFACE_MUTED} flex flex-col items-center justify-center border-dashed px-6 py-10 text-center`}
        >
          <ImageIcon className="h-7 w-7 text-slate-300" aria-hidden />
          <p className="mt-3 text-sm font-medium text-slate-500">
            Belum ada foto dokumentasi untuk program ini.
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Program Kerja tanpa foto tetap dapat diajukan.
          </p>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {orderedManaged.map((image, index) => {
            const id = image.id as string;
            const altError = fieldErrors.alt;
            return (
              <li
                key={id}
                className="flex flex-col overflow-hidden rounded-[10px] border border-genbi-line bg-white"
              >
                <div className="relative aspect-[4/3] bg-genbi-soft">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={programMediaSrc(image.src)}
                    alt={image.alt || image.filename}
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute left-2 top-2 flex flex-wrap gap-1">
                    {image.isCover && (
                      <span className={`${ADMIN_BADGE} border-genbi-blue bg-genbi-blue text-white`}>
                        <Star className="mr-1 h-3 w-3" aria-hidden />
                        Cover
                      </span>
                    )}
                    {image.staged && (
                      <span className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-700`}>
                        Belum terbit
                      </span>
                    )}
                  </span>
                  <span className="absolute right-2 top-2">
                    <span className={`${ADMIN_BADGE} border-slate-200 bg-white/95 text-slate-600`}>
                      {index + 1}
                    </span>
                  </span>
                </div>

                <div className="flex flex-1 flex-col gap-2 p-3">
                  <p className="break-all text-xs font-medium text-slate-700">
                    {image.filename}
                  </p>

                  <div>
                    <label
                      className={LABEL_CLEAN}
                      htmlFor={`proker-media-alt-${id}`}
                    >
                      Teks alternatif
                    </label>
                    <input
                      id={`proker-media-alt-${id}`}
                      value={draft.alt[id] ?? ""}
                      maxLength={limits.maxAltLength}
                      disabled={!canManage}
                      aria-invalid={Boolean(altError) || undefined}
                      aria-describedby={altError ? `proker-media-alt-error-${id}` : undefined}
                      onChange={(event) => setAlt(id, event.target.value)}
                      placeholder="Jelaskan isi gambar untuk pembaca layar."
                      className={`${FIELD_CLEAN} mt-1 px-2 py-1.5 text-xs`}
                    />
                    {altError && (
                      <p
                        id={`proker-media-alt-error-${id}`}
                        className="mt-1 text-[11px] leading-relaxed text-red-600"
                      >
                        {altError.join(" ")}
                      </p>
                    )}
                  </div>

                  <div className="mt-auto flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!canManage || index === 0}
                      onClick={() => move(id, -1)}
                      className={BTN_CLEAN_SMALL}
                      aria-label={`Naikkan ${image.filename} satu posisi`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                      Naik
                    </button>
                    <button
                      type="button"
                      disabled={!canManage || index === orderedManaged.length - 1}
                      onClick={() => move(id, 1)}
                      className={BTN_CLEAN_SMALL}
                      aria-label={`Turunkan ${image.filename} satu posisi`}
                    >
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                      Turun
                    </button>
                    <button
                      type="button"
                      disabled={!canManage || image.isCover}
                      onClick={() => selectCover(id)}
                      aria-pressed={image.isCover}
                      className={BTN_CLEAN_SMALL}
                    >
                      <Star className="h-3.5 w-3.5" aria-hidden />
                      {image.isCover ? "Cover" : "Jadikan cover"}
                    </button>
                    <button
                      type="button"
                      disabled={!canManage || busy !== null}
                      onClick={() => void remove(image)}
                      className={BTN_CLEAN_SMALL}
                      aria-label={`Hapus ${image.filename}`}
                    >
                      {busy === `delete:${id}` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      )}
                      Hapus
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* --------------------------- foto warisan --------------------------- */}
      {derived.length > 0 && (
        <div className={`${SURFACE_MUTED} p-3`}>
          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <ImageIcon className="h-3.5 w-3.5 text-genbi-blue" aria-hidden />
            {derived.length} foto arsip (belum dikelola)
          </p>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Foto hasil rekonsiliasi tetap ditampilkan sebagai dokumentasi dan
            tidak diubah atau dihapus oleh layar ini. Mengubah urutan atau cover
            dilakukan dengan mengunggah fotonya sebagai anggota galeri kelolaan;
            berkas arsipnya sendiri dipertahankan.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {derived.map((image) => (
              <span
                key={image.src}
                className="flex items-center gap-2 rounded-[6px] border border-genbi-line bg-white px-2 py-1.5"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={programMediaSrc(image.src)}
                  alt={image.alt || image.filename}
                  className="h-8 w-8 rounded-[4px] object-cover"
                />
                <span className="max-w-[10rem] truncate text-[11px] text-slate-500">
                  {image.filename}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* ------------------------------- aksi ------------------------------- */}
      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy !== null || !dirty || Boolean(blockedReason)}
            className={BTN_CLEAN_PRIMARY}
            aria-describedby={blockedReason ? "proker-media-blocked" : undefined}
          >
            {busy === "save" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Upload className="h-4 w-4" aria-hidden />
            )}
            {busy === "save" ? "Menyimpan..." : "Simpan galeri"}
          </button>
          <button
            type="button"
            onClick={() => setDraft(draftFromImages(images))}
            disabled={busy !== null || !dirty}
            className={BTN_CLEAN_SECONDARY}
          >
            Batalkan perubahan
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy !== null}
            className={BTN_CLEAN_SECONDARY}
          >
            Muat ulang
          </button>
          {blockedReason && (
            <p id="proker-media-blocked" className="text-xs leading-relaxed text-amber-700">
              {blockedReason}
            </p>
          )}
        </div>
      )}

      {!canManage && disabledReason && (
        <p className="text-xs leading-relaxed text-slate-500">{disabledReason}</p>
      )}

      {fieldErrors.cover && (
        <p role="alert" className="rounded-[6px] border border-red-200 bg-red-50 px-3 py-2.5 text-xs leading-relaxed text-red-700">
          {fieldErrors.cover.join(" ")}
        </p>
      )}
      {fieldErrors.images && (
        <p role="alert" className="rounded-[6px] border border-red-200 bg-red-50 px-3 py-2.5 text-xs leading-relaxed text-red-700">
          {fieldErrors.images.join(" ")}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-[6px] border border-red-200 bg-red-50 px-3 py-2.5 text-xs leading-relaxed text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="rounded-[6px] border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs leading-relaxed text-emerald-700">
          {message}
        </p>
      )}
      {failed.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs leading-relaxed text-amber-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {failed.length} unggahan gagal. Galeri belum tersimpan sampai berkas
          yang gagal diulang atau ditutup.
        </p>
      )}
    </div>
  );
}

export default ProgramMediaManager;
