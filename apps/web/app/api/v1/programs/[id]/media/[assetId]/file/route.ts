import { cookies } from "next/headers";
import { API_URL } from "@/lib/api";

/*
 * Proksi SAME-ORIGIN untuk berkas galeri Program Kerja (T04 / #134).
 *
 * MASALAH YANG DIPERBAIKI (D18). `stagedProgramMediaUrl` mengembalikan path
 * root-relative `/api/v1/programs/.../file`. Path itu benar di origin API, tetapi
 * panel admin dirender di origin WEB, dan Next tidak melayani `/api/v1/*`.
 * Akibatnya thumbnail berkas yang masih ditahan menghasilkan 404 di peramban
 * operator walaupun API-nya sendiri sehat.
 *
 * INVARIAN YANG DIPEGANG: setiap URL aset yang dirender permukaan admin harus
 * resolve pada origin permukaan itu. Karena itu bentuk URL dipertahankan apa
 * adanya dan yang ditambahkan adalah rute di origin web yang meneruskannya ke
 * API dengan cookie sesi CMS.
 *
 * KENAPA BUKAN URL MENTAH KE API. Cookie sesi bersifat httpOnly dan —meski
 * domain cookie tidak memandang port— memuatnya langsung di `src` akan membuat
 * permintaan aset bergantung pada origin API, CORS, dan `crossorigin`; selain
 * itu permukaan admin harus tetap dapat memuat aset tanpa membocorkan kredensial
 * ke origin lain. Jalur same-origin ini membawa sesi apa adanya.
 *
 * KEAMANAN. Proksi TIDAK memutuskan otorisasi sendiri: ia hanya meneruskan
 * `genbi_cms_session` ke endpoint privat yang sudah menegakkan sesi, kepemilikan
 * program, dan cakupan Periode. Status 401/403/404 diteruskan apa adanya,
 * sehingga pengguna tanpa hak tetap tidak dapat membaca berkas privat.
 *
 * Modul ini hanya menerima bentuk path yang dikenal (dua segmen id yang aman),
 * jadi ia tidak dapat dipakai sebagai proksi terbuka.
 */

const COOKIE_NAME = "genbi_cms_session";

/** Bentuk segmen id yang sah; id asing tidak pernah diteruskan ke API. */
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; assetId: string }> },
) {
  const params = await context.params;
  if (!SAFE_SEGMENT.test(params.id) || !SAFE_SEGMENT.test(params.assetId))
    return new Response("Not found", { status: 404 });

  const token = (await cookies()).get(COOKIE_NAME)?.value;
  if (!token) return new Response("Unauthenticated", { status: 401 });

  let upstream: Response;
  try {
    upstream = await fetch(
      `${API_URL}/v1/programs/${params.id}/media/${params.assetId}/file`,
      {
        headers: { cookie: `${COOKIE_NAME}=${token}` },
        cache: "no-store",
        redirect: "manual",
      },
    );
  } catch {
    return new Response("Bad gateway", { status: 502 });
  }

  /*
   * Isi dan tipe diteruskan apa adanya. `private, no-store` dipertahankan supaya
   * berkas privat tidak masuk cache bersama, sama seperti jalur API-nya.
   */
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") ?? "application/octet-stream",
      "cache-control": "private, no-store",
    },
  });
}
