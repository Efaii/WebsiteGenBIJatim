import { SURFACE, TABLE_HEAD } from "../../ui";

/**
 * Loading state daftar Program Kerja: kerangka tabel clean supaya transisi
 * tidak melompat dan operator tahu data sedang diambil.
 */
export default function Loading() {
  return (
    <div className="space-y-6" role="status" aria-live="polite">
      <span className="sr-only">Memuat daftar Program Kerja</span>
      <div className="space-y-2">
        <div className="h-7 w-72 animate-pulse rounded-[6px] bg-slate-200" />
        <div className="h-4 w-96 max-w-full animate-pulse rounded-[6px] bg-slate-100" />
      </div>
      <div className={`${SURFACE} overflow-hidden`}>
        <div className={`${TABLE_HEAD} flex gap-4 px-4 py-3`}>
          <div className="h-3 w-40 animate-pulse rounded-[4px] bg-slate-200" />
          <div className="h-3 w-24 animate-pulse rounded-[4px] bg-slate-200" />
          <div className="h-3 w-20 animate-pulse rounded-[4px] bg-slate-200" />
        </div>
        <ul className="divide-y divide-genbi-line">
          {Array.from({ length: 6 }).map((_, index) => (
            <li key={index} className="flex items-center gap-4 px-4 py-4">
              <div className="h-4 flex-1 animate-pulse rounded-[4px] bg-slate-100" />
              <div className="h-4 w-28 animate-pulse rounded-[4px] bg-slate-100" />
              <div className="h-5 w-20 animate-pulse rounded-[4px] bg-slate-100" />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
