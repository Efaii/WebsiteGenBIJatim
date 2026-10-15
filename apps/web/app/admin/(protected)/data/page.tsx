import { MasterDataManager } from "./MasterDataManager";
import { AdminForbiddenPanel } from "../AdminForbiddenPanel";
import { getCmsPageSession } from "@/lib/cms-guard";

export const metadata = { title: "Komisariat & Periode" };

export default async function AdminMasterDataPage() {
  const session = await getCmsPageSession();
  if (session.role !== "ADMIN_GLOBAL")
    return <AdminForbiddenPanel session={session} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
          Komisariat &amp; Periode
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
          Siapkan periode kepengurusan dan Divisi-nya tanpa coding. Periode baru
          wajib memiliki Divisi sebelum dapat dipakai mengimpor Awardee: pilih
          komisariat, tambah periode, lalu isi Divisi atau salin dari periode
          lain. Nama Divisi dapat dikoreksi tanpa memutus akun, Awardee, dan
          program. Penghapusan ditolak selama data masih dipakai.
        </p>
        <p className="mt-2 max-w-2xl text-xs leading-relaxed text-slate-500">
          Kolom &ldquo;Kesiapan impor&rdquo; di bawah hanya menyatakan apakah
          periode sudah punya Divisi. Kesiapan akun dan kesiapan publikasi
          konten adalah fakta terpisah, bukan turunan dari jumlah Divisi.
          Sekretaris umum menyiapkan Divisi komisariatnya lewat menu{" "}
          <strong className="font-semibold text-slate-700">Divisi Kepengurusan</strong>.
        </p>
      </div>
      <MasterDataManager />
    </div>
  );
}
