import { AdminForbiddenPanel } from "../../AdminForbiddenPanel";
import { getCmsPageSession } from "@/lib/cms-guard";
import { NewsApprovalQueue } from "./NewsApprovalQueue";

export const metadata = { title: "Persetujuan Berita" };

/**
 * Antrean Persetujuan Berita untuk admin global (#110).
 *
 * Seluruh Berita berstatus SUBMITTED dari semua komisariat ditampilkan lewat
 * permukaan review bersama (`ReviewWorkspace`): antrean urut paling lama,
 * pencarian, detail berisi atribusi + isi teks kaya tersanitasi + gambar, dan
 * aksi setujui-terbitkan/tolak dengan catatan. Antrean dimuat klien agar
 * loading/gagal/kosong dibedakan; angka antrean juga muncul sebagai badge di
 * menu sidebar (`AdminSidebarNav`).
 */
export default async function AdminNewsApprovalPage() {
  const session = await getCmsPageSession();
  if (session.role !== "ADMIN_GLOBAL")
    return <AdminForbiddenPanel session={session} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
          Persetujuan Berita
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
          Antrean Berita yang diajukan sekretaris dari seluruh komisariat.
          Setujui untuk menerbitkan, atau tolak dengan catatan untuk pengaju.
        </p>
      </div>

      <NewsApprovalQueue />
    </div>
  );
}
