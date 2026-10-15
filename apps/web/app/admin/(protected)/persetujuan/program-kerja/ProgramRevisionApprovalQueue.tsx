"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  History,
  Star,
} from "lucide-react";
import {
  CMS_REVISION_STATUS_LABEL,
  cmsProgramScheduleLabel,
  cmsRevisionDiffSummary,
  cmsRevisionProposalToItem,
  transitionCmsProgramRevision,
  type CmsProgramItem,
  type CmsProgramRevisionDiffEntry,
  type CmsProgramRevisionQueueItem,
} from "@/lib/services/cms-program.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_SMALL,
  SURFACE,
  SURFACE_MUTED,
} from "../../../ui";
import { ProgramAdminMeta } from "../../proker/[id]/ProgramAdminMeta";
import { ProgramDetail } from "../../proker/[id]/ProgramDetail";
import { ProgramArtifacts } from "../../proker/ProgramArtifacts";
import { ReviewWorkspace } from "../ReviewWorkspace";

/*
 * Kartu review REVISI Program Kerja terbit (T12 / issue #128).
 *
 * Kenapa berkas tersendiri, bukan menambah cabang di antrean pengajuan baru:
 * keputusan yang diambil reviewer BERBEDA, dan mencampurnya akan membuat dua
 * arti "Setujui & terbitkan" pada satu layar.
 *
 * - Pengajuan BARU (`publishCmsProgram`): program belum pernah tayang; menyetujui
 *   berarti menerbitkannya untuk pertama kali.
 * - REVISI (`transitionCmsProgramRevision` + `PUBLISHED`): program SUDAH tayang;
 *   menyetujui berarti MENGGANTIKAN versi yang sedang dilihat pengunjung, dan
 *   versi lamanya masuk riwayat.
 *
 * Karena itu kartu ini selalu menampilkan "yang sedang tayang" dan "usulan"
 * berdampingan. Reviewer tidak boleh harus menebak mana yang akan berubah, dan
 * "Setujui & terbitkan" di sini selalu didahului konfirmasi yang menyebut
 * akibatnya.
 *
 * `ReviewWorkspace` TIDAK diubah sedikit pun: kontrak `ReviewWorkspaceItem`
 * tetap apa adanya (frozen), dan antrean revisi memakai tipe `MANUAL` yang sama
 * dengan pengajuan baru. Yang berbeda hanya isi detail dan aksi keputusannya,
 * yang memang disediakan halaman lewat `renderDetail`/`onApprove`/`onReject`.
 */

/** Tabel perbandingan; baris yang berubah ditandai supaya terbaca sekilas. */
function DiffTable({ entries }: { entries: CmsProgramRevisionDiffEntry[] }) {
  const changed = entries.filter((entry) => entry.changed);
  if (entries.length === 0)
    return (
      <p className="text-xs leading-relaxed text-slate-500">
        Perbandingan tidak tersedia untuk revisi ini.
      </p>
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-left text-xs">
        <caption className="sr-only">
          Perbandingan versi terbit dan usulan revisi
        </caption>
        <thead>
          <tr className="border-b border-genbi-line text-[11px] uppercase tracking-wider text-slate-500">
            <th scope="col" className="py-2 pr-3 font-semibold">Bagian</th>
            <th scope="col" className="py-2 pr-3 font-semibold">Sedang tayang</th>
            <th scope="col" className="py-2 font-semibold">Usulan revisi</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr
              key={entry.field}
              className={`border-b border-genbi-line/70 align-top ${
                entry.changed ? "bg-amber-50/50" : ""
              }`}
            >
              <th scope="row" className="w-[20%] py-2 pr-3 text-left font-semibold text-slate-700">
                {entry.label}
                {entry.changed ? (
                  <span className="ml-1.5 font-normal text-amber-700">berubah</span>
                ) : null}
              </th>
              <td className="w-[40%] break-words py-2 pr-3 text-slate-500">{entry.before}</td>
              <td className="w-[40%] break-words py-2 text-slate-800">{entry.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {changed.length === 0 ? (
        <p className="mt-2 text-xs leading-relaxed text-amber-700">
          Tidak ada perbedaan isi, galeri, atau dokumen. Terbitkan hanya bila
          memang tidak ada perubahan yang diperlukan, atau tolak dengan catatan.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Detail satu usulan revisi di dalam workspace review.
 *
 * Panel dokumen dipanggil dengan `canManage={false}`: reviewer MEMBACA saja.
 * Keputusan tidak boleh menyunting dokumen diam-diam, dan usulan pengganti hanya
 * dapat dibuka Admin Global (aturan T11).
 *
 * Bentuk publik usulan disusun SEKALI di `ProgramRevisionApprovalQueue` dan
 * diteruskan ke sini sebagai `asProgramItem`, supaya tabel perbandingan, detail,
 * dan panel dokumen membaca objek yang sama.
 */
function RevisionReviewDetail({
  item,
  asProgramItem,
  scheduleLabel,
}: {
  item: CmsProgramRevisionQueueItem;
  asProgramItem: CmsProgramItem;
  scheduleLabel: string | null;
}) {
  const stagedCount =
    (item.artifactSlots.proposal.staged ? 1 : 0) + (item.artifactSlots.lpj.staged ? 1 : 0);
  const stagedImages = item.images.filter((image) => image.staged).length;

  return (
    <div className="space-y-4">
      <div className={`${SURFACE_MUTED} p-3`}>
        <p className="flex flex-wrap items-center gap-2 text-xs">
          <span className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`}>
            <History className="mr-1 h-3 w-3" aria-hidden />
            Revisi Program Kerja terbit
          </span>
          <span className="text-slate-600">
            {item.program.publicationStatus === "PUBLISHED"
              ? "Versi terbit tetap tayang sampai keputusan ini diterbitkan."
              : `Program Kerja berstatus ${item.program.publicationStatus}: revisi ini belum dapat diterbitkan.`}
          </span>
        </p>
        <p className="mt-2 text-xs leading-relaxed text-slate-500">
          {cmsRevisionDiffSummary(item.diff)}
        </p>
        {stagedImages > 0 || stagedCount > 0 ? (
          <p className="mt-2 text-xs leading-relaxed text-amber-800">
            Usulan ini menyertakan{" "}
            {[
              stagedImages > 0 ? `${stagedImages} gambar yang belum terbit` : null,
              stagedCount > 0 ? `${stagedCount} usulan pengganti dokumen` : null,
            ]
              .filter(Boolean)
              .join(" dan ")}
            . Semuanya baru berlaku bila revisi ini diterbitkan.
          </p>
        ) : null}
      </div>

      <DiffTable entries={item.diff} />

      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Bentuk yang diusulkan
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Presentasi publik yang sama dengan halaman Program Kerja, dirender dari
          isi usulan — bukan dari versi yang sedang tayang.
        </p>
        <div className="mt-2 rounded-[10px] border border-genbi-line bg-white p-3">
          <ProgramDetail program={asProgramItem} scheduleLabel={scheduleLabel} />
        </div>
      </div>

      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Metadata program
        </h3>
        <div className="mt-2">
          <ProgramAdminMeta program={asProgramItem} />
        </div>
      </div>

      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Dokumen privat
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Slot di bawah menampilkan USULAN pengganti yang akan dipromosikan bila
          revisi ini diterbitkan. Dokumen yang sedang berlaku tetap dapat diunduh
          sampai saat itu, dan di sini reviewer hanya membaca.
        </p>
        <div className="mt-2">
          <ProgramArtifacts
            program={asProgramItem}
            canManage={false}
            role="ADMIN_GLOBAL"
          />
        </div>
      </div>

      {item.live.gallery.length > 0 ? (
        <p className="flex items-start gap-2 rounded-[6px] border border-genbi-line bg-white px-3 py-2.5 text-xs leading-relaxed text-slate-500">
          <Star className="mt-0.5 h-3.5 w-3.5 shrink-0 text-genbi-blue" aria-hidden />
          Versi yang sedang tayang memiliki {item.live.gallery.length} gambar
          {item.live.cover ? " dengan satu cover terpilih" : ""}. Setelah
          penerbitan, galeri berurutan dan cover dari usulan ini yang dipakai, dan
          versi lama tersimpan sebagai riwayat.
        </p>
      ) : null}

      <p className="text-xs leading-relaxed text-slate-400">
        Mode review: isi Program Kerja dan dokumen tidak dapat diubah di sini.
        Perbaikan dikembalikan ke pengaju lewat penolakan bercatatan. Menolak tidak
        menghapus gambar atau dokumen yang sudah disiapkan, dan tidak mengubah
        versi terbit sama sekali.
      </p>
    </div>
  );
}

/** Bentuk tampilan satu baris antrean; `ReviewWorkspaceItem` tetap frozen. */
export type RevisionQueueRow = {
  id: string;
  revisionId: string;
  programId: string;
  title: string;
  subtitle: string;
  context: string;
  submittedAt: string;
  statusLabel: string;
  statusClass: string;
};

const STATUS_CLASS: Record<string, string> = {
  SUBMITTED: "border-amber-200 bg-amber-50 text-amber-800",
  APPROVED: "border-genbi-line bg-genbi-soft text-slate-700",
};

/**
 * Antrean review revisi.
 *
 * `items` disiapkan di sini (bukan di `page.tsx`) karena halaman ini memuat dua
 * antrean terpisah - pengajuan baru dan revisi - dan percampuran keduanya di
 * satu daftar akan membuat satu tombol "Setujui & terbitkan" memiliki dua arti.
 */
export function ProgramRevisionApprovalQueue({
  revisions,
  loadError,
}: {
  revisions: CmsProgramRevisionQueueItem[];
  loadError: string | null;
}) {
  const router = useRouter();
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  /*
   * Item workspace dibangun dari usulan, dan `asProgramItem` disiapkan sekali
   * agar tabel perbandingan, detail, dan panel dokumen membaca objek yang SAMA
   * - tidak ada dua komposisi usulan pada satu kartu.
   */
  const rows = useMemo(
    () =>
      revisions.map((item) => {
        /*
         * `program` di payload antrean sengaja tipis (judul, divisi, status,
         * komisariat, periode). Komponen detail hanya membaca field yang memang
         * diproyeksikan usulan, dan `cmsRevisionProposalToItem` mengisi setiap
         * field itu secara eksplisit - jadi tidak ada nilai versi terbit yang
         * bocor ke tampilan usulan.
         */
        const base = {
          id: item.program.id,
          namaProker: item.program.namaProker,
          divisi: item.program.divisi,
          deskripsiProker: "",
          formatPelaksanaan: item.format,
          objectives: null,
          startDate: item.startDate,
          endDate: item.endDate,
          publicationStatus: item.program.publicationStatus,
          executionStatus: "PLANNED",
          rejectionReason: item.rejectionReason,
          authorAccountId: null,
          updatedAt: item.submittedAt,
          artifacts: [],
          commissariat: item.program.commissariat ?? undefined,
          periodLabel: item.program.periodLabel,
        } as CmsProgramItem;
        const asProgramItem = cmsRevisionProposalToItem(base, item);
        return {
          item,
          asProgramItem,
          scheduleLabel: cmsProgramScheduleLabel(asProgramItem),
          workspace: {
            id: item.revisionId,
            title: item.title || "(tanpa judul)",
            subtitle: `${item.program.commissariat?.name ?? "Komisariat belum tertaut"} - ${
              item.divisi || "Divisi belum diisi"
            }`,
            context: `${item.program.periodLabel ?? "Periode belum tertaut"} - revisi Program Kerja terbit`,
            submittedAt: item.submittedAt,
            statusLabel: CMS_REVISION_STATUS_LABEL[item.publicationStatus],
            statusClass: STATUS_CLASS[item.publicationStatus] ?? STATUS_CLASS.SUBMITTED,
            kind: "MANUAL" as const,
          },
        };
      }),
    [revisions],
  );

  const byId = useMemo(() => new Map(rows.map((row) => [row.workspace.id, row])), [rows]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) =>
      [row.workspace.title, row.workspace.subtitle, row.workspace.context]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [rows, query]);

  return (
    <div className="space-y-4">
      {conflictNotice ? (
        <div
          role="alert"
          className={`${SURFACE} flex items-start gap-2 border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-800`}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">Revisi sudah diproses.</span>{" "}
            {conflictNotice}
          </span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="revisi-antrean-cari">
          Cari revisi
        </label>
        <input
          id="revisi-antrean-cari"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Cari revisi..."
          className="w-full max-w-xs rounded-[6px] border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-genbi-blue focus:ring-2 focus:ring-genbi-blue/20"
        />
        <span className="text-xs text-slate-500">
          {filtered.length} dari {rows.length} revisi menunggu
        </span>
      </div>

      {loadError ? (
        <div className={`${SURFACE} px-4 py-3 text-sm text-red-700`} role="alert">
          {loadError}
          <button
            type="button"
            onClick={() => router.refresh()}
            className={`${BTN_CLEAN_SMALL} ml-3`}
          >
            Muat ulang
          </button>
        </div>
      ) : null}

      {!loadError && rows.length === 0 ? (
        <div className={`${SURFACE} px-4 py-6 text-sm text-slate-500`}>
          <p className="font-semibold text-slate-700">
            Tidak ada revisi menunggu keputusan
          </p>
          <p className="mt-1 leading-relaxed">
            Revisi Program Kerja yang sudah terbit muncul di sini setelah pengaju
            mengajukannya. Pengajuan Program Kerja baru ada di antrean di atas.
          </p>
        </div>
      ) : null}

      {rows.length > 0 ? (
        <ReviewWorkspace
          items={filtered.map((row) => row.workspace)}
          searchPlaceholder="Cari judul, komisariat, atau divisi..."
          emptyTitle="Tidak ada revisi yang cocok"
          emptyBody="Ubah kata kunci pencarian untuk melihat revisi lainnya."
          loading={false}
          error={null}
          onRefresh={() => router.refresh()}
          renderDetail={(workspaceItem) => {
            const row = byId.get(workspaceItem.id);
            return row ? (
              <RevisionReviewDetail
                item={row.item}
                asProgramItem={row.asProgramItem}
                scheduleLabel={row.scheduleLabel}
              />
            ) : null;
          }}
          onApprove={async (workspaceItem) => {
            const row = byId.get(workspaceItem.id);
            if (!row) return;
            /*
             * SATU keputusan: server mempromosikan isi, galeri, dan dokumen di
             * dalam satu transaksi. Tidak ada langkah kedua yang dapat
             * tersangkut setengah jalan.
             */
            await transitionCmsProgramRevision(
              row.item.program.id,
              row.item.revisionId,
              "PUBLISHED",
            );
            router.refresh();
          }}
          onReject={async (workspaceItem, reason) => {
            const row = byId.get(workspaceItem.id);
            if (!row) return;
            await transitionCmsProgramRevision(
              row.item.program.id,
              row.item.revisionId,
              "REJECTED",
              reason,
            );
            router.refresh();
          }}
          onConflict={(message) => {
            setConflictNotice(message);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

export default ProgramRevisionApprovalQueue;
