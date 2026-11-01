"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Loader2 } from "lucide-react";
import {
  transitionCmsProgram,
  type CmsProgramItem,
} from "@/lib/services/cms-program.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  SURFACE,
} from "../../ui";
import { ProgramApprovalButtons } from "./ProgramApprovalButtons";
import {
  PROGRAM_EXECUTION_LABEL,
  PROGRAM_STATUS_LABEL,
  programExecutionClass,
  programStatusClass,
} from "./status";

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Gagal menjalankan transisi status.";
};

const HINT: Record<string, string> = {
  /*
   * Salinan ini SENGAJA tidak menyebut Proposal sebagai syarat pengajuan:
   * server hanya mewajibkan judul, deskripsi, KPI/Target, format, dan jadwal
   * (lihat `assertSubmittable`). T11 (#126) mempertahankan keputusan itu —
   * Proposal dan LPJ tetap OPSIONAL untuk mengajukan — sehingga tidak ada
   * syarat yang disebut di sini tetapi tidak ditegakkan server.
   */
  DRAFT:
    "Lengkapi judul, deskripsi, KPI/Target, format, dan jadwal sebelum mengajukan. Proposal dan LPJ tidak diwajibkan. Admin global yang menyetujui dan menerbitkan.",
  REJECTED:
    "Program Kerja ditolak. Perbaiki sesuai catatan, lalu ajukan ulang ke admin global.",
  SUBMITTED: "Menunggu persetujuan admin global.",
  APPROVED: "Sudah disetujui; menunggu penerbitan admin global.",
  PUBLISHED:
    "Tayang di halaman program publik. Unggah LPJ setelah kegiatan selesai; mengganti dokumen yang sudah tayang diajukan lewat revisi.",
  ARCHIVED: "Program Kerja sudah diarsipkan.",
};

const VIEWER_HINT: Record<string, string> = {
  DRAFT: "Draft ini sedang disiapkan sekretaris divisi terkait.",
  REJECTED:
    "Ditolak dan sedang diperbaiki sekretaris divisi terkait sebelum diajukan ulang.",
  SUBMITTED: "Menunggu persetujuan admin global.",
  APPROVED: "Sudah disetujui; menunggu penerbitan admin global.",
  PUBLISHED: "Tayang di halaman program publik.",
  ARCHIVED: "Program Kerja sudah diarsipkan.",
};

const APPROVER_HINT: Record<string, string> = {
  DRAFT: "Masih draf sekretaris divisi; belum diajukan untuk persetujuan.",
  REJECTED: "Sudah ditolak; menunggu perbaikan sekretaris divisi.",
  SUBMITTED:
    "Tinjau isi dan berkas, lalu setujui untuk menerbitkan atau tolak dengan catatan.",
  APPROVED: "Sudah disetujui; menunggu penerbitan.",
  PUBLISHED: "Tayang di halaman program publik.",
  ARCHIVED: "Program Kerja sudah diarsipkan.",
};

/**
 * Kartu status Program Kerja untuk sekretaris divisi: pengajuan ke admin
 * global dan tautan publik setelah terbit. Persetujuan dan penerbitan
 * dijalankan admin global (ADR 0016 semangat yang sama untuk Program Kerja).
 */
export function ProgramActions({
  program,
  canManage = true,
  canApprove = false,
}: {
  program: CmsProgramItem;
  canManage?: boolean;
  canApprove?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const status = program.publicationStatus;
  const hint = (canApprove ? APPROVER_HINT : canManage ? HINT : VIEWER_HINT)[
    status
  ];

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await transitionCmsProgram(program.id, "SUBMITTED");
      router.refresh();
    } catch (err) {
      setError(extractMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`${SURFACE} p-5`}>
      <h2 className="text-sm font-semibold text-slate-900">Status publikasi</h2>
      <p className="mt-3 flex flex-wrap items-center gap-2">
        <span className={`${ADMIN_BADGE} ${programStatusClass(status)}`}>
          {PROGRAM_STATUS_LABEL[status] ?? status}
        </span>
        <span
          className={`${ADMIN_BADGE} ${programExecutionClass(
            program.executionStatus,
          )}`}
        >
          {PROGRAM_EXECUTION_LABEL[program.executionStatus] ??
            program.executionStatus}
        </span>
      </p>

      {status === "REJECTED" && program.rejectionReason ? (
        <p className="mt-3 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-700">
          Catatan penolakan: {program.rejectionReason}
        </p>
      ) : null}

      <div className="mt-4 flex flex-col gap-2">
        {canApprove && status === "SUBMITTED" && (
          <ProgramApprovalButtons programId={program.id} />
        )}
        {canManage && (status === "DRAFT" || status === "REJECTED") && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            className={`${BTN_CLEAN_PRIMARY} w-full`}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {busy ? "Memproses..." : "Ajukan untuk terbit"}
          </button>
        )}
        {status === "PUBLISHED" && (
          <a
            href={`/program/${program.id}`}
            target="_blank"
            rel="noreferrer"
            className={`${BTN_CLEAN_SECONDARY} w-full`}
          >
            <ExternalLink className="h-4 w-4" aria-hidden />
            Lihat publik
          </a>
        )}
      </div>

      {hint && (
        <p className="mt-4 text-xs leading-relaxed text-slate-500">{hint}</p>
      )}

      {error && (
        /*
         * Galat transisi WAJIB diumumkan (OBS-2 / T07 #137). Tanpa `role="alert"`
         * penolakan server hanya muncul secara visual: pengguna pembaca layar
         * menekan "Ajukan untuk terbit", tidak mendengar apa pun, dan tombolnya
         * kembali seperti semula — seolah tidak terjadi apa-apa.
         */
        <p
          role="alert"
          className="mt-3 rounded-[6px] border border-red-200 bg-red-50 px-3 py-2.5 text-xs leading-relaxed text-red-700"
        >
          {error}
        </p>
      )}
    </section>
  );
}
