/**
 * Penyajian daftar Awardee untuk permukaan publik.
 *
 * Satu komponen dipakai bersama oleh halaman publik `/awardee` dan halaman
 * pratinjau admin, sehingga bentuk pratinjau tidak mungkin berbeda dari bentuk
 * publiknya. Komponen ini murni tampilan: tanpa pengambilan data, tanpa state,
 * dan tanpa toolbar filter — pemanggil yang menyediakan barisnya.
 *
 * Bentuk tabel mengikuti keputusan desain halaman publik: tiga kolom (Nama,
 * Komisariat, Program Studi), versi mobile runtuh menjadi daftar bertumpuk,
 * pita header biru, sudut atas 6px supaya menyatu dengan tepi kartu.
 */

export type AwardeeDirectoryRow = {
  id: string;
  name: string;
  commissariatName: string;
  studyProgram: string;
};

export function AwardeeDirectoryList({
  rows,
}: {
  rows: AwardeeDirectoryRow[];
}) {
  return (
    <>
      {/* Versi desktop: tiga kolom tanpa Divisi, lebar diratakan 40/32/28. */}
      <table className="hidden w-full border-collapse text-left md:table">
        <thead>
          <tr className="bg-genbi-blue">
            <th
              scope="col"
              className="w-[40%] px-5 py-3.5 text-xs font-bold uppercase tracking-widest text-white"
            >
              Nama
            </th>
            <th
              scope="col"
              className="w-[32%] px-5 py-3.5 text-xs font-bold uppercase tracking-widest text-white"
            >
              Komisariat
            </th>
            <th
              scope="col"
              className="w-[28%] px-5 py-3.5 text-xs font-bold uppercase tracking-widest text-white"
            >
              Program Studi
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-genbi-line/60">
          {rows.map((awardee) => (
            <tr
              key={awardee.id}
              className="transition-colors hover:bg-genbi-light/50"
            >
              <td className="px-5 py-3.5 text-sm font-semibold text-slate-900">
                {awardee.name}
              </td>
              <td className="px-5 py-3.5 text-sm text-slate-600">
                {awardee.commissariatName}
              </td>
              <td className="px-5 py-3.5 text-sm text-slate-600">
                {awardee.studyProgram}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Versi mobile: baris runtuh menjadi daftar bertumpuk. */}
      <ul className="divide-y divide-genbi-line/60 md:hidden">
        {rows.map((awardee) => (
          <li key={awardee.id} className="px-4 py-3.5">
            <p className="text-sm font-semibold text-slate-900">
              {awardee.name}
            </p>
            <p className="mt-1 text-sm text-slate-600">
              {awardee.commissariatName}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {awardee.studyProgram}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
