"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Crop,
  ExternalLink,
  Eye,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { ProfilCerita } from "@/app/profil/ProfilCerita";
import { ProfilHighlights } from "@/app/profil/ProfilHighlights";
import {
  ProfilHeroSection,
  ProfilSections,
  ProfilVisiSection,
} from "@/app/profil/ProfilSections";
import { ProfilStruktur } from "@/app/profil/ProfilStruktur";
import {
  PROFILE_MAIN_IMAGE_ASPECT,
  PROFILE_STORY_ASPECTS,
  formatAspectLabel,
  getProfileHighlightAspect,
} from "@/lib/image-crop.mjs";
import { profileMediaSrc } from "@/lib/utils";
import { periodSlug } from "@/lib/services/period.service";
import {
  PROFILE_HIGHLIGHT_PHOTO_MIN,
  applyPeriodToken,
  makeBlankProfileContent,
  normalizeProfileDraft,
  prepareProfileContentForSave,
  validateProfileContent,
} from "@/lib/services/profile-content.mjs";
import {
  getProfileDetail,
  profileContentSchema,
  saveProfileContent,
  uploadProfileMedia,
  type ProfileContent,
  type ProfileMedia,
} from "@/lib/services/profile-content.service";
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SMALL,
  FIELD,
  LABEL,
  PANEL,
} from "../../ui";
import {
  EditorToast,
  type ToastState,
} from "../_components/EditorToast";
import {
  ImageCropModal,
  type ImageCropRequest,
} from "../_components/ImageCropModal";
import { SectionPreviewModal } from "../_components/SectionPreviewModal";

type Props = {
  periods: string[];
  initialPeriod: string;
  initialContent: ProfileContent | null;
};

type ProfilePreviewTarget =
  | "hero"
  | "vision"
  | "activities"
  | "structure"
  | "story"
  | "full"
  | null;

const SECTION_LINKS = [
  { id: "profile-hero-edit", label: "Judul" },
  { id: "profile-vision-edit", label: "Visi & Misi" },
  { id: "profile-activities-edit", label: "Kegiatan & Kutipan" },
  { id: "profile-structure-edit", label: "Struktur" },
  { id: "profile-story-edit", label: "Cerita & Kolase" },
] as const;

const blank = () => profileContentSchema.parse(makeBlankProfileContent());
const toDraft = (content: ProfileContent | null): ProfileContent =>
  content ? profileContentSchema.parse(normalizeProfileDraft(content)) : blank();

const LABEL_NAMES: Record<string, string> = {
  visionMission: "judul bagian visi/misi",
  vision: "label visi",
  mission: "label misi",
  activities: "judul bagian kegiatan",
  structure: "judul bagian struktur",
  structureDescription: "keterangan struktur",
};

const errorText = (error: unknown) => {
  if (typeof error === "object" && error !== null && "response" in error) {
    const response = error.response as {
      data?: { error?: { message?: string } };
    };
    if (response?.data?.error?.message) return response.data.error.message;
  }
  return error instanceof Error
    ? error.message
    : "Permintaan gagal. Silakan coba lagi.";
};

const errorAnchor = (message: string) => {
  if (/hero|aksen|label periode|periodLabel/i.test(message))
    return "#profile-hero-edit";
  if (/struktur|structure/i.test(message)) return "#profile-structure-edit";
  if (/\bvision|\bvisi\b|\bmisi\b|\bmission|foto utama|mainImage/i.test(message))
    return "#profile-vision-edit";
  if (/kegiatan|activities|highlight|kutipan|quote/i.test(message))
    return "#profile-activities-edit";
  if (/cerita|story|paragraf/i.test(message)) return "#profile-story-edit";
  return undefined;
};

const reorder = <T,>(items: T[], index: number, direction: number) => {
  const target = index + direction;
  if (target < 0 || target >= items.length) return;
  const [item] = items.splice(index, 1);
  items.splice(target, 0, item);
};

function SectionHeader({
  id,
  title,
  description,
  onPreview,
}: {
  id: string;
  title: string;
  description: string;
  onPreview: () => void;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-genbi-line pb-4">
      <div className="min-w-0">
        <h2
          id={id}
          tabIndex={-1}
          className="scroll-mt-48 font-heading text-lg font-bold text-genbi-ink"
        >
          {title}
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          {description}
        </p>
      </div>
      <button type="button" onClick={onPreview} className={BTN_SECONDARY}>
        <Eye className="h-4 w-4" aria-hidden />
        Pratinjau
      </button>
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  multiline = false,
  rows = 3,
  max = 2000,
  invalid = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  rows?: number;
  max?: number;
  invalid?: boolean;
}) {
  const id = useId();
  const missing = invalid && !value.trim();
  const props = {
    id,
    value,
    maxLength: max,
    className: `${FIELD} mt-1.5`,
    onChange: (
      e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => onChange(e.target.value),
    "aria-invalid": missing,
    "aria-describedby": missing ? `${id}-error` : undefined,
  };
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {multiline ? <textarea {...props} rows={rows} /> : <input {...props} type="text" />}
      {missing && (
        <p id={`${id}-error`} className="mt-1 text-xs text-red-700">
          Wajib diisi.
        </p>
      )}
    </div>
  );
}

function OrderButtons({
  label,
  index,
  length,
  move,
  remove,
  removable = true,
}: {
  label: string;
  index: number;
  length: number;
  move: (direction: number) => void;
  remove: () => void;
  removable?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={BTN_SMALL}
        disabled={index === 0}
        aria-label={`Naikkan ${label}`}
        onClick={() => move(-1)}
      >
        <ArrowUp size={15} aria-hidden />
      </button>
      <button
        type="button"
        className={BTN_SMALL}
        disabled={index === length - 1}
        aria-label={`Turunkan ${label}`}
        onClick={() => move(1)}
      >
        <ArrowDown size={15} aria-hidden />
      </button>
      <button
        type="button"
        className={BTN_SMALL}
        disabled={!removable}
        aria-label={`Hapus ${label}`}
        onClick={remove}
      >
        <Trash2 size={15} aria-hidden /> Hapus
      </button>
    </div>
  );
}

function PhotoField({
  label,
  aspectRatio,
  photo,
  onAlt,
  onSelectFile,
  onAdjust,
  busy,
  invalid,
  requireAlt = false,
}: {
  label: string;
  aspectRatio: number;
  photo: ProfileMedia;
  onAlt: (value: string) => void;
  onSelectFile: (file: File) => void;
  onAdjust: () => void;
  busy: boolean;
  invalid: boolean;
  requireAlt?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col rounded-2xl border border-genbi-line bg-genbi-soft/50 p-4">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-genbi-ink">{label}</p>
        <span className="rounded-full border border-genbi-haze bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
          {formatAspectLabel(aspectRatio)}
        </span>
      </div>

      <div
        style={{ aspectRatio: String(aspectRatio) }}
        className="relative w-full overflow-hidden rounded-thumb border border-genbi-line bg-genbi-haze"
      >
        {photo.src ? (
          <Image
            src={profileMediaSrc(photo.src)}
            alt={photo.alt || label}
            fill
            sizes="(max-width: 768px) 92vw, (max-width: 1280px) 44vw, 320px"
            className="object-cover"
          />
        ) : (
          <span className="absolute inset-0 grid place-items-center text-xs font-medium text-slate-600">
            Foto belum diisi
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label
          htmlFor={id}
          className={`${BTN_SMALL} cursor-pointer ${busy ? "pointer-events-none opacity-50" : ""}`}
        >
          <Upload className="h-3.5 w-3.5" aria-hidden />
          {photo.src ? "Ganti" : "Unggah"}
        </label>
        <input
          id={id}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          className="sr-only"
          aria-invalid={invalid && !photo.src}
          aria-describedby={invalid && !photo.src ? `${id}-error` : undefined}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onSelectFile(file);
          }}
        />
        {photo.src && (
          <button
            type="button"
            disabled={busy}
            onClick={onAdjust}
            className={BTN_SMALL}
          >
            <Crop className="h-3.5 w-3.5" aria-hidden />
            Sesuaikan posisi
          </button>
        )}
      </div>

      {invalid && !photo.src && (
        <p id={`${id}-error`} className="mt-2 text-xs text-red-700">
          Foto wajib diisi.
        </p>
      )}

      <div className="mt-3">
        <TextField
          label={`Teks alternatif ${label}`}
          value={photo.alt}
          max={300}
          invalid={invalid && requireAlt}
          onChange={onAlt}
        />
      </div>
    </div>
  );
}

/**
 * Editor Konten Profil per periode — layout full-width per section.
 *
 * Setiap section memiliki tombol Pratinjau sendiri (Desktop & Mobile) dan
 * seluruh slot foto melewati dialog crop/geser terkunci rasio slot sebelum
 * diunggah ke staging API.
 */
export function ProfileEditor({
  periods,
  initialPeriod,
  initialContent,
}: Props) {
  const [period, setPeriod] = useState(initialPeriod);
  const [saved, setSaved] = useState<ProfileContent | null>(() =>
    initialContent ? toDraft(initialContent) : null,
  );
  const [draft, setDraft] = useState<ProfileContent>(() =>
    toDraft(initialContent),
  );
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [errors, setErrors] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [message, setMessage] = useState("");
  const [toast, setToast] = useState<ToastState>(null);
  const [previewTarget, setPreviewTarget] =
    useState<ProfilePreviewTarget>(null);
  const [cropRequest, setCropRequest] = useState<ImageCropRequest | null>(null);
  const errorSummary = useRef<HTMLDivElement>(null);

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved ?? blank());
  const filledHighlightCount = draft.highlightPhotos.filter(
    (photo) => photo.src.trim().length > 0,
  ).length;

  useEffect(() => {
    if (!toast || toast.tone === "loading" || toast.tone === "error") return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!errors.length) return;
    errorSummary.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    errorSummary.current?.focus();
  }, [errors]);

  const update = (change: (content: ProfileContent) => void) => {
    setDraft((current) => {
      const next = structuredClone(current);
      change(next);
      return next;
    });
    setSaveState("idle");
    setMessage("");
  };

  const reset = () => {
    if (dirty && !window.confirm("Buang perubahan yang belum disimpan?")) return;
    setDraft(saved ? structuredClone(saved) : blank());
    setSaveState("idle");
    setErrors([]);
    setSubmitted(false);
    setMessage("");
    setToast(null);
  };

  const choosePeriod = async (nextPeriod: string) => {
    if (nextPeriod === period || busy) return;
    if (
      dirty &&
      !window.confirm(
        "Perubahan belum disimpan. Pindah periode dan buang perubahan?",
      )
    )
      return;
    setBusy(true);
    setErrors([]);
    setMessage("");
    try {
      const detail = await getProfileDetail(nextPeriod);
      const normalized = detail.content ? toDraft(detail.content) : null;
      setPeriod(nextPeriod);
      setSaved(normalized);
      setDraft(normalized ?? blank());
      setSubmitted(false);
    } catch (error) {
      setErrors([errorText(error)]);
    } finally {
      setBusy(false);
    }
  };

  const upload = async (
    file: File,
    setPhoto: (content: ProfileContent, photo: ProfileMedia) => void,
  ) => {
    if (file.size > 8 * 1024 * 1024) {
      setErrors(["Ukuran foto maksimal 8 MB."]);
      return;
    }
    setBusy(true);
    setErrors([]);
    setMessage("");
    try {
      const photo = await uploadProfileMedia(period, file);
      update((content) => setPhoto(content, photo));
      setMessage(
        "Foto masuk pratinjau. Klik Simpan untuk menampilkannya di halaman publik.",
      );
      setToast({
        tone: "info",
        title: "Foto masuk pratinjau",
        detail: `Klik Simpan Profil ${period} untuk menayangkannya di halaman publik.`,
      });
    } catch (error) {
      const detail = errorText(error);
      setErrors([detail]);
      setToast({ tone: "error", title: "Gagal mengunggah foto", detail });
    } finally {
      setBusy(false);
    }
  };

  const openCropper = ({
    source,
    title,
    aspectRatio,
    setPhoto,
  }: {
    source: File | string;
    title: string;
    aspectRatio: number;
    setPhoto: (content: ProfileContent, photo: ProfileMedia) => void;
  }) => {
    if (source instanceof File && source.size > 8 * 1024 * 1024) {
      setErrors(["Ukuran foto maksimal 8 MB."]);
      return;
    }
    setCropRequest({
      source,
      fileName: source instanceof File ? source.name : title.toLowerCase().replace(/\s+/g, "-"),
      title,
      aspectRatio,
      maxLongSide: 1600,
      confirmLabel: "Terapkan ke pratinjau",
      allowSkipCrop: source instanceof File,
      onCancel: () => setCropRequest(null),
      onConfirm: async (file) => {
        await upload(file, setPhoto);
        setCropRequest(null);
      },
    });
  };

  const save = async () => {
    setSubmitted(true);
    setMessage("");
    const problems = validateProfileContent(draft);
    for (const [key, value] of Object.entries(draft.labels)) {
      if (!value.trim()) {
        problems.push(
          `Label bagian "${LABEL_NAMES[key] ?? key}" wajib diisi.`,
        );
      }
    }
    if (problems.length) {
      setSaveState("error");
      setErrors(problems);
      setToast({
        tone: "error",
        title: "Perubahan belum dapat disimpan",
        detail: `${problems.length} bidang perlu dilengkapi. Lihat daftar galat di atas.`,
      });
      errorSummary.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setBusy(true);
    setSaveState("saving");
    setErrors([]);
    setToast({
      tone: "loading",
      title: `Menyimpan Profil ${period}…`,
      detail: "Mengirim perubahan ke server.",
    });
    try {
      const payload = profileContentSchema.parse(
        prepareProfileContentForSave(draft),
      );
      const result = await saveProfileContent(period, payload);
      if (!result.content) throw new Error("Respons simpan tidak berisi konten.");
      const normalized = toDraft(result.content);
      setSaved(normalized);
      setDraft(normalized);
      setSubmitted(false);
      setSaveState("saved");
      setMessage(`Profil ${period} berhasil disimpan dan sudah tampil publik.`);
      setToast({
        tone: "success",
        title: `Profil ${period} berhasil disimpan`,
        detail: "Perubahan sudah tayang di halaman publik.",
      });
    } catch (error) {
      const detail = errorText(error);
      setSaveState("error");
      setErrors([`Tidak ada yang tersimpan. ${detail}`]);
      setToast({
        tone: "error",
        title: "Tidak ada yang tersimpan",
        detail,
      });
    } finally {
      setBusy(false);
    }
  };

  const strings = (
    items: string[],
    group: string,
    edit: (content: ProfileContent) => string[],
    maxItems: number,
    maxLength: number,
    gridClass = "space-y-4",
  ) => (
    <div className="space-y-4">
      <div className={gridClass}>
        {items.map((value, index) => (
          <div
            key={index}
            className="flex flex-col justify-between rounded-2xl border border-genbi-line bg-genbi-soft/40 p-4"
          >
            <TextField
              label={`${group} ${index + 1}`}
              value={value}
              multiline
              max={maxLength}
              invalid={submitted}
              onChange={(nextValue) =>
                update((content) => {
                  edit(content)[index] = nextValue;
                })
              }
            />
            <div className="mt-3">
              <OrderButtons
                label={`${group} ${index + 1}`}
                index={index}
                length={items.length}
                move={(direction) =>
                  update((content) => reorder(edit(content), index, direction))
                }
                remove={() =>
                  update((content) => {
                    edit(content).splice(index, 1);
                  })
                }
              />
            </div>
          </div>
        ))}
      </div>
      <button
        type="button"
        className={BTN_SMALL}
        disabled={items.length >= maxItems}
        onClick={() =>
          update((content) => {
            edit(content).push("");
          })
        }
      >
        <Plus size={15} aria-hidden /> Tambah {group.toLowerCase()}
      </button>
    </div>
  );

  const previewTitle =
    previewTarget === "hero"
      ? `Pratinjau · Judul Profil (${period})`
      : previewTarget === "vision"
        ? `Pratinjau · Visi & Misi (${period})`
        : previewTarget === "activities"
          ? `Pratinjau · Kegiatan & Kutipan (${period})`
          : previewTarget === "structure"
            ? `Pratinjau · Struktur Organisasi (${period})`
            : previewTarget === "story"
              ? `Pratinjau · Cerita & Kolase (${period})`
              : `Pratinjau · Halaman Profil Penuh (${period})`;

  return (
    <div className="space-y-6" data-profile-editor>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-genbi-blue">
            Konten per periode
          </p>
          <h1 className="mt-1.5 font-heading text-2xl font-bold text-genbi-ink">
            Profil
          </h1>
          <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-slate-600">
            Semua teks dan foto hanya berlaku untuk periode yang dipilih. Klik{" "}
            <strong className="font-semibold text-genbi-ink">Pratinjau</strong>{" "}
            di tiap section untuk mengecek tampilan Desktop maupun Mobile
            sebelum menyimpan.
          </p>
        </div>

        <Link
          className={BTN_SECONDARY}
          href={`/profil/${periodSlug(period)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink className="h-4 w-4" aria-hidden />
          Buka halaman publik
        </Link>
      </header>

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="space-y-6"
      >
        {/* Bilah aksi sticky: pemilih periode, lompat cepat section, Pratinjau penuh, & Simpan. */}
        <div className="sticky top-16 z-20 space-y-3 rounded-card border border-genbi-line bg-white px-4 py-3.5 shadow-[0_10px_28px_-18px_rgba(16,42,92,0.28)] md:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="profile-period"
                  className="text-xs font-semibold text-slate-600"
                >
                  Periode
                </label>
                <select
                  id="profile-period"
                  className="rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-semibold text-genbi-ink outline-none transition focus:border-genbi-blue focus:ring-2 focus:ring-genbi-blue/20"
                  value={period}
                  disabled={busy}
                  onChange={(e) => void choosePeriod(e.target.value)}
                >
                  {periods.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                  saved
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {saved ? "Tersedia publik" : "Belum dipublikasikan"}
              </span>
              <span
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                  saveState === "saving"
                    ? "bg-genbi-light text-genbi-blue"
                    : saveState === "saved" && !dirty
                      ? "bg-emerald-50 text-emerald-700"
                      : saveState === "error"
                        ? "bg-red-50 text-red-700"
                        : dirty
                          ? "bg-amber-50 text-amber-800"
                          : "bg-slate-100 text-slate-600"
                }`}
              >
                {saveState === "saving" && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                )}
                {saveState === "saved" && !dirty && (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                )}
                {saveState === "saving"
                  ? "Menyimpan…"
                  : saveState === "saved" && !dirty
                    ? "Tersimpan"
                    : saveState === "error"
                      ? "Gagal disimpan"
                      : dirty
                        ? "Ada perubahan belum disimpan"
                        : "Tidak ada perubahan"}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPreviewTarget("full")}
                className={BTN_SECONDARY}
              >
                <Eye className="h-4 w-4" aria-hidden />
                Pratinjau penuh
              </button>
              <button
                type="button"
                disabled={busy || !dirty}
                onClick={reset}
                className={BTN_SECONDARY}
              >
                <RotateCcw className="h-4 w-4" aria-hidden />
                Buang perubahan
              </button>
              <button type="submit" disabled={busy} className={BTN_PRIMARY}>
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Save className="h-4 w-4" aria-hidden />
                )}
                {busy ? "Menyimpan…" : `Simpan Profil ${period}`}
              </button>
            </div>
          </div>

          <nav
            aria-label="Navigasi section Profil"
            className="flex flex-wrap items-center gap-1.5 border-t border-genbi-line/70 pt-2.5"
          >
            {SECTION_LINKS.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                className="rounded-full border border-genbi-line bg-genbi-soft px-3 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-genbi-haze hover:bg-genbi-light hover:text-genbi-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue"
              >
                {item.label}
              </a>
            ))}
            <span className="ml-auto hidden text-xs text-slate-500 xl:inline">
              JPG, PNG, atau WebP maks 8 MB
            </span>
          </nav>
        </div>

        {errors.length > 0 && (
          <div
            ref={errorSummary}
            tabIndex={-1}
            role="alert"
            aria-labelledby="profile-errors"
            className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800"
          >
            <h2 id="profile-errors" className="font-semibold">
              Perubahan belum dapat disimpan
            </h2>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {errors.map((error, index) => (
                <li key={index}>
                  {errorAnchor(error) ? (
                    <a
                      href={errorAnchor(error)}
                      className="underline underline-offset-2"
                    >
                      {error}
                    </a>
                  ) : (
                    error
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {message && (
          <p
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-genbi-haze bg-genbi-light px-4 py-3 text-sm font-medium text-genbi-ink"
          >
            {message}
          </p>
        )}

        <fieldset
          disabled={busy}
          className="space-y-6 disabled:opacity-60"
        >
          {/* 1. JUDUL HALAMAN */}
          <section
            className={`${PANEL} space-y-5 p-6`}
            aria-labelledby="profile-hero-edit"
          >
            <SectionHeader
              id="profile-hero-edit"
              title="1. Judul halaman"
              description="Judul utama pada banner biru Profil. Token {period} otomatis diganti label periode aktif saat tayang."
              onPreview={() => setPreviewTarget("hero")}
            />
            <div className="grid gap-4 md:grid-cols-3">
              <TextField
                label="Judul hero"
                value={draft.hero.heading}
                max={120}
                invalid={submitted}
                onChange={(value) =>
                  update((c) => {
                    c.hero.heading = value;
                  })
                }
              />
              <TextField
                label="Aksen judul (kuning)"
                value={draft.hero.accent}
                max={120}
                invalid={submitted}
                onChange={(value) =>
                  update((c) => {
                    c.hero.accent = value;
                  })
                }
              />
              <TextField
                label="Label periode (gunakan {period})"
                value={draft.hero.periodLabel}
                max={80}
                invalid={submitted}
                onChange={(value) =>
                  update((c) => {
                    c.hero.periodLabel = value;
                  })
                }
              />
            </div>
          </section>

          {/* 2. FOTO UTAMA, VISI & MISI */}
          <section
            className={`${PANEL} space-y-6 p-6`}
            aria-labelledby="profile-vision-edit"
          >
            <SectionHeader
              id="profile-vision-edit"
              title="2. Foto utama, Visi & Misi"
              description="Foto utama 16:10 di sisi kiri serta pernyataan visi dan daftar misi kepengurusan periode ini."
              onPreview={() => setPreviewTarget("vision")}
            />

            <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
              <div>
                <PhotoField
                  label="Foto utama"
                  aspectRatio={PROFILE_MAIN_IMAGE_ASPECT}
                  photo={draft.mainImage}
                  busy={busy}
                  invalid={submitted}
                  requireAlt
                  onAlt={(value) =>
                    update((c) => {
                      c.mainImage.alt = value;
                    })
                  }
                  onSelectFile={(file) =>
                    openCropper({
                      source: file,
                      title: "Foto utama",
                      aspectRatio: PROFILE_MAIN_IMAGE_ASPECT,
                      setPhoto: (c, photo) => {
                        c.mainImage = {
                          ...photo,
                          alt: c.mainImage.alt || photo.alt,
                        };
                      },
                    })
                  }
                  onAdjust={() =>
                    openCropper({
                      source: profileMediaSrc(draft.mainImage.src),
                      title: "Foto utama",
                      aspectRatio: PROFILE_MAIN_IMAGE_ASPECT,
                      setPhoto: (c, photo) => {
                        c.mainImage = {
                          ...photo,
                          alt: c.mainImage.alt || photo.alt,
                        };
                      },
                    })
                  }
                />
              </div>

              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <TextField
                    label="Judul bagian visi/misi"
                    value={draft.labels.visionMission}
                    max={160}
                    invalid={submitted}
                    onChange={(value) =>
                      update((c) => {
                        c.labels.visionMission = value;
                      })
                    }
                  />
                  <TextField
                    label="Label visi"
                    value={draft.labels.vision}
                    max={160}
                    invalid={submitted}
                    onChange={(value) =>
                      update((c) => {
                        c.labels.vision = value;
                      })
                    }
                  />
                  <TextField
                    label="Label misi"
                    value={draft.labels.mission}
                    max={160}
                    invalid={submitted}
                    onChange={(value) =>
                      update((c) => {
                        c.labels.mission = value;
                      })
                    }
                  />
                </div>

                <TextField
                  label="Visi"
                  value={draft.vision}
                  multiline
                  rows={3}
                  max={1000}
                  invalid={submitted}
                  onChange={(value) =>
                    update((c) => {
                      c.vision = value;
                    })
                  }
                />

                {strings(
                  draft.missions,
                  "Misi",
                  (c) => c.missions,
                  10,
                  400,
                  "grid gap-4 md:grid-cols-2",
                )}
              </div>
            </div>
          </section>

          {/* 3. KEGIATAN & KUTIPAN */}
          <section
            className={`${PANEL} space-y-6 p-6`}
            aria-labelledby="profile-activities-edit"
          >
            <SectionHeader
              id="profile-activities-edit"
              title="3. Kegiatan & Kutipan"
              description="Daftar kegiatan unggulan (accordion), 4–6 foto kolase asimetris (slot 1–4 wajib, slot 5–6 opsional), dan kutipan biru di bawah kartu."
              onPreview={() => setPreviewTarget("activities")}
            />

            <div className="grid gap-4 lg:grid-cols-2">
              <TextField
                label="Judul bagian kegiatan"
                value={draft.labels.activities}
                max={160}
                invalid={submitted}
                onChange={(value) =>
                  update((c) => {
                    c.labels.activities = value;
                  })
                }
              />
              <TextField
                label="Kutipan"
                value={draft.quote}
                multiline
                rows={3}
                max={600}
                invalid={submitted}
                onChange={(value) =>
                  update((c) => {
                    c.quote = value;
                  })
                }
              />
            </div>

            <div className="space-y-4">
              <h3 className="font-heading text-sm font-bold text-genbi-ink">
                Daftar kegiatan unggulan ({draft.highlights.length}/12)
              </h3>
              <div className="grid gap-4 lg:grid-cols-2">
                {draft.highlights.map((item, index) => (
                  <div
                    key={index}
                    className="flex flex-col justify-between space-y-3 rounded-2xl border border-genbi-line bg-genbi-soft/40 p-4"
                  >
                    <div className="space-y-3">
                      <TextField
                        label={`Judul kegiatan ${index + 1}`}
                        value={item.title}
                        max={160}
                        invalid={submitted}
                        onChange={(value) =>
                          update((c) => {
                            c.highlights[index].title = value;
                          })
                        }
                      />
                      <TextField
                        label={`Ringkasan kegiatan ${index + 1}`}
                        value={item.summary}
                        multiline
                        rows={3}
                        max={1200}
                        invalid={submitted}
                        onChange={(value) =>
                          update((c) => {
                            c.highlights[index].summary = value;
                          })
                        }
                      />
                    </div>
                    <OrderButtons
                      label={`kegiatan ${index + 1}`}
                      index={index}
                      length={draft.highlights.length}
                      move={(direction) =>
                        update((c) => reorder(c.highlights, index, direction))
                      }
                      remove={() =>
                        update((c) => {
                          c.highlights.splice(index, 1);
                        })
                      }
                    />
                  </div>
                ))}
              </div>
              <button
                type="button"
                className={BTN_SMALL}
                disabled={draft.highlights.length >= 12}
                onClick={() =>
                  update((c) => {
                    c.highlights.push({ title: "", summary: "" });
                  })
                }
              >
                <Plus size={15} aria-hidden /> Tambah kegiatan
              </button>
            </div>

            <div className="space-y-3 border-t border-genbi-line pt-5">
              <h3 className="font-heading text-sm font-bold text-genbi-ink">
                Foto kegiatan (slot 1–4 wajib, slot 5–6 opsional)
              </h3>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {draft.highlightPhotos.map((photo, index) => {
                  const aspectRatio = getProfileHighlightAspect(
                    index,
                    Math.max(filledHighlightCount, index >= 4 ? 6 : 4),
                  );
                  return (
                    <PhotoField
                      key={index}
                      label={`Foto kegiatan ${index + 1}`}
                      aspectRatio={aspectRatio}
                      photo={photo}
                      busy={busy}
                      invalid={submitted && index < PROFILE_HIGHLIGHT_PHOTO_MIN}
                      onAlt={(alt) =>
                        update((c) => {
                          c.highlightPhotos[index].alt = alt;
                        })
                      }
                      onSelectFile={(file) =>
                        openCropper({
                          source: file,
                          title: `Foto kegiatan ${index + 1}`,
                          aspectRatio,
                          setPhoto: (c, uploaded) => {
                            const existing = c.highlightPhotos[index];
                            c.highlightPhotos[index] = {
                              ...uploaded,
                              alt: existing.alt || uploaded.alt,
                            };
                          },
                        })
                      }
                      onAdjust={() =>
                        openCropper({
                          source: profileMediaSrc(photo.src),
                          title: `Foto kegiatan ${index + 1}`,
                          aspectRatio,
                          setPhoto: (c, uploaded) => {
                            const existing = c.highlightPhotos[index];
                            c.highlightPhotos[index] = {
                              ...uploaded,
                              alt: existing.alt || uploaded.alt,
                            };
                          },
                        })
                      }
                    />
                  );
                })}
              </div>
            </div>
          </section>

          {/* 4. STRUKTUR ORGANISASI */}
          <section
            className={`${PANEL} space-y-5 p-6`}
            aria-labelledby="profile-structure-edit"
          >
            <SectionHeader
              id="profile-structure-edit"
              title="4. Struktur organisasi"
              description="Judul dan keterangan bagian struktur. Poster struktur dan daftar divisi dikelola sebagai berkas statis di luar CMS."
              onPreview={() => setPreviewTarget("structure")}
            />
            <div className="grid gap-4 md:grid-cols-2">
              <TextField
                label="Judul bagian struktur"
                value={draft.labels.structure}
                max={160}
                invalid={submitted}
                onChange={(value) =>
                  update((c) => {
                    c.labels.structure = value;
                  })
                }
              />
              <TextField
                label="Keterangan struktur"
                value={draft.labels.structureDescription}
                multiline
                rows={2}
                max={400}
                invalid={submitted}
                onChange={(value) =>
                  update((c) => {
                    c.labels.structureDescription = value;
                  })
                }
              />
            </div>
          </section>

          {/* 5. CERITA & KOLASE */}
          <section
            className={`${PANEL} space-y-6 p-6`}
            aria-labelledby="profile-story-edit"
          >
            <SectionHeader
              id="profile-story-edit"
              title="5. Cerita & Kolase"
              description="Narasi penutup dan sepuluh slot kolase dengan proporsi tetap (termasuk slot potret). Gunakan Sesuaikan posisi agar subjek pas di tiap slot."
              onPreview={() => setPreviewTarget("story")}
            />

            <TextField
              label="Judul cerita"
              value={draft.story.title}
              max={120}
              invalid={submitted}
              onChange={(value) =>
                update((c) => {
                  c.story.title = value;
                })
              }
            />

            {strings(
              draft.story.paragraphs,
              "Paragraf cerita",
              (c) => c.story.paragraphs,
              12,
              1500,
              "grid gap-4 lg:grid-cols-2",
            )}

            <div className="space-y-3 border-t border-genbi-line pt-5">
              <h3 className="font-heading text-sm font-bold text-genbi-ink">
                Sepuluh foto kolase cerita (rasio mengikuti slot publik)
              </h3>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {draft.story.photos.map((photo, index) => {
                  const aspectRatio = PROFILE_STORY_ASPECTS[index] ?? 4 / 3;
                  return (
                    <PhotoField
                      key={index}
                      label={`Foto cerita ${index + 1}`}
                      aspectRatio={aspectRatio}
                      photo={photo}
                      busy={busy}
                      invalid={submitted}
                      onAlt={(alt) =>
                        update((c) => {
                          c.story.photos[index].alt = alt;
                        })
                      }
                      onSelectFile={(file) =>
                        openCropper({
                          source: file,
                          title: `Foto cerita ${index + 1}`,
                          aspectRatio,
                          setPhoto: (c, uploaded) => {
                            const existing = c.story.photos[index];
                            c.story.photos[index] = {
                              ...uploaded,
                              alt: existing.alt || uploaded.alt,
                            };
                          },
                        })
                      }
                      onAdjust={() =>
                        openCropper({
                          source: profileMediaSrc(photo.src),
                          title: `Foto cerita ${index + 1}`,
                          aspectRatio,
                          setPhoto: (c, uploaded) => {
                            const existing = c.story.photos[index];
                            c.story.photos[index] = {
                              ...uploaded,
                              alt: existing.alt || uploaded.alt,
                            };
                          },
                        })
                      }
                    />
                  );
                })}
              </div>
            </div>
          </section>
        </fieldset>
      </form>

      <SectionPreviewModal
        open={previewTarget !== null}
        title={previewTitle}
        onClose={() => setPreviewTarget(null)}
      >
        {previewTarget === "hero" && (
          <ProfilHeroSection hero={draft.hero} period={period} />
        )}
        {previewTarget === "vision" && (
          <ProfilVisiSection
            labels={draft.labels}
            mainImage={draft.mainImage}
            vision={draft.vision}
            missions={draft.missions}
          />
        )}
        {previewTarget === "activities" && (
          <ProfilHighlights
            heading={draft.labels.activities}
            items={draft.highlights}
            photos={draft.highlightPhotos}
            quote={draft.quote}
          />
        )}
        {previewTarget === "structure" &&
          (draft.divisions.length > 0 ? (
            <ProfilStruktur
              heading={draft.labels.structure}
              description={applyPeriodToken(
                draft.labels.structureDescription,
                period,
              )}
              divisions={draft.divisions}
            />
          ) : (
            <div className="p-12 text-center text-sm text-slate-600">
              Periode {period} belum memiliki poster struktur organisasi,
              sehingga bagian ini tidak ditampilkan di halaman publik.
            </div>
          ))}
        {previewTarget === "story" && (
          <ProfilCerita
            title={draft.story.title}
            paragraphs={draft.story.paragraphs}
            photos={draft.story.photos}
          />
        )}
        {previewTarget === "full" && (
          <ProfilSections period={period} content={draft} />
        )}
      </SectionPreviewModal>

      <ImageCropModal request={cropRequest} />
      <EditorToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
