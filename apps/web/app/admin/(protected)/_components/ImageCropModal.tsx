"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2, Move, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import {
  CROP_MAX_ZOOM,
  CROP_MIN_ZOOM,
  clampCropTransform,
  computeOutputDimensions,
  computeSourceCropRect,
  formatAspectLabel,
} from "@/lib/image-crop.mjs";
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SMALL } from "../../ui";

export type ImageCropRequest = {
  /** File baru dari input komputer, atau URL gambar yang sudah terunggah untuk diatur ulang. */
  source: File | string;
  fileName: string;
  title: string;
  aspectRatio: number;
  maxLongSide?: number;
  confirmLabel?: string;
  allowSkipCrop?: boolean;
  onConfirm: (file: File) => Promise<void> | void;
  onCancel: () => void;
};

type NaturalSize = { width: number; height: number };

const toSameOriginFetchUrl = (url: string): string => {
  if (typeof window === "undefined") return url;
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.origin === window.location.origin) return parsed.toString();
    return `/_next/image?url=${encodeURIComponent(parsed.toString())}&w=1920&q=95`;
  } catch {
    return url;
  }
};

const stripExtension = (name: string) => name.replace(/\.[^.]+$/, "") || "gambar";

const canvasToFile = async (
  canvas: HTMLCanvasElement,
  baseName: string,
): Promise<File> => {
  const encode = (mime: string, quality: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));

  let blob = await encode("image/webp", 0.92);
  let ext = "webp";
  let mime = "image/webp";
  if (!blob || blob.type !== "image/webp") {
    blob = await encode("image/jpeg", 0.92);
    ext = "jpg";
    mime = "image/jpeg";
  }
  if (!blob) throw new Error("Gagal membuat berkas gambar hasil potong.");
  return new File([blob], `${stripExtension(baseName)}-crop.${ext}`, {
    type: mime,
  });
};

/**
 * Dialog potong, geser, dan zoom gambar terkunci rasio slot layout.
 *
 * Bekerja murni di browser dengan HTML5 Canvas + Pointer Events sehingga tidak
 * memerlukan paket tambahan maupun perubahan kontrak API/database.
 */
export function ImageCropModal({ request }: { request: ImageCropRequest | null }) {
  if (!request) return null;
  return <ImageCropDialog request={request} />;
}

function ImageCropDialog({ request }: { request: ImageCropRequest }) {
  const titleId = useId();
  const zoomId = useId();
  const stageWrapRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [natural, setNatural] = useState<NaturalSize | null>(null);
  const [stageBox, setStageBox] = useState({ width: 520, height: 360 });
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Kunci scroll halaman dan kembalikan fokus ke pemicu saat dialog ditutup.
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) request.onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
      previousFocus?.focus?.();
    };
  }, [request, submitting]);

  // Muat sumber gambar (File baru atau URL eksisting via same-origin blob agar canvas tidak tainted).
  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    const load = async () => {
      try {
        if (request.source instanceof File) {
          createdUrl = URL.createObjectURL(request.source);
        } else {
          const response = await fetch(toSameOriginFetchUrl(request.source), {
            credentials: "same-origin",
          });
          if (!response.ok) {
            throw new Error(`Gambar gagal dimuat (HTTP ${response.status}).`);
          }
          const blob = await response.blob();
          createdUrl = URL.createObjectURL(blob);
        }
        if (cancelled) {
          if (createdUrl) URL.revokeObjectURL(createdUrl);
          return;
        }
        setObjectUrl(createdUrl);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Gambar tidak dapat dibuka untuk disesuaikan.",
          );
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [request]);

  // Ukur area kerja crop agar bingkai selalu proporsional di desktop maupun HP.
  useEffect(() => {
    const node = stageWrapRef.current;
    if (!node) return;
    const measure = () => {
      const width = Math.max(240, node.clientWidth - 32);
      const maxHeight = Math.min(440, Math.max(240, window.innerHeight * 0.52));
      setStageBox({ width, height: maxHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const frame = useMemo(() => {
    const ratio = request.aspectRatio > 0 ? request.aspectRatio : 4 / 3;
    let width = stageBox.width;
    let height = width / ratio;
    if (height > stageBox.height) {
      height = stageBox.height;
      width = height * ratio;
    }
    return {
      width: Math.max(120, Math.round(width)),
      height: Math.max(120, Math.round(height)),
    };
  }, [request.aspectRatio, stageBox]);

  const clamped = useMemo(() => {
    if (!natural) {
      return { zoom, offsetX: 0, offsetY: 0, maxX: 0, maxY: 0, scale: 1 };
    }
    return clampCropTransform({
      naturalWidth: natural.width,
      naturalHeight: natural.height,
      frameWidth: frame.width,
      frameHeight: frame.height,
      zoom,
      offsetX: offset.x,
      offsetY: offset.y,
    });
  }, [natural, frame, zoom, offset]);

  const setClampedZoom = (nextZoom: number) => {
    const safeZoom = Math.min(CROP_MAX_ZOOM, Math.max(CROP_MIN_ZOOM, nextZoom));
    setZoom(safeZoom);
    if (!natural) return;
    const next = clampCropTransform({
      naturalWidth: natural.width,
      naturalHeight: natural.height,
      frameWidth: frame.width,
      frameHeight: frame.height,
      zoom: safeZoom,
      offsetX: offset.x,
      offsetY: offset.y,
    });
    setOffset({ x: next.offsetX, y: next.offsetY });
  };

  const applyOffset = (nextX: number, nextY: number) => {
    if (!natural) return;
    const next = clampCropTransform({
      naturalWidth: natural.width,
      naturalHeight: natural.height,
      frameWidth: frame.width,
      frameHeight: frame.height,
      zoom,
      offsetX: nextX,
      offsetY: nextY,
    });
    setOffset({ x: next.offsetX, y: next.offsetY });
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!natural || submitting) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: clamped.offsetX,
      originY: clamped.offsetY,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    applyOffset(
      drag.originX + (event.clientX - drag.startX),
      drag.originY + (event.clientY - drag.startY),
    );
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  };

  const handleStageKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 24 : 8;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      applyOffset(clamped.offsetX - step, clamped.offsetY);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      applyOffset(clamped.offsetX + step, clamped.offsetY);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      applyOffset(clamped.offsetX, clamped.offsetY - step);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      applyOffset(clamped.offsetX, clamped.offsetY + step);
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      setClampedZoom(zoom + 0.1);
    } else if (event.key === "-") {
      event.preventDefault();
      setClampedZoom(zoom - 0.1);
    }
  };

  const handleConfirmCrop = async () => {
    const img = imgRef.current;
    if (!img || !natural || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const rect = computeSourceCropRect({
        naturalWidth: natural.width,
        naturalHeight: natural.height,
        frameWidth: frame.width,
        frameHeight: frame.height,
        zoom: clamped.zoom,
        offsetX: clamped.offsetX,
        offsetY: clamped.offsetY,
      });
      const out = computeOutputDimensions(
        request.aspectRatio,
        rect.sw,
        rect.sh,
        request.maxLongSide ?? 1600,
      );
      const canvas = document.createElement("canvas");
      canvas.width = out.width;
      canvas.height = out.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Kanvas browser tidak tersedia.");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(
        img,
        rect.sx,
        rect.sy,
        rect.sw,
        rect.sh,
        0,
        0,
        out.width,
        out.height,
      );
      const file = await canvasToFile(canvas, request.fileName);
      await request.onConfirm(file);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Gagal memproses hasil potongan gambar.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSkipCrop = async () => {
    if (!(request.source instanceof File) || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await request.onConfirm(request.source);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal mengunggah berkas asli.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const shapeLabel = formatAspectLabel(request.aspectRatio);
  const renderedW = natural ? natural.width * clamped.scale : frame.width;
  const renderedH = natural ? natural.height * clamped.scale : frame.height;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) request.onCancel();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-card border border-genbi-line bg-white shadow-[0_24px_64px_-20px_rgba(15,48,105,0.35)]">
        <div className="relative z-10 flex items-start justify-between gap-4 border-b border-genbi-line bg-white px-5 py-4 md:px-6">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="font-heading text-lg font-bold text-genbi-ink"
            >
              Sesuaikan posisi · {request.title}
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Bingkai terkunci ke proporsi slot ({shapeLabel}). Seret foto untuk
              menggeser dan gunakan zoom agar subjek utama pas di dalam bingkai.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            disabled={submitting}
            onClick={request.onCancel}
            aria-label="Tutup dialog sesuaikan foto"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-genbi-soft hover:text-genbi-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div
          ref={stageWrapRef}
          className="relative flex flex-1 flex-col items-center justify-center overflow-hidden bg-genbi-soft px-4 py-6"
        >
          {error ? (
            <div className="max-w-md rounded-thumb border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          ) : (
            <div
              tabIndex={0}
              role="application"
              aria-label="Area geser foto. Seret dengan mouse atau sentuhan, atau pakai tombol panah untuk menggeser."
              onKeyDown={handleStageKeyDown}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={(event) => {
                if (!natural || submitting) return;
                event.preventDefault();
                setClampedZoom(zoom + (event.deltaY < 0 ? 0.12 : -0.12));
              }}
              style={{ width: frame.width, height: frame.height }}
              className="relative cursor-grab touch-none select-none overflow-hidden rounded-card bg-white ring-2 ring-genbi-blue shadow-[0_14px_34px_-14px_rgba(15,48,105,0.32)] active:cursor-grabbing focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-genbi-blue/40"
            >
              {objectUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  ref={imgRef}
                  src={objectUrl}
                  alt=""
                  draggable={false}
                  onLoad={(event) => {
                    const el = event.currentTarget;
                    setNatural({
                      width: el.naturalWidth,
                      height: el.naturalHeight,
                    });
                    setLoading(false);
                  }}
                  onError={() => {
                    setError("Berkas gambar tidak dapat dibaca oleh browser.");
                    setLoading(false);
                  }}
                  style={{
                    width: renderedW,
                    height: renderedH,
                    maxWidth: "none",
                    transform: `translate3d(${(frame.width - renderedW) / 2 + clamped.offsetX}px, ${(frame.height - renderedH) / 2 + clamped.offsetY}px, 0)`,
                  }}
                  className="pointer-events-none block select-none will-change-transform"
                />
              )}

              {/* Garis bantu rule-of-thirds dengan kontras lembut agar terbaca di foto terang maupun gelap. */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3"
              >
                <span className="border-b border-r border-white/60 shadow-[inset_0_0_0_0.5px_rgba(15,23,42,0.12)]" />
                <span className="border-b border-r border-white/60 shadow-[inset_0_0_0_0.5px_rgba(15,23,42,0.12)]" />
                <span className="border-b border-white/60 shadow-[inset_0_0_0_0.5px_rgba(15,23,42,0.12)]" />
                <span className="border-b border-r border-white/60 shadow-[inset_0_0_0_0.5px_rgba(15,23,42,0.12)]" />
                <span className="border-b border-r border-white/60 shadow-[inset_0_0_0_0.5px_rgba(15,23,42,0.12)]" />
                <span className="border-b border-white/60 shadow-[inset_0_0_0_0.5px_rgba(15,23,42,0.12)]" />
                <span className="border-r border-white/60 shadow-[inset_0_0_0_0.5px_rgba(15,23,42,0.12)]" />
                <span className="border-r border-white/60 shadow-[inset_0_0_0_0.5px_rgba(15,23,42,0.12)]" />
                <span />
              </div>

              {loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-white/80 text-genbi-blue">
                  <Loader2 className="h-6 w-6 animate-spin" aria-hidden />
                </div>
              )}
            </div>
          )}

          <p className="mt-3.5 flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <Move className="h-3.5 w-3.5 text-genbi-blue" aria-hidden />
            Seret gambar untuk mengatur fokus · gulir roda mouse untuk zoom
          </p>
        </div>

        <div className="relative z-10 space-y-4 border-t border-genbi-line bg-white px-5 py-4 md:px-6">
          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor={zoomId}
              className="text-xs font-semibold text-slate-700"
            >
              Perbesar
            </label>
            <button
              type="button"
              disabled={!natural || submitting || zoom <= CROP_MIN_ZOOM}
              onClick={() => setClampedZoom(zoom - 0.15)}
              aria-label="Perkecil zoom"
              className={BTN_SMALL}
            >
              <ZoomOut className="h-3.5 w-3.5" aria-hidden />
            </button>
            <input
              id={zoomId}
              type="range"
              min={CROP_MIN_ZOOM}
              max={CROP_MAX_ZOOM}
              step={0.02}
              value={clamped.zoom}
              disabled={!natural || submitting}
              onChange={(event) => setClampedZoom(Number(event.target.value))}
              className="h-2 min-w-[140px] flex-1 cursor-pointer accent-genbi-blue"
            />
            <button
              type="button"
              disabled={!natural || submitting || zoom >= CROP_MAX_ZOOM}
              onClick={() => setClampedZoom(zoom + 0.15)}
              aria-label="Perbesar zoom"
              className={BTN_SMALL}
            >
              <ZoomIn className="h-3.5 w-3.5" aria-hidden />
            </button>
            <span className="w-12 text-right font-heading text-xs font-bold tabular-nums text-genbi-ink">
              {Math.round(clamped.zoom * 100)}%
            </span>
            <button
              type="button"
              disabled={!natural || submitting}
              onClick={() => {
                setZoom(1);
                setOffset({ x: 0, y: 0 });
              }}
              className={BTN_SMALL}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reset
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={request.onCancel}
              className={BTN_SECONDARY}
            >
              Batal
            </button>
            {request.allowSkipCrop && request.source instanceof File && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSkipCrop()}
                className={BTN_SECONDARY}
              >
                Pakai tanpa potong
              </button>
            )}
            <button
              type="button"
              disabled={!natural || submitting || Boolean(error)}
              onClick={() => void handleConfirmCrop()}
              className={BTN_PRIMARY}
            >
              {submitting && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              )}
              {submitting
                ? "Memproses…"
                : (request.confirmLabel ?? "Terapkan & Unggah")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
