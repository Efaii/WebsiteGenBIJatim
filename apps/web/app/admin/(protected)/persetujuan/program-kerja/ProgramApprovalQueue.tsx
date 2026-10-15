"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import {
  cmsProgramArtifactSlots,
  cmsProgramFormatLabel,
  cmsProgramScheduleLabel,
  publishCmsProgram,
  transitionCmsProgram,
  type CmsProgramItem,
} from "@/lib/services/cms-program.service";
import { FIELD_CLEAN, LABEL_CLEAN, SURFACE, SURFACE_MUTED } from "../../../ui";
import {
  PROGRAM_STATUS_LABEL,
  programStatusClass,
} from "../../proker/status";
import { ProgramAdminMeta } from "../../proker/[id]/ProgramAdminMeta";
import { ProgramDetail } from "../../proker/[id]/ProgramDetail";
import { ProgramArtifacts } from "../../proker/ProgramArtifacts";
import { ReviewWorkspace } from "../ReviewWorkspace";

/**
 * Detail review Program Kerja: memakai ulang komponen detail admin yang sama
 * (`ProgramDetail` + `ProgramAdminMeta`) supaya informasi yang dibaca reviewer
 * identik dengan halaman detail Program Kerja, ditambah panel Proposal & LPJ.
 *
 * Mode review tidak menyediakan aksi edit konten sama sekali; panel berkas
 * dipanggil dengan `canManage={false}` sehingga hanya menampilkan unduhan.
 *
 * Untuk T11 (#126), Admin Global dapat memeriksa dokumen pengajuan saat review:
 * `canDownloadProgramArtifact` mengizinkan Proposal pada `SUBMITTED`, dan usulan
 * pengganti (`STAGED`) hanya dapat dibuka Admin Global. Reviewer TIDAK dapat
 * mengunggah, mengganti, atau membatalkan dokumen di sini — itu kewenangan
 * pengaju, dan keputusan review tidak boleh menyunting dokumen diam-diam.
 */
function ProgramReviewDetail({ program }: { program: CmsProgramItem }) {
  const slots = program.artifactSlots ?? cmsProgramArtifactSlots(program.artifacts);
  const stagedCount =
    (slots.proposal.staged ? 1 : 0) + (slots.lpj.staged ? 1 : 0);

  return (
    <div className="space-y-4">
      <ProgramDetail
        program={program}
        scheduleLabel={cmsProgramScheduleLabel(program)}
      />
      <ProgramAdminMeta program={program} />
      {stagedCount > 0 ? (
        <p className="rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">
          Pengajuan ini menyertakan {stagedCount} usulan pengganti dokumen. Usulan
          tidak berlaku sampai revisinya disetujui; dokumen yang sedang tayang
          tetap yang lama.
        </p>
      ) : null}
      <ProgramArtifacts program={program} canManage={false} role="ADMIN_GLOBAL" />
      <p
        className={`${SURFACE_MUTED} p-3 text-xs leading-relaxed text-slate-500`}
      >
        Mode review: isi Program Kerja tidak dapat diedit di sini, dan dokumen
        tidak dapat diunggah, diganti, atau dibatalkan. Perbaikan dikembalikan ke
        pengaju lewat penolakan bercatatan; keputusan publikasi tidak mengubah
        status pelaksanaan program.
      </p>
    </div>
  );
}

/**
 * Antrean Persetujuan Program Kerja (#111).
 *
 * Data pengajuan SUBMITTED lintas komisariat dimuat server (lihat `page.tsx`)
 * lalu diteruskan sebagai prop; kegagalan muat dibedakan dari antrean kosong
 * lewat `loadError`, dan penyelarasan antrean memakai `router.refresh()`.
 *
 * Keputusan "Setujui & terbitkan" dijalankan SATU langkah ke server
 * (`publishCmsProgram`): pengajuan SUBMITTED langsung menjadi PUBLISHED secara
 * atomik, jadi tidak ada celah di mana pengajuan tersangkut di APPROVED bila
 * tahap berikutnya gagal. Konflik reviewer (409, mis. sudah diproses admin lain)
 * dibiarkan naik sebagai error agar workspace memanggil `onConflict`.
 */
export function ProgramApprovalQueue({
  programs,
  loadError,
}: {
  programs: CmsProgramItem[];
  loadError: string | null;
}) {
  const router = useRouter();
  const [komisariat, setKomisariat] = useState("");
  const [periode, setPeriode] = useState("");
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);

  const programById = useMemo(
    () => new Map(programs.map((program) => [program.id, program])),
    [programs],
  );

  const komisariatOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const program of programs) {
      if (program.commissariat)
        map.set(program.commissariat.slug, program.commissariat.name);
    }
    return [...map.entries()]
      .map(([slug, name]) => ({ slug, name }))
      .sort((left, right) => left.name.localeCompare(right.name, "id"));
  }, [programs]);

  const periodeOptions = useMemo(() => {
    const labels = new Set<string>();
    for (const program of programs) {
      if (komisariat && program.commissariat?.slug !== komisariat) continue;
      if (program.periodLabel) labels.add(program.periodLabel);
    }
    return [...labels].sort((left, right) => left.localeCompare(right, "id"));
  }, [programs, komisariat]);

  const filterPredicate = useCallback(
    (item: { id: string }): boolean => {
      if (!komisariat && !periode) return true;
      const program = programById.get(item.id);
      if (!program) return false;
      if (komisariat && program.commissariat?.slug !== komisariat) return false;
      if (periode && program.periodLabel !== periode) return false;
      return true;
    },
    [komisariat, periode, programById],
  );

  const resetFilters = useCallback(() => {
    setKomisariat("");
    setPeriode("");
  }, []);

  const notifyQueueChanged = () => {
    window.dispatchEvent(new Event("admin:approvals-changed"));
  };

  return (
    <div className="space-y-4">
      {conflictNotice ? (
        <div
          className={`${SURFACE} flex items-start gap-2 border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-800`}
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">Pengajuan sudah diproses.</span>{" "}
            {conflictNotice}
          </span>
        </div>
      ) : null}

      <ReviewWorkspace
        items={programs.map((program) => ({
          id: program.id,
          title: program.namaProker,
          subtitle: `${program.commissariat?.name ?? "Komisariat belum tertaut"} - ${program.divisi || "Divisi belum diisi"}`,
          context:
            cmsProgramScheduleLabel(program) ??
            cmsProgramFormatLabel(program.formatPelaksanaan) ??
            "Jadwal belum diisi",
          submittedAt: program.updatedAt,
          statusLabel:
            PROGRAM_STATUS_LABEL[program.publicationStatus] ??
            program.publicationStatus,
          statusClass: programStatusClass(program.publicationStatus),
        }))}
        error={loadError}
        onRetry={() => router.refresh()}
        onRefresh={() => router.refresh()}
        onResetFilters={resetFilters}
        filtersActive={komisariat !== "" || periode !== ""}
        filters={
          <>
            <div className="min-w-[160px]">
              <label className={LABEL_CLEAN} htmlFor="review-proker-komisariat">
                Komisariat
              </label>
              <select
                id="review-proker-komisariat"
                value={komisariat}
                onChange={(event) => {
                  setKomisariat(event.target.value);
                  setPeriode("");
                }}
                className={FIELD_CLEAN}
              >
                <option value="">Semua komisariat</option>
                {komisariatOptions.map((option) => (
                  <option key={option.slug} value={option.slug}>
                    {option.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[140px]">
              <label className={LABEL_CLEAN} htmlFor="review-proker-periode">
                Periode
              </label>
              <select
                id="review-proker-periode"
                value={periode}
                onChange={(event) => setPeriode(event.target.value)}
                className={FIELD_CLEAN}
              >
                <option value="">Semua periode</option>
                {periodeOptions.map((label) => (
                  <option key={label} value={label}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </>
        }
        filterPredicate={
          komisariat !== "" || periode !== "" ? filterPredicate : undefined
        }
        searchPlaceholder="Cari judul, komisariat, atau divisi..."
        emptyTitle="Tidak ada Program Kerja menunggu persetujuan"
        emptyBody="Pengajuan dari sekretaris divisi akan muncul di sini."
        renderDetail={(item) => {
          const program = programById.get(item.id);
          return program ? <ProgramReviewDetail program={program} /> : null;
        }}
        onApprove={async (item) => {
          await publishCmsProgram(item.id);
          notifyQueueChanged();
        }}
        onReject={async (item, reason) => {
          await transitionCmsProgram(item.id, "REJECTED", reason);
          notifyQueueChanged();
        }}
        onConflict={(message) => {
          setConflictNotice(message);
          router.refresh();
        }}
      />
    </div>
  );
}
