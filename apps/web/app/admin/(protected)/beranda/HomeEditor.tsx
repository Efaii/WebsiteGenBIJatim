"use client";

import Image from "next/image";
import { CheckCircle2, Crop, Eye, Loader2, RotateCcw, Save, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import { Hero } from "@/components/home/Hero";
import { About } from "@/components/home/About";
import { Mitra } from "@/components/home/Mitra";
import { Pilar } from "@/components/home/Pilar";
import { Story } from "@/components/home/Story";
import { Portal } from "@/components/home/Portal";
import { News } from "@/components/home/News";
import { FAQ } from "@/components/home/FAQ";
import { buildHomeSections } from "@/lib/home-content";
import { HOME_IMAGE_ASPECTS, formatAspectLabel } from "@/lib/image-crop.mjs";
import { homeContent } from "@/content/home";
import {
  clearHomeMedia,
  updateHomeContent,
  uploadHomeMedia,
  type HomeContentResponse,
  type HomePilarItemContent,
  type HomeStoryMilestoneContent,
} from "@/lib/services/home-content.service";
import type { PublicNewsSummary } from "@/lib/services/news.service";
import type { CommissariatItem, FAQItem } from "@/types/home.types";
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SMALL, FIELD, LABEL, PANEL } from "../../ui";
import {
  EditorToast,
  type ToastState,
} from "../_components/EditorToast";
import {
  ImageCropModal,
  type ImageCropRequest,
} from "../_components/ImageCropModal";
import { SectionPreviewModal } from "../_components/SectionPreviewModal";

const HERO_DESCRIPTION_MAX_WORDS = 20;

const EMPTY_HERO = {
  heading: { line1: "", line2: "" },
  description: "",
  videoEnabled: false,
  poster: null,
  video: null,
} satisfies NonNullable<HomeContentResponse["hero"]>;

const wordCount = (value: string) =>
  value.trim().split(/\s+/).filter(Boolean).length;

const PILAR_SLOTS = homeContent.pilar.items.length;
const STORY_SLOTS = homeContent.story.milestones.length;

type HomePreviewTarget = "hero" | "about" | "pilar" | "story" | "full" | null;

const SECTION_LINKS = [
  { id: "home-hero", label: "Hero" },
  { id: "home-about", label: "Tentang GenBI" },
  { id: "home-pilar", label: "Pilar GenBI" },
  { id: "home-story", label: "Sejarah Perjalanan" },
] as const;

const padPilarItems = (
  items: HomePilarItemContent[],
): HomePilarItemContent[] =>
  Array.from({ length: PILAR_SLOTS }, (_, index) => {
    const existing =
      items.find((item) => item.position === index + 1) ?? items[index];
    return {
      position: index + 1,
      title: existing?.title ?? "",
      description: existing?.description ?? "",
      points:
        existing?.points && existing.points.length > 0
          ? existing.points
          : ["", "", ""],
      image: existing?.image ?? null,
    };
  });

const padStoryMilestones = (
  milestones: HomeStoryMilestoneContent[],
): HomeStoryMilestoneContent[] =>
  Array.from({ length: STORY_SLOTS }, (_, index) => {
    const existing =
      milestones.find((item) => item.position === index + 1) ??
      milestones[index];
    return {
      position: index + 1,
      title: existing?.title ?? "",
      description: existing?.description ?? "",
    };
  });

const withStaticSlots = (
  content: HomeContentResponse,
): HomeContentResponse => ({
  ...content,
  pilar: { items: padPilarItems(content.pilar?.items ?? []) },
  story: { milestones: padStoryMilestones(content.story?.milestones ?? []) },
});

const extractErrorMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Gagal menyimpan. Periksa koneksi ke API lalu coba lagi.";
};

type Props = {
  initialContent: HomeContentResponse;
  commissariats: CommissariatItem[];
  news: PublicNewsSummary[];
  faqs: FAQItem[];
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
          className="scroll-mt-44 font-heading text-lg font-bold text-genbi-ink"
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

function HomeImageCard({
  label,
  aspectRatio,
  previewSrc,
  isCustom,
  alt,
  altInputId,
  busy,
  onSelectFile,
  onAdjust,
  onClear,
  onAltChange,
}: {
  label: string;
  aspectRatio: number;
  previewSrc: string;
  isCustom: boolean;
  alt: string;
  altInputId: string;
  busy: boolean;
  onSelectFile: (file: File) => void;
  onAdjust: () => void;
  onClear: () => void;
  onAltChange: (value: string) => void;
}) {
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
        <Image
          src={previewSrc}
          alt={alt || label}
          fill
          sizes="(max-width: 768px) 92vw, (max-width: 1280px) 44vw, 320px"
          className="object-cover"
        />
        {!isCustom && (
          <span className="absolute left-2 top-2 rounded-full bg-slate-900/75 px-2.5 py-0.5 text-[11px] font-medium text-white">
            Bawaan
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label
          className={`${BTN_SMALL} cursor-pointer ${busy ? "pointer-events-none opacity-50" : ""}`}
        >
          <Upload className="h-3.5 w-3.5" aria-hidden />
          {busy ? "Mengunggah…" : "Ganti"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onSelectFile(file);
            }}
          />
        </label>
        <button
          type="button"
          disabled={busy || !previewSrc}
          onClick={onAdjust}
          className={BTN_SMALL}
        >
          <Crop className="h-3.5 w-3.5" aria-hidden />
          Sesuaikan posisi
        </button>
        {isCustom && (
          <button
            type="button"
            disabled={busy}
            onClick={onClear}
            className={BTN_SMALL}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            Bawaan
          </button>
        )}
      </div>

      {isCustom && (
        <div className="mt-3">
          <label
            className="block text-xs font-medium text-slate-600"
            htmlFor={altInputId}
          >
            Teks alternatif {label.toLowerCase()}
          </label>
          <input
            id={altInputId}
            value={alt}
            onChange={(event) => onAltChange(event.target.value)}
            className={`${FIELD} mt-1`}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Editor Konten Beranda full-width per section.
 *
 * Setiap section berdiri penuh selebar panel admin dengan tombol Pratinjau
 * tersendiri (Desktop & Mobile). Seluruh slot gambar melewati dialog crop &
 * geser terkunci rasio slot sebelum diunggah ke API.
 */
export function HomeEditor({
  initialContent,
  commissariats,
  news,
  faqs,
}: Props) {
  const [draft, setDraft] = useState<HomeContentResponse>(() =>
    withStaticSlots(initialContent),
  );
  const [saved, setSaved] = useState<HomeContentResponse>(() =>
    withStaticSlots(initialContent),
  );
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );
  const [message, setMessage] = useState<string | null>(null);
  const [mediaBusy, setMediaBusy] = useState<string | null>(null);
  const [mediaMessage, setMediaMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const [previewTarget, setPreviewTarget] = useState<HomePreviewTarget>(null);
  const [cropRequest, setCropRequest] = useState<ImageCropRequest | null>(null);

  useEffect(() => {
    if (!toast || toast.tone === "loading" || toast.tone === "error") return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const hero = draft.hero ?? EMPTY_HERO;
  const poster = hero.poster;
  const heroWords = wordCount(hero.description);
  const heroValid =
    hero.heading.line1.trim().length > 0 &&
    hero.heading.line2.trim().length > 0 &&
    heroWords > 0 &&
    heroWords <= HERO_DESCRIPTION_MAX_WORDS;

  const pilarAuthored = draft.pilar.items.some(
    (item) =>
      item.title.trim().length > 0 ||
      item.description.trim().length > 0 ||
      item.points.some((point) => point.trim().length > 0),
  );
  const storyAuthored = draft.story.milestones.some(
    (milestone) =>
      milestone.title.trim().length > 0 ||
      milestone.description.trim().length > 0,
  );
  const storyValid =
    !storyAuthored ||
    (draft.story.milestones.length === STORY_SLOTS &&
      draft.story.milestones.every(
        (milestone) =>
          milestone.title.trim().length > 0 &&
          milestone.description.trim().length > 0,
      ));
  const aboutValid =
    (draft.about?.paragraphLead.trim().length ?? 0) > 0 &&
    (draft.about?.paragraph.trim().length ?? 0) > 0 &&
    (draft.about?.emphasis.trim().length ?? 0) > 0;
  const pilarValid =
    !pilarAuthored ||
    (draft.pilar.items.length === PILAR_SLOTS &&
      draft.pilar.items.every(
        (item) =>
          item.title.trim().length > 0 &&
          item.description.trim().length > 0 &&
          item.points.length === 3 &&
          item.points.every((point) => point.trim().length > 0),
      ));
  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(saved),
    [draft, saved],
  );

  const sections = useMemo(() => buildHomeSections(draft), [draft]);

  const updateHero = (patch: Partial<typeof hero>) => {
    setDraft((prev) => ({
      ...prev,
      hero: { ...(prev.hero ?? EMPTY_HERO), ...patch },
    }));
    setStatus("idle");
    setMessage(null);
  };

  const updateMilestone = (
    position: number,
    patch: Partial<{ title: string; description: string }>,
  ) => {
    setDraft((prev) => ({
      ...prev,
      story: {
        milestones: prev.story.milestones.map((milestone) =>
          milestone.position === position
            ? { ...milestone, ...patch }
            : milestone,
        ),
      },
    }));
    setStatus("idle");
    setMessage(null);
  };

  const updateAbout = (
    patch: Partial<{
      paragraphLead: string;
      paragraph: string;
      emphasis: string;
    }>,
  ) => {
    setDraft((prev) => ({
      ...prev,
      about: {
        paragraphLead: "",
        paragraph: "",
        emphasis: "",
        images: [null, null, null, null],
        ...(prev.about ?? {}),
        ...patch,
      },
    }));
    setStatus("idle");
    setMessage(null);
  };

  const updateAboutImageAlt = (index: number, alt: string) => {
    setDraft((prev) =>
      prev.about
        ? {
            ...prev,
            about: {
              ...prev.about,
              images: prev.about.images.map((image, i) =>
                i === index && image ? { ...image, alt } : image,
              ),
            },
          }
        : prev,
    );
    setStatus("idle");
    setMessage(null);
  };

  const updatePilarCard = (
    position: number,
    patch: Partial<{ title: string; description: string; points: string[] }>,
  ) => {
    setDraft((prev) => ({
      ...prev,
      pilar: {
        items: prev.pilar.items.map((item) =>
          item.position === position ? { ...item, ...patch } : item,
        ),
      },
    }));
    setStatus("idle");
    setMessage(null);
  };

  const updatePilarPoint = (
    position: number,
    pointIndex: number,
    value: string,
  ) => {
    const card = draft.pilar.items.find((item) => item.position === position);
    if (!card) return;
    updatePilarCard(position, {
      points: card.points.map((point, index) =>
        index === pointIndex ? value : point,
      ),
    });
  };

  const updatePilarImageAlt = (position: number, alt: string) => {
    setDraft((prev) => ({
      ...prev,
      pilar: {
        items: prev.pilar.items.map((item) =>
          item.position === position && item.image
            ? { ...item, image: { ...item.image, alt } }
            : item,
        ),
      },
    }));
    setStatus("idle");
    setMessage(null);
  };

  const applyMediaResponse = (updated: HomeContentResponse) => {
    setDraft((prev) => ({
      ...prev,
      hero: prev.hero
        ? {
            ...prev.hero,
            poster: updated.hero?.poster ?? null,
            video: updated.hero?.video ?? null,
            videoEnabled:
              updated.hero?.videoEnabled === false
                ? false
                : prev.hero.videoEnabled,
          }
        : prev.hero,
      about: prev.about
        ? { ...prev.about, images: updated.about?.images ?? prev.about.images }
        : prev.about,
      pilar: prev.pilar
        ? {
            items: prev.pilar.items.map((item) => {
              const match = updated.pilar.items.find(
                (candidate) => candidate.position === item.position,
              );
              return match ? { ...item, image: match.image } : item;
            }),
          }
        : prev.pilar,
    }));
    setSaved((prev) => ({
      ...prev,
      hero: prev.hero
        ? {
            ...prev.hero,
            poster: updated.hero?.poster ?? null,
            video: updated.hero?.video ?? null,
            videoEnabled: updated.hero?.videoEnabled ?? prev.hero.videoEnabled,
          }
        : prev.hero,
      about: prev.about
        ? { ...prev.about, images: updated.about?.images ?? prev.about.images }
        : prev.about,
      pilar: prev.pilar
        ? {
            items: prev.pilar.items.map((item) => {
              const match = updated.pilar.items.find(
                (candidate) => candidate.position === item.position,
              );
              return match ? { ...item, image: match.image } : item;
            }),
          }
        : prev.pilar,
    }));
  };

  const uploadMediaFile = async (slot: string, file: File) => {
    setMediaBusy(slot);
    setMediaMessage(null);
    setToast({
      tone: "loading",
      title: "Mengunggah media Beranda…",
    });
    try {
      const updated = await uploadHomeMedia(slot, file);
      applyMediaResponse(updated);
      const info =
        slot === "hero.poster"
          ? "Poster tersimpan dan sudah tayang di Beranda."
          : slot === "hero.video"
            ? 'Video tersimpan. Aktifkan "Tampilkan di hero" lalu Simpan untuk menayangkannya.'
            : "Gambar tersimpan dan sudah tayang di Beranda.";
      setMediaMessage(info);
      setToast({ tone: "success", title: "Media berhasil disimpan", detail: info });
    } catch (error) {
      const detail = extractErrorMessage(error);
      setMediaMessage(detail);
      setToast({ tone: "error", title: "Gagal mengunggah media", detail });
    } finally {
      setMediaBusy(null);
    }
  };

  const openImageCropper = (
    slot: keyof typeof HOME_IMAGE_ASPECTS,
    title: string,
    source: File | string,
  ) => {
    setCropRequest({
      source,
      fileName: source instanceof File ? source.name : slot.replace(/\./g, "-"),
      title,
      aspectRatio: HOME_IMAGE_ASPECTS[slot],
      maxLongSide: slot === "hero.poster" ? 1920 : 1600,
      confirmLabel: "Terapkan & Simpan",
      allowSkipCrop: source instanceof File,
      onCancel: () => setCropRequest(null),
      onConfirm: async (file) => {
        await uploadMediaFile(slot, file);
        setCropRequest(null);
      },
    });
  };

  const onClearMedia = async (slot: string) => {
    setMediaBusy(slot);
    setMediaMessage(null);
    try {
      const updated = await clearHomeMedia(slot);
      applyMediaResponse(updated);
      setMediaMessage(
        slot === "hero.poster"
          ? "Poster dikembalikan ke bawaan (aset statis)."
          : slot === "hero.video"
            ? "Video dihapus dan dinonaktifkan."
            : "Gambar dikembalikan ke bawaan (aset statis).",
      );
    } catch (error) {
      setMediaMessage(extractErrorMessage(error));
    } finally {
      setMediaBusy(null);
    }
  };

  const onSave = async () => {
    setStatus("saving");
    setMessage(null);
    setToast({
      tone: "loading",
      title: "Menyimpan perubahan Beranda…",
      detail: "Mengirim perubahan ke server.",
    });
    try {
      const posterAlt = poster?.alt ?? "";
      const savedPosterAlt = saved.hero?.poster?.alt ?? "";
      const mediaAltUpdates: Record<string, { alt: string }> = {};
      if (poster && posterAlt !== savedPosterAlt) {
        mediaAltUpdates["hero.poster"] = { alt: posterAlt };
      }
      (draft.about?.images ?? []).forEach((image, index) => {
        if (!image) return;
        const savedAlt = saved.about?.images[index]?.alt ?? "";
        if (image.alt !== savedAlt) {
          mediaAltUpdates[`about.image.${index + 1}`] = { alt: image.alt };
        }
      });
      draft.pilar.items.forEach((item) => {
        const image = item.image;
        if (!image) return;
        const savedAlt =
          saved.pilar.items.find(
            (candidate) => candidate.position === item.position,
          )?.image?.alt ?? "";
        if (image.alt !== savedAlt) {
          mediaAltUpdates[`pilar.image.${item.position}`] = { alt: image.alt };
        }
      });
      const updated = await updateHomeContent({
        hero: {
          heading: hero.heading,
          description: hero.description,
          videoEnabled: hero.videoEnabled,
        },
        about: {
          paragraphLead: draft.about?.paragraphLead ?? "",
          paragraph: draft.about?.paragraph ?? "",
          emphasis: draft.about?.emphasis ?? "",
        },
        ...(pilarAuthored
          ? {
              pilar: {
                items: draft.pilar.items.map(
                  ({ position, title, description, points }) => ({
                    position,
                    title,
                    description,
                    points,
                  }),
                ),
              },
            }
          : {}),
        ...(storyAuthored
          ? {
              story: {
                milestones: draft.story.milestones.map(
                  ({ position, title, description }) => ({
                    position,
                    title,
                    description,
                  }),
                ),
              },
            }
          : {}),
        ...(Object.keys(mediaAltUpdates).length > 0
          ? { media: mediaAltUpdates }
          : {}),
      });
      setDraft(withStaticSlots(updated));
      setSaved(withStaticSlots(updated));
      setStatus("saved");
      setToast({
        tone: "success",
        title: "Beranda berhasil disimpan",
        detail: "Perubahan sudah tayang di halaman publik.",
      });
    } catch (error) {
      const detail = extractErrorMessage(error);
      setStatus("error");
      setMessage(detail);
      setToast({
        tone: "error",
        title: "Gagal menyimpan Beranda",
        detail,
      });
    }
  };

  const canSave =
    heroValid &&
    aboutValid &&
    pilarValid &&
    storyValid &&
    dirty &&
    status !== "saving";

  const previewTitle =
    previewTarget === "hero"
      ? "Pratinjau · Hero Beranda"
      : previewTarget === "about"
        ? "Pratinjau · Tentang GenBI"
        : previewTarget === "pilar"
          ? "Pratinjau · Pilar GenBI"
          : previewTarget === "story"
            ? "Pratinjau · Sejarah Perjalanan"
            : "Pratinjau · Halaman Beranda Penuh";

  return (
    <div className="space-y-6" data-home-editor>
      <header>
        <p className="text-xs font-semibold uppercase tracking-widest text-genbi-blue">
          Konten publik
        </p>
        <h1 className="mt-1.5 font-heading text-2xl font-bold text-genbi-ink">
          Beranda
        </h1>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-slate-600">
          Kelola tiap section Beranda secara terpisah. Klik{" "}
          <strong className="font-semibold text-genbi-ink">Pratinjau</strong> di
          masing-masing section untuk memeriksa tampilan Desktop maupun Mobile.
          Unggahan media gambar langsung disimpan ke slotnya setelah disesuaikan.
        </p>
      </header>

      {/* Bilah aksi sticky: status, lompat cepat antar section, pratinjau penuh, & Simpan. */}
      <div className="sticky top-16 z-20 rounded-card border border-genbi-line bg-white px-4 py-3.5 shadow-[0_10px_28px_-18px_rgba(16,42,92,0.28)] md:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <nav
              aria-label="Navigasi section Beranda"
              className="flex flex-wrap items-center gap-1.5"
            >
              {SECTION_LINKS.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  className="rounded-full border border-genbi-line bg-genbi-soft px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-genbi-haze hover:bg-genbi-light hover:text-genbi-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue"
                >
                  {item.label}
                </a>
              ))}
            </nav>
            <span
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                status === "saving"
                  ? "bg-genbi-light text-genbi-blue"
                  : status === "saved" && !dirty
                    ? "bg-emerald-50 text-emerald-700"
                    : status === "error"
                      ? "bg-red-50 text-red-700"
                      : dirty
                        ? "bg-amber-50 text-amber-800"
                        : "bg-slate-100 text-slate-600"
              }`}
            >
              {status === "saving" && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              )}
              {status === "saved" && !dirty && (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
              )}
              {status === "saving"
                ? "Menyimpan…"
                : status === "saved" && !dirty
                  ? "Tersimpan"
                  : status === "error"
                    ? "Gagal disimpan"
                    : dirty
                      ? "Belum disimpan"
                      : "Tidak ada perubahan"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewTarget("full")}
              className={BTN_SECONDARY}
            >
              <Eye className="h-4 w-4" aria-hidden />
              Pratinjau penuh
            </button>
            <button
              type="button"
              onClick={() => {
                setDraft(saved);
                setStatus("idle");
                setMessage(null);
              }}
              disabled={!dirty || status === "saving"}
              className={BTN_SECONDARY}
            >
              <RotateCcw className="h-4 w-4" aria-hidden />
              Batalkan
            </button>
            <button
              type="button"
              onClick={onSave}
              disabled={!canSave}
              className={BTN_PRIMARY}
            >
              {status === "saving" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Save className="h-4 w-4" aria-hidden />
              )}
              {status === "saving" ? "Menyimpan…" : "Simpan"}
            </button>
          </div>
        </div>
      </div>

      {message && (
        <p
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-700"
        >
          {message}
        </p>
      )}
      {mediaMessage && (
        <p
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-genbi-haze bg-genbi-light px-4 py-3 text-sm leading-relaxed text-genbi-ink"
        >
          {mediaMessage}
        </p>
      )}

      {/* 1. HERO & MEDIA HERO */}
      <section className={`${PANEL} space-y-6 p-6`} aria-labelledby="home-hero">
        <SectionHeader
          id="home-hero"
          title="1. Hero & Media Hero"
          description="Judul utama dua baris, subteks pengantar (maksimal 20 kata), poster latar 16:9, serta video latar opsional."
          onPreview={() => setPreviewTarget("hero")}
        />

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <div>
              <label className={LABEL} htmlFor="hero-line1">
                Judul baris 1
              </label>
              <input
                id="hero-line1"
                value={hero.heading.line1}
                onChange={(event) =>
                  updateHero({
                    heading: { ...hero.heading, line1: event.target.value },
                  })
                }
                className={`${FIELD} mt-1.5`}
              />
            </div>
            <div>
              <label className={LABEL} htmlFor="hero-line2">
                Judul baris 2
              </label>
              <input
                id="hero-line2"
                value={hero.heading.line2}
                onChange={(event) =>
                  updateHero({
                    heading: { ...hero.heading, line2: event.target.value },
                  })
                }
                className={`${FIELD} mt-1.5`}
              />
            </div>
            <div>
              <label className={LABEL} htmlFor="hero-description">
                Subteks hero
              </label>
              <textarea
                id="hero-description"
                value={hero.description}
                onChange={(event) =>
                  updateHero({ description: event.target.value })
                }
                rows={4}
                className={`${FIELD} mt-1.5`}
              />
              <p
                className={`mt-1 text-xs tabular-nums ${
                  heroWords > HERO_DESCRIPTION_MAX_WORDS
                    ? "font-semibold text-red-600"
                    : "text-slate-500"
                }`}
              >
                {heroWords}/{HERO_DESCRIPTION_MAX_WORDS} kata
                {heroWords > HERO_DESCRIPTION_MAX_WORDS
                  ? " (maksimal 20 kata)"
                  : ""}
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <HomeImageCard
              label="Poster hero"
              aspectRatio={HOME_IMAGE_ASPECTS["hero.poster"]}
              previewSrc={sections.hero.poster.src}
              isCustom={Boolean(poster)}
              alt={poster?.alt ?? sections.hero.poster.alt}
              altInputId="hero-poster-alt"
              busy={mediaBusy === "hero.poster"}
              onSelectFile={(file) =>
                openImageCropper("hero.poster", "Poster hero", file)
              }
              onAdjust={() =>
                openImageCropper(
                  "hero.poster",
                  "Poster hero",
                  sections.hero.poster.src,
                )
              }
              onClear={() => void onClearMedia("hero.poster")}
              onAltChange={(alt) => {
                if (poster) updateHero({ poster: { ...poster, alt } });
              }}
            />

            <div className="rounded-2xl border border-genbi-line bg-genbi-soft/50 p-4">
              <p className="text-sm font-semibold text-genbi-ink">
                Video hero (opsional, maks 2 MB)
              </p>
              <p className="mt-1 break-all text-xs text-slate-600">
                {hero.video
                  ? `${hero.video.src} (${hero.video.mimeType ?? "video"})`
                  : "Belum ada video. Poster akan ditampilkan penuh."}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <label
                  className={`${BTN_SMALL} cursor-pointer ${mediaBusy ? "pointer-events-none opacity-50" : ""}`}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden />
                  {mediaBusy === "hero.video"
                    ? "Mengunggah…"
                    : "Unggah video"}
                  <input
                    type="file"
                    accept="video/mp4,video/webm"
                    className="sr-only"
                    disabled={mediaBusy !== null}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void uploadMediaFile("hero.video", file);
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void onClearMedia("hero.video")}
                  disabled={mediaBusy !== null || !hero.video}
                  className={BTN_SMALL}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  Hapus video
                </button>
              </div>
              <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-genbi-blue"
                  checked={hero.videoEnabled}
                  onChange={(event) =>
                    updateHero({ videoEnabled: event.target.checked })
                  }
                />
                Tampilkan video di hero (klik Simpan untuk menerapkan)
              </label>
            </div>
          </div>
        </div>
      </section>

      {/* 2. TENTANG GENBI */}
      <section className={`${PANEL} space-y-6 p-6`} aria-labelledby="home-about">
        <SectionHeader
          id="home-about"
          title="2. Tentang GenBI"
          description="Tiga paragraf narasi pengenalan dan empat foto kolase asimetris. Eyebrow dan judul bagian tetap statis."
          onPreview={() => setPreviewTarget("about")}
        />

        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="about-paragraphLead">
              Paragraf pembuka (lead)
            </label>
            <textarea
              id="about-paragraphLead"
              value={draft.about?.paragraphLead ?? ""}
              maxLength={200}
              rows={3}
              onChange={(event) =>
                updateAbout({ paragraphLead: event.target.value })
              }
              className={`${FIELD} mt-1.5`}
            />
            <p className="mt-1 text-right text-xs tabular-nums text-slate-500">
              {draft.about?.paragraphLead?.length ?? 0}/200
            </p>
          </div>
          <div>
            <label className={LABEL} htmlFor="about-emphasis">
              Paragraf penekanan
            </label>
            <textarea
              id="about-emphasis"
              value={draft.about?.emphasis ?? ""}
              maxLength={2000}
              rows={3}
              onChange={(event) =>
                updateAbout({ emphasis: event.target.value })
              }
              className={`${FIELD} mt-1.5`}
            />
            <p className="mt-1 text-right text-xs tabular-nums text-slate-500">
              {draft.about?.emphasis?.length ?? 0}/2000
            </p>
          </div>
          <div className="lg:col-span-2">
            <label className={LABEL} htmlFor="about-paragraph">
              Paragraf utama
            </label>
            <textarea
              id="about-paragraph"
              value={draft.about?.paragraph ?? ""}
              maxLength={2000}
              rows={4}
              onChange={(event) =>
                updateAbout({ paragraph: event.target.value })
              }
              className={`${FIELD} mt-1.5`}
            />
            <p className="mt-1 text-right text-xs tabular-nums text-slate-500">
              {draft.about?.paragraph?.length ?? 0}/2000
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((index) => {
            const slot = `about.image.${index + 1}` as keyof typeof HOME_IMAGE_ASPECTS;
            const image = draft.about?.images[index] ?? null;
            const previewSrc =
              sections.about.images[index]?.src ?? image?.src ?? "";
            return (
              <HomeImageCard
                key={slot}
                label={`Foto kolase ${index + 1}`}
                aspectRatio={HOME_IMAGE_ASPECTS[slot]}
                previewSrc={previewSrc}
                isCustom={Boolean(image)}
                alt={image?.alt ?? sections.about.images[index]?.alt ?? ""}
                altInputId={`about-image-alt-${index + 1}`}
                busy={mediaBusy === slot}
                onSelectFile={(file) =>
                  openImageCropper(slot, `Tentang GenBI · Foto ${index + 1}`, file)
                }
                onAdjust={() =>
                  openImageCropper(
                    slot,
                    `Tentang GenBI · Foto ${index + 1}`,
                    previewSrc,
                  )
                }
                onClear={() => void onClearMedia(slot)}
                onAltChange={(alt) => updateAboutImageAlt(index, alt)}
              />
            );
          })}
        </div>
      </section>

      {/* 3. PILAR GENBI */}
      <section className={`${PANEL} space-y-6 p-6`} aria-labelledby="home-pilar">
        <SectionHeader
          id="home-pilar"
          title="3. Pilar GenBI"
          description="Judul, deskripsi, tiga poin, dan gambar untuk tiga kartu peran utama (Front-liners, Agent of Change, Future Leaders)."
          onPreview={() => setPreviewTarget("pilar")}
        />

        <div className="grid gap-5 lg:grid-cols-3">
          {draft.pilar.items.map((item) => {
            const slot = `pilar.image.${item.position}` as keyof typeof HOME_IMAGE_ASPECTS;
            const image = item.image;
            const previewSrc =
              sections.pilar.items[item.position - 1]?.image ?? image?.src ?? "";
            return (
              <div
                key={item.position}
                className="flex flex-col space-y-4 rounded-2xl border border-genbi-line bg-white p-5"
              >
                <p className="text-xs font-bold uppercase tracking-wider text-genbi-blue">
                  Kartu {item.position}
                </p>

                <div>
                  <label
                    className={LABEL}
                    htmlFor={`pilar-title-${item.position}`}
                  >
                    Judul kartu
                  </label>
                  <input
                    id={`pilar-title-${item.position}`}
                    value={item.title}
                    maxLength={120}
                    onChange={(event) =>
                      updatePilarCard(item.position, {
                        title: event.target.value,
                      })
                    }
                    className={`${FIELD} mt-1`}
                  />
                </div>

                <div>
                  <label
                    className={LABEL}
                    htmlFor={`pilar-description-${item.position}`}
                  >
                    Deskripsi
                  </label>
                  <textarea
                    id={`pilar-description-${item.position}`}
                    value={item.description}
                    maxLength={600}
                    rows={3}
                    onChange={(event) =>
                      updatePilarCard(item.position, {
                        description: event.target.value,
                      })
                    }
                    className={`${FIELD} mt-1`}
                  />
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-700">
                    Poin utama (3)
                  </p>
                  {[0, 1, 2].map((pointIndex) => (
                    <label
                      key={pointIndex}
                      className="flex items-center gap-2 text-sm text-slate-700"
                    >
                      <span className="w-4 shrink-0 text-right text-xs font-semibold tabular-nums text-slate-500">
                        {pointIndex + 1}.
                      </span>
                      <input
                        id={`pilar-point-${item.position}-${pointIndex + 1}`}
                        value={item.points[pointIndex] ?? ""}
                        maxLength={200}
                        onChange={(event) =>
                          updatePilarPoint(
                            item.position,
                            pointIndex,
                            event.target.value,
                          )
                        }
                        className={FIELD}
                      />
                    </label>
                  ))}
                </div>

                <div className="mt-auto pt-2">
                  <HomeImageCard
                    label={`Foto kartu ${item.position}`}
                    aspectRatio={HOME_IMAGE_ASPECTS[slot]}
                    previewSrc={previewSrc}
                    isCustom={Boolean(image)}
                    alt={image?.alt ?? ""}
                    altInputId={`pilar-image-alt-${item.position}`}
                    busy={mediaBusy === slot}
                    onSelectFile={(file) =>
                      openImageCropper(
                        slot,
                        `Pilar GenBI · Kartu ${item.position}`,
                        file,
                      )
                    }
                    onAdjust={() =>
                      openImageCropper(
                        slot,
                        `Pilar GenBI · Kartu ${item.position}`,
                        previewSrc,
                      )
                    }
                    onClear={() => void onClearMedia(slot)}
                    onAltChange={(alt) =>
                      updatePilarImageAlt(item.position, alt)
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. SEJARAH PERJALANAN */}
      <section className={`${PANEL} space-y-6 p-6`} aria-labelledby="home-story">
        <SectionHeader
          id="home-story"
          title="4. Sejarah Perjalanan"
          description="Judul dan deskripsi empat milestone timeline vertikal. Tahun dan judul bagian tetap statis."
          onPreview={() => setPreviewTarget("story")}
        />

        <div className="grid gap-4 md:grid-cols-2">
          {draft.story.milestones.map((milestone, index) => {
            const year = sections.story.milestones[index]?.year ?? "";
            return (
              <div
                key={milestone.position}
                className="space-y-3 rounded-2xl border border-genbi-line bg-genbi-soft/50 p-4"
              >
                <p className="font-heading text-xs font-bold uppercase tracking-wider tabular-nums text-genbi-blue">
                  Tahun {year} (statis)
                </p>
                <div>
                  <label
                    className={LABEL}
                    htmlFor={`story-title-${milestone.position}`}
                  >
                    Judul milestone
                  </label>
                  <input
                    id={`story-title-${milestone.position}`}
                    value={milestone.title}
                    onChange={(event) =>
                      updateMilestone(milestone.position, {
                        title: event.target.value,
                      })
                    }
                    className={`${FIELD} mt-1`}
                  />
                </div>
                <div>
                  <label
                    className={LABEL}
                    htmlFor={`story-description-${milestone.position}`}
                  >
                    Deskripsi
                  </label>
                  <textarea
                    id={`story-description-${milestone.position}`}
                    value={milestone.description}
                    onChange={(event) =>
                      updateMilestone(milestone.position, {
                        description: event.target.value,
                      })
                    }
                    rows={3}
                    className={`${FIELD} mt-1`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <SectionPreviewModal
        open={previewTarget !== null}
        title={previewTitle}
        onClose={() => setPreviewTarget(null)}
      >
        {previewTarget === "hero" && <Hero content={sections.hero} />}
        {previewTarget === "about" && <About content={sections.about} />}
        {previewTarget === "pilar" && <Pilar content={sections.pilar} />}
        {previewTarget === "story" && <Story content={sections.story} />}
        {previewTarget === "full" && (
          <div className="min-h-screen bg-white">
            <Navbar />
            <main className="flex-1">
              <Hero content={sections.hero} />
              <About content={sections.about} />
              <Mitra commissariats={commissariats} />
              <Pilar content={sections.pilar} />
              <Story content={sections.story} />
              <Portal />
              <News initialNews={news} />
              <FAQ faqs={faqs} />
            </main>
            <Footer />
          </div>
        )}
      </SectionPreviewModal>

      <ImageCropModal request={cropRequest} />
      <EditorToast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
