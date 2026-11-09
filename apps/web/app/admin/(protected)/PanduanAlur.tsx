import { Fragment } from "react";
import Link from "next/link";
import { ArrowRight, Info, MoveRight } from "lucide-react";
import {
  PANDUAN_FLOWS,
  PANDUAN_ROLE_LABEL,
  type PanduanFlow,
  type PanduanRole,
  type PanduanStep,
} from "./panduan-alur";
import { PANEL } from "../ui";

/*
 * Panel "Panduan" pada dashboard Sekretaris umum & Sekretaris divisi.
 *
 * Menggantikan grafik "Berita terbit enam bulan terakhir" yang tidak memberi
 * tindakan apa pun bagi kedua peran itu. Bentuknya diagram alur LANDSCAPE:
 * setiap tugas satu baris langkah kiri-ke-kanan, sehingga urutan kerja terbaca
 * sekali lihat tanpa menggulir ke bawah.
 *
 * Sengaja tanpa state klien: seluruh isi berasal dari `panduan-alur.ts` yang
 * sudah diuji, dan panel ini tidak menambah JavaScript ke halaman.
 */

/*
 * Kartu melebar mengisi lebar panel (flex-1) tetapi tidak pernah lebih sempit
 * dari `min-w`. Dengan begitu alur 4–5 langkah mengisi baris tanpa gulir,
 * sedangkan alur 6 langkah (impor Awardee) memang menggeser mendatar — bukan
 * terpotong seperti kalau lebarnya dipatok.
 */
const STEP_WIDTH = "min-w-[10.5rem] flex-1";

function StepCard({
  step,
  index,
}: {
  step: PanduanStep;
  index: number;
}) {
  const body = (
    <>
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-genbi-blue text-[11px] font-bold tabular-nums text-white">
        {index + 1}
      </span>
      <span className="mt-2 block text-xs font-semibold leading-snug text-slate-900">
        {step.label}
      </span>
      {step.detail ? (
        <span className="mt-1 block text-[11px] leading-relaxed text-slate-500">
          {step.detail}
        </span>
      ) : null}
      {step.href ? (
        <span className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-genbi-blue">
          Buka halaman
          <MoveRight className="h-3 w-3" aria-hidden />
        </span>
      ) : null}
    </>
  );

  return (
    <li className={`${STEP_WIDTH} rounded-[8px] border border-genbi-line bg-white p-3`}>
      {step.href ? (
        <Link
          href={step.href}
          className="block rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue/50"
        >
          {body}
        </Link>
      ) : (
        body
      )}
    </li>
  );
}

function FlowDiagram({ flow }: { flow: PanduanFlow }) {
  return (
    <div className="rounded-[8px] border border-genbi-line bg-genbi-soft/40 p-4">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 className="font-heading text-sm font-bold tracking-tight text-slate-900">
          {flow.title}
        </h3>
        <span className="text-[11px] font-semibold tabular-nums text-slate-400">
          {flow.steps.length} langkah
        </span>
      </div>
      <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600">
        {flow.goal}
      </p>

      {/* Alur landscape: satu baris kiri-ke-kanan. Kartu melebar mengisi ruang
          yang ada, dan hanya digulir mendatar bila jumlah langkahnya memang
          tidak lagi muat (mis. alur impor Awardee yang enam langkah). */}
      <div className="-mx-1 mt-3 overflow-x-auto px-1 pb-1">
        <ol className="flex min-w-full items-stretch gap-1">
          {flow.steps.map((step, index) => (
            <Fragment key={`${flow.id}-${index}`}>
              <StepCard step={step} index={index} />
              {index < flow.steps.length - 1 ? (
                <li
                  className="flex w-5 shrink-0 items-center justify-center text-slate-300"
                  aria-hidden
                >
                  <ArrowRight className="h-4 w-4" />
                </li>
              ) : null}
            </Fragment>
          ))}
        </ol>
      </div>

      {flow.note ? (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500">
          <Info className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" aria-hidden />
          <span>{flow.note}</span>
        </p>
      ) : null}
    </div>
  );
}

export function PanduanAlur({ role }: { role: PanduanRole }) {
  const flows = PANDUAN_FLOWS[role];

  return (
    <section className={`${PANEL} p-5`} aria-labelledby="panduan-dashboard">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="panduan-dashboard"
          className="text-sm font-semibold text-slate-900"
        >
          Panduan
        </h2>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {PANDUAN_ROLE_LABEL[role]} · {flows.length} alur kerja
        </p>
      </div>
      <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-500">
        Alur kerja yang dapat Anda jalankan sendiri, urut dari kiri ke kanan.
        Setiap kotak adalah satu tindakan dengan nama tombol apa adanya.
      </p>

      <div className="mt-4 space-y-3">
        {flows.map((flow) => (
          <FlowDiagram key={flow.id} flow={flow} />
        ))}
      </div>
    </section>
  );
}
