"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Monitor, Smartphone, X } from "lucide-react";

type ViewportMode = "desktop" | "mobile";

/**
 * Merender komponen React di dalam iframe selebar 390px dengan salinan
 * stylesheet dokumen utama, sehingga aturan `@media` Tailwind & CSS Modules
 * benar-benar aktif dalam mode mobile.
 */
function MobilePreviewFrame({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [mountNode, setMountNode] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    let disposed = false;

    const hydrateIframe = () => {
      if (disposed) return;
      const doc = iframe.contentDocument;
      if (!doc) return;

      doc.documentElement.className = document.documentElement.className;
      doc.documentElement.lang = document.documentElement.lang || "id";

      doc.head.innerHTML = "";
      const base = doc.createElement("base");
      base.href = window.location.origin;
      doc.head.appendChild(base);

      document.head
        .querySelectorAll('link[rel="stylesheet"], style')
        .forEach((node) => {
          doc.head.appendChild(node.cloneNode(true));
        });

      doc.body.className = `${document.body.className} bg-white font-sans overflow-x-hidden`.trim();
      doc.body.style.margin = "0";

      let root = doc.getElementById("cms-mobile-preview-root");
      if (!root) {
        root = doc.createElement("div");
        root.id = "cms-mobile-preview-root";
        doc.body.innerHTML = "";
        doc.body.appendChild(root);
      }
      setMountNode(root);
    };

    if (iframe.contentDocument?.readyState === "complete") {
      hydrateIframe();
    } else {
      iframe.addEventListener("load", hydrateIframe, { once: true });
    }

    return () => {
      disposed = true;
      iframe.removeEventListener("load", hydrateIframe);
    };
  }, []);

  return (
    <div className="flex min-h-full w-full items-start justify-center bg-slate-100 px-4 py-6">
      <div className="overflow-hidden rounded-[28px] border-[8px] border-slate-900 bg-white shadow-2xl">
        <iframe
          ref={iframeRef}
          title={title}
          src="about:blank"
          className="block h-[76vh] w-[390px] max-w-[calc(100vw-48px)] border-0 bg-white"
        />
        {mountNode &&
          createPortal(
            <div
              onClickCapture={(event) => {
                if ((event.target as HTMLElement).closest("a")) {
                  event.preventDefault();
                }
              }}
              className="relative min-h-full bg-white font-sans selection:bg-genbi-haze selection:text-slate-900"
              style={{ transform: "translateZ(0)" }}
            >
              {children}
            </div>,
            mountNode,
          )}
      </div>
    </div>
  );
}

/**
 * Modal pratinjau layar lebar untuk satu section maupun seluruh halaman CMS.
 *
 * Memakai komponen publik asli agar tampilan draft di Desktop dan Mobile
 * (390px) sama persis dengan yang tayang di situs.
 */
export function SectionPreviewModal({
  open,
  title,
  subtitle = "Tampilan draft · tautan dinonaktifkan saat pratinjau",
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <SectionPreviewDialog title={title} subtitle={subtitle} onClose={onClose}>
      {children}
    </SectionPreviewDialog>
  );
}

function SectionPreviewDialog({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const headingId = useId();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [viewport, setViewport] = useState<ViewportMode>("desktop");

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
      previousFocus?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-2 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex h-[92vh] w-full max-w-[1440px] flex-col overflow-hidden rounded-card border border-genbi-line bg-white shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-genbi-line bg-white px-4 py-3 md:px-6">
          <div className="min-w-0">
            <h2
              id={headingId}
              className="truncate font-heading text-base font-bold text-genbi-ink md:text-lg"
            >
              {title}
            </h2>
            <p className="text-xs text-slate-600">{subtitle}</p>
          </div>

          <div className="flex items-center gap-2">
            <div
              role="group"
              aria-label="Pilih ukuran pratinjau"
              className="inline-flex rounded-full border border-genbi-line bg-genbi-soft p-1"
            >
              <button
                type="button"
                aria-pressed={viewport === "desktop"}
                onClick={() => setViewport("desktop")}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue ${
                  viewport === "desktop"
                    ? "bg-genbi-blue text-white"
                    : "text-slate-600 hover:text-genbi-ink"
                }`}
              >
                <Monitor className="h-3.5 w-3.5" aria-hidden />
                Desktop
              </button>
              <button
                type="button"
                aria-pressed={viewport === "mobile"}
                onClick={() => setViewport("mobile")}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue ${
                  viewport === "mobile"
                    ? "bg-genbi-blue text-white"
                    : "text-slate-600 hover:text-genbi-ink"
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" aria-hidden />
                Mobile
              </button>
            </div>

            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-genbi-soft hover:text-genbi-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue"
            >
              <X className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">Tutup</span>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-slate-100">
          {viewport === "mobile" ? (
            <MobilePreviewFrame title={`${title} (Mobile)`}>
              {children}
            </MobilePreviewFrame>
          ) : (
            <div
              data-cms-preview-desktop
              onClickCapture={(event) => {
                if ((event.target as HTMLElement).closest("a")) {
                  event.preventDefault();
                }
              }}
              className="relative min-h-full bg-white font-sans selection:bg-genbi-haze selection:text-slate-900"
              style={{ transform: "translateZ(0)" }}
            >
              {children}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
