---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Model ancaman, batas kepercayaan, penanganan secret, sanitasi HTML, dan kontrol yang benar-benar ada
prasyarat: ../architecture/06-autentikasi-otorisasi.md
---

# 05 — Keamanan

Ringkasan kontrol yang **ada**, batasnya, dan yang **tidak** diklaim. Dokumen audit terukur ada di [`../optimization/audit-security-deployment.md`](../optimization/audit-security-deployment.md); halaman ini menjelaskan modelnya.

## Batas kepercayaan

```mermaid
flowchart LR
    u["Pengunjung / operator"] -->|"TLS berakhir di sini"| cf["Cloudflare edge"]
    cf -->|"tunnel token"| tun["cloudflared"]
    tun --> cad["caddy"]
    cad --> api["api"]
    cad --> web["web"]
    api --> db[("MySQL")]
    api --> st[("Penyimpanan lokal")]

    subgraph trusted["Zona tepercaya"]
        tun
        cad
        api
        web
        db
        st
    end
```

| Batas | Kepercayaan |
|---|---|
| Klien → Cloudflare | **Tidak dipercaya.** Semua input divalidasi |
| Cloudflare → origin | Dipercaya terbatas: `CF-Connecting-IP` dipakai untuk rate limit **hanya karena** API tidak dapat dijangkau selain lewat tunnel |
| web → api | Dipercaya (jaringan privat Docker). Web meneruskan cookie, tidak memutuskan sesi |
| api → db | Dipercaya |

Kepercayaan pada `CF-Connecting-IP` bergantung sepenuhnya pada satu fakta: **API tidak mempublikasikan port apa pun**. Fakta itu dijaga `scripts/deployment-config.test.mjs`. Bila suatu saat API diekspos langsung, header itu dapat dipalsukan dan rate limit menjadi tidak berguna.

## Kontrol yang ada

| Kontrol | Implementasi | Catatan |
|---|---|---|
| Sesi | Token acak 32 byte, disimpan sebagai `sha256` di DB, TTL 24 jam | Pencabutan seketika; bukan JWT |
| Cookie | `httpOnly`, `sameSite=lax`, `secure` di produksi, `path=/` | `path=/` wajib agar web dapat meneruskan cookie |
| Password | bcrypt; `passwordVersion` sebagai compare-and-set | Reset menaikkan versi, membatalkan kredensial lama |
| Otorisasi | Lima gerbang berlapis | Lihat [06 — Autentikasi](../architecture/06-autentikasi-otorisasi.md) |
| CSRF | `cmsSensitiveMutationGuard` pada prefix sensitif | **Daftar literal** — prefix lupa didaftarkan = tidak terlindungi |
| Rate limit | 10/15 menit login, 5/15 menit kontak | Kunci dari `CF-Connecting-IP` yang divalidasi |
| Header keamanan | `helmet`, `x-powered-by` dimatikan | — |
| Cache privat | `private, no-store` pada respons CMS dan auth | Juga dipasang pada respons error di prefix sensitif |
| Path traversal | `resolveWithin()` menolak path keluar root | Semua akses berkas wajib lewat sini |
| Unggahan | Magic bytes, bukan `Content-Type` klien; gambar di-reencode ke WebP | `Content-Type` pemanggil tidak pernah dipercaya |
| HTML kaya | `sanitize-html` dengan allowlist tag dan skema | Hanya tag presentasi dasar; tautan dipaksa `rel="noopener noreferrer"` |
| Kredensial | Payload terenkripsi, TTL, sekali tampil | Fail closed saat boot bila konfigurasi tidak sah |
| Error | Status ≥ 500 diganti pesan generik | Detail internal tidak bocor ke klien |
| Request ID | Selalu dibuat server | ID kiriman klien tidak pernah dipakai |

### Sanitasi HTML

Isi Berita dan jawaban FAQ menyimpan HTML tersanitasi. Allowlist-nya sempit dan disengaja:

- **Tag yang lolos:** `p`, `br`, `strong`, `b`, `em`, `i`, `u`, `s`, `ul`, `ol`, `li`, `h2`, `h3`, `blockquote`, `a`.
- **Atribut:** hanya `href` dan `rel` pada `a`.
- **Skema URL:** `http`, `https`, `mailto` saja.
- **`disallowedTagsMode: "discard"`** — tag di luar allowlist dibuang, bukan di-escape.

Teks lama berformat polos tetap didukung dan tampil apa adanya. Konten yang ditempel dari Word kehilangan gaya visual tetapi mempertahankan struktur dasar.

**Batasnya:** ini sanitizer untuk teks presentasi, bukan editor HTML. Jangan menambah tag tabel, iframe, atau atribut `style` tanpa memahami konsekuensinya.

### Kredensial operator

Akun operator dibuatkan, dan kredensialnya dikirim lewat tautan sekali pakai:

| Aspek | Nilai |
|---|---|
| Enkripsi | AES dengan kunci `CREDENTIAL_DELIVERY_KEY` (tepat 32 byte base64) |
| Versi kunci | `CREDENTIAL_DELIVERY_KEY_VERSION`, memungkinkan rotasi |
| Masa tautan | `CREDENTIAL_DELIVERY_TTL_SECONDS` (300–604800) |
| Jendela tampil | `CREDENTIAL_DISCLOSURE_TTL_SECONDS` (30–900) |
| Generasi | `passwordVersion` mengikat kredensial ke password saat ini |

Kunci **tidak boleh** diturunkan dari `ADMIN_PASSWORD`, `JWT_SECRET`, atau `SESSION_COOKIE_SECRET` — larangan ini tertulis di `.env.example` karena kunci turunan dapat dihitung ulang bila nilai sumbernya bocor.

Bila konfigurasi ini tidak sah di staging/produksi, API **gagal boot**. Itu disengaja: tanpa kunci yang sah, akun operator tidak boleh dibuat sama sekali.

## Batas model akun

Keputusan akun berbasis jabatan punya konsekuensi keamanan yang harus disebut terang-terangan:

- **Audit tidak dapat mengidentifikasi orang.** Semua anggota satu divisi memakai akun Sekretaris divisi yang sama. `AuditEvent` mencatat akun, bukan individu.
- **Kredensial dibagikan.** Satu akun per jabatan berarti password berpindah tangan saat pergantian pengurus.
- **Pencabutan bersifat menyeluruh.** Menonaktifkan akun memutus semua orang yang memakainya.

Ini bukan cacat yang dapat ditambal dengan log tambahan; ia konsekuensi struktural dari keputusan akun bersama, dan sudah tercatat di `CONTEXT.md` serta ADR terkait.

## Rotasi secret

| Secret | Dampak rotasi |
|---|---|
| `SESSION_COOKIE_SECRET` | Dicatat dan divalidasi; rotasi tidak memutus sesi aktif karena sesi tidak ditandatangani dengannya |
| `JWT_SECRET` | Dicatat dan divalidasi; **tidak dipakai** menandatangani apa pun |
| `CREDENTIAL_DELIVERY_KEY` | Naikkan `CREDENTIAL_DELIVERY_KEY_VERSION`. Pengiriman lama harus kedaluwarsa atau dicabut **sebelum** kunci lama dipensiunkan |
| `ADMIN_PASSWORD` | Hanya dipakai saat provisioning; login memakai hash di tabel `user` |

Sesi dicabut dengan menghapus atau menonaktifkan baris `CmsSession`, bukan dengan merotasi secret.

## Yang tidak diklaim

Agar tidak ada asumsi berlebih:

- **Tidak ada audit log untuk penolakan.** 403 tidak dicatat di mana pun. Tidak ada log akses sama sekali.
- **Tidak ada 2FA.** Satu faktor: password.
- **Tidak ada pembatasan IP per akun.** Rate limit berbasis IP, bukan akun.
- **Tidak ada enkripsi at-rest untuk database** yang dikonfigurasi repo ini. Bergantung pada penyedia host.
- **Tidak ada WAF khusus aplikasi.** Perlindungan edge adalah milik Cloudflare, di luar kendali repo.
- **Tidak ada pemindaian dependensi otomatis selain CI.** CI menjalankan `npm audit --audit-level=high` dan gagal bila ada temuan tingkat tinggi.

## Saat menangani insiden

1. **Jangan menghapus jejak.** `AuditEvent` dan `backups/` adalah satu-satunya bukti.
2. **Cabut sesi** dengan menonaktifkan `CmsSession` atau `CmsAccount` terdampak.
3. **Reset password** lewat alur kredensial, yang menaikkan `passwordVersion` — bukan dengan mengubah hash langsung.
4. **Periksa `AuditEvent`** untuk transisi yang tidak seharusnya terjadi, dengan filter pada `commissariatId`/`periodId`/`createdAt`.
5. **Bila data berubah,** bandingkan dengan backup terakhir. Drill pemulihan sudah membuktikan backup dapat dipakai — lihat [`02-backup-restore.md`](02-backup-restore.md).

Jangan memulai dari menghapus data yang mencurigakan: tanpa backup dan tanpa jejak audit, kejadiannya menjadi tidak dapat direkonstruksi.
