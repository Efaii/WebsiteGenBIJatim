import { ApiError } from '../lib/api-error';

/*
 * Domain murni untuk Koreksi Admin pada Periode TERTUTUP (T14 / issue #128).
 *
 * Berkas ini bebas I/O (tanpa Prisma/Express/fs) supaya keputusan yang paling
 * mahal akibatnya dapat diuji sebagai fungsi murni:
 *
 *  1. SIAPA yang boleh mengoreksi (hanya Admin Global) dan pada KEADAAN apa
 *     (Periode nyata yang sudah CLOSED, target yang SUDAH PERNAH terbit).
 *  2. Apakah baseline yang dibaca operator masih berlaku, sehingga dua tab
 *     atau dua Admin tidak saling menimpa tanpa terdeteksi.
 *  3. Bahwa alasan koreksi wajib, tidak kosong, dan tidak pernah membawa
 *     kredensial ke dalam audit.
 *  4. Bentuk RECORD koreksi yang dapat dibaca kembali dari `AuditEvent`, tanpa
 *     tabel baru: satu koreksi = beberapa peristiwa audit dengan
 *     `entity = 'ADMIN_CORRECTION'` dan `entityId` yang sama.
 *
 * BATAS YANG SENGAJA TIDAK DIMODELKAN DI SINI, karena ditegakkan struktur:
 *
 *  - "Tidak membuka kembali Periode": modul ini TIDAK PERNAH menulis kolom
 *    apa pun pada `Period`. Koreksi justru disyaratkan hanya untuk Periode yang
 *    sudah CLOSED, sehingga tidak ada jalur CLOSED -> OPEN.
 *  - "Tidak mengganti akun Admin dan tidak menambah hak tulis sekretaris":
 *    modul ini tidak menyentuh `CmsAccount`/`CmsAssignment` sama sekali.
 *  - "Tidak ada bulk/hidden edit": satu koreksi menamai tepat SATU target dan
 *    SATU baris penampung (usulan T07 atau revisi T12); tidak ada daftar id.
 */

/** Nama entitas audit untuk record koreksi (bukan entitas yang dikoreksi). */
export const ADMIN_CORRECTION_ENTITY = 'ADMIN_CORRECTION';

/** Satu-satunya peran yang boleh memulai/menyimpan/menerapkan koreksi. */
export const ADMIN_CORRECTION_AUTHORITY = 'ADMIN_GLOBAL' as const;

/**
 * Koreksi HANYA untuk Periode tertutup.
 *
 * Untuk Periode terbuka sudah ada jalur biasa (review persetujuan dan revisi
 * T12 sebagai pemiliknya), sehingga tidak ada dua jalur yang dapat saling
 * mendahului pada keadaan yang sama.
 */
export const ADMIN_CORRECTION_REQUIRED_LIFECYCLE = 'CLOSED' as const;

export const ADMIN_CORRECTION_KINDS = ['AWARDEE', 'PROGRAM'] as const;
export type AdminCorrectionKind = (typeof ADMIN_CORRECTION_KINDS)[number];

export const isAdminCorrectionKind = (value: unknown): value is AdminCorrectionKind =>
  typeof value === 'string' && (ADMIN_CORRECTION_KINDS as readonly string[]).includes(value);

/**
 * Entitas yang DIPERBAIKI — bukan baris penampungnya.
 *
 * Audit menyebut keduanya secara terpisah: `targetEntity`/`targetId` adalah
 * data historis yang dilihat publik, sedangkan `staged.proposalId` /
 * `staged.revisionId` adalah baris T07/T12 yang membawa usulan perbaikannya.
 */
export const CORRECTION_TARGET_ENTITY: Record<AdminCorrectionKind, string> = {
  AWARDEE: 'MEMBERSHIP',
  PROGRAM: 'PROGRAM',
};

/**
 * Koreksi tidak pernah menerbitkan record yang belum pernah terbit.
 *
 * Karena promosi T07 menulis `PUBLISHED` tanpa syarat, target yang belum
 * terbit akan "terbit karena dikoreksi" — persis yang dilarang tiket ini.
 * Karena itu target WAJIB sudah `PUBLISHED` sebelum koreksi dimulai; koreksi
 * adalah perbaikan atas sesuatu yang sudah tayang, bukan cara menerbitkan.
 */
export const CORRECTION_REQUIRED_PUBLICATION = 'PUBLISHED' as const;

export const ADMIN_CORRECTION_OUTCOMES = [
  'PREVIEW_READY',
  'SAVED',
  'APPLIED',
  'CANCELLED',
] as const;
export type AdminCorrectionOutcome = (typeof ADMIN_CORRECTION_OUTCOMES)[number];

export const ADMIN_CORRECTION_ACTIONS = {
  STARTED: 'ADMIN_CORRECTION_STARTED',
  SAVED: 'ADMIN_CORRECTION_SAVED',
  APPLIED: 'ADMIN_CORRECTION_APPLIED',
  CANCELLED: 'ADMIN_CORRECTION_CANCELLED',
} as const;
export type AdminCorrectionAction =
  (typeof ADMIN_CORRECTION_ACTIONS)[keyof typeof ADMIN_CORRECTION_ACTIONS];

const ACTION_VALUES: readonly string[] = Object.values(ADMIN_CORRECTION_ACTIONS);

export const isAdminCorrectionAction = (value: unknown): value is AdminCorrectionAction =>
  typeof value === 'string' && ACTION_VALUES.includes(value);

/**
 * Batas alasan koreksi.
 *
 * `MIN` bukan hiasan: alasan satu kata seperti "salah" tidak dapat dipakai
 * memeriksa keputusan setahun kemudian, dan itulah satu-satunya guna record ini.
 */
export const CORRECTION_REASON_MAX = 2000;
export const CORRECTION_REASON_MIN = 8;

/**
 * Batas teks ringkasan before/after yang ditulis ke `AuditEvent.metadata`.
 *
 * Audit membawa RINGKASAN, bukan salinan isi: teks penuh usulan tetap hidup di
 * baris T07/T12 dan dibaca endpoint pratinjau. Ini yang menjaga audit tetap
 * dapat diperiksa tanpa menjadi salinan kedua data (dan tanpa membengkakkan
 * tabel audit karena satu deskripsi panjang).
 */
export const CORRECTION_SUMMARY_TEXT_MAX = 600;

/** Jumlah peristiwa per koreksi yang masih dibaca saat merekonstruksi record. */
export const CORRECTION_EVENT_LIMIT = 50;

/* -------------------------------------------------------------------------- */
/* Alasan: wajib, tidak kosong, dan bebas kredensial                          */
/* -------------------------------------------------------------------------- */

/**
 * Pola yang TIDAK BOLEH muncul di alasan koreksi.
 *
 * Alasan ditulis operator dan ikut ke audit; operator yang buru-buru dapat
 * menempelkan kata sandi sementara ke dalamnya. Menolaknya di sini berarti
 * "audit tidak pernah memuat kredensial" ditegakkan sebagai aturan, bukan
 * diharapkan dari kedisiplinan penulis.
 */
const SECRET_SHAPES: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  {
    label: 'KREDENSIAL',
    pattern:
      /(password|passwd|pwd|kata\s*sandi|sandi|token|secret|otp|api[-_ ]?key|private[-_ ]?key|bearer|authorization)\s*[:=]\s*\S{4,}/i,
  },
  { label: 'JWT', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
  { label: 'HEX_PANJANG', pattern: /\b[0-9a-fA-F]{32,}\b/ },
  { label: 'BASE64_PANJANG', pattern: /\b[A-Za-z0-9+/]{40,}={0,2}\b/ },
  { label: 'NAMA_COOKIE_SESI', pattern: /\bgenbi_cms_session\b/ },
];

/**
 * Normalisasi + validasi alasan koreksi.
 *
 * Dipanggil pada SETIAP endpoint koreksi (start/save/commit/cancel). Karena
 * itu "ordinary API update tanpa koreksi beralasan" tidak dapat menjadi bypass:
 * tidak ada satu pun jalur koreksi yang menerima permintaan tanpa alasan sah,
 * dan jalur biasa (review/revisi) tidak pernah menerima Periode tertutup.
 */
export const normalizeCorrectionReason = (value: unknown): string => {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (!reason)
    throw new ApiError('VALIDATION_ERROR', 'Alasan koreksi wajib diisi.', 400, {
      reason: ['REQUIRED'],
    });
  if (reason.length < CORRECTION_REASON_MIN)
    throw new ApiError(
      'VALIDATION_ERROR',
      `Alasan koreksi terlalu pendek (minimal ${CORRECTION_REASON_MIN} karakter) agar dapat diperiksa kemudian.`,
      400,
      { reason: [`MIN_${CORRECTION_REASON_MIN}`] },
    );
  if (reason.length > CORRECTION_REASON_MAX)
    throw new ApiError(
      'VALIDATION_ERROR',
      `Alasan koreksi terlalu panjang (maksimal ${CORRECTION_REASON_MAX} karakter).`,
      400,
      { reason: [`MAX_${CORRECTION_REASON_MAX}`] },
    );

  const secret = SECRET_SHAPES.find((shape) => shape.pattern.test(reason));
  if (secret)
    throw new ApiError(
      'VALIDATION_ERROR',
      'Alasan koreksi tidak boleh memuat kredensial, token, atau kata sandi. Tulis alasan operasionalnya saja.',
      400,
      { reason: [secret.label] },
    );

  return reason;
};

/* -------------------------------------------------------------------------- */
/* Baseline: versi yang dibaca operator                                       */
/* -------------------------------------------------------------------------- */

/**
 * Token baseline Awardee: `Membership.contentVersion`.
 *
 * Kolom itu memang jam usang Awardee (keputusan T07) — `updatedAt` bergerak
 * setiap simpan draft dan akan menandai baseline sehat sebagai usang.
 */
export const awardeeCorrectionBaseline = (contentVersion: number): string =>
  `contentVersion:${contentVersion}`;

/**
 * Token baseline Program Kerja: `ProgramKerja.updatedAt`.
 *
 * T12 tidak memberi `contentVersion` pada program, dan `updatedAt` baris
 * program TIDAK bergerak selama koreksi: penyusunan usulan hanya menulis baris
 * revisi (dan berkas cakupan revisi), sedangkan promosi menulis baris program
 * tepat pada commit yang menjadikannya koreksi terakhir. Karena itu `updatedAt`
 * adalah penanda "tidak ada penulis lain pada baris terbit ini".
 */
export const programCorrectionBaseline = (updatedAt: Date | string): string =>
  `updatedAt:${new Date(updatedAt).toISOString()}`;

export const correctionBaselineMatches = (recorded: string, current: string): boolean =>
  typeof recorded === 'string' && recorded.length > 0 && recorded === current;

/* -------------------------------------------------------------------------- */
/* Keputusan: boleh tidaknya koreksi dimulai                                  */
/* -------------------------------------------------------------------------- */

export type AdminCorrectionRefusal = {
  ok: false;
  /** Kode HTTP kanonik: 400 bentuk, 403 wewenang, 404 non-disclosure, 409 keadaan. */
  status: 400 | 403 | 404 | 409;
  code: 'VALIDATION_ERROR' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT';
  message: string;
};

export type AdminCorrectionDecision = { ok: true } | AdminCorrectionRefusal;

export type AdminCorrectionStartGateInput = {
  actorRole: string;
  kind: AdminCorrectionKind;
  /** Periode yang dipilih operator, apa adanya dari database. */
  period: {
    id: string;
    commissariatId: string;
    lifecycleStatus: string;
  } | null;
  /** Komisariat yang disebut permintaan (divalidasi terhadap Periode). */
  requestedCommissariatId: string | null;
  /** Target yang dikoreksi, apa adanya dari database. */
  target: {
    id: string;
    commissariatId: string;
    periodId: string | null;
    publicationStatus: string;
    /** Token baseline yang berlaku SEKARANG. */
    currentBaselineVersion: string;
  } | null;
  /** Token baseline yang dibaca operator saat memuat formulir. */
  requestedBaselineVersion: string;
};

/**
 * Gerbang satu-satunya untuk MEMULAI koreksi.
 *
 * Urutan pemeriksaan disengaja: wewenang lebih dulu (peran salah tidak berhak
 * mengetahui keadaan data), lalu bentuk scope, lalu lifecycle, baru target dan
 * baseline. Setiap pesan menyebut langkah pemulihannya, dan tidak ada pesan
 * yang membocorkan keberadaan data di luar scope yang disebut.
 */
export const decideAdminCorrectionStart = (
  input: AdminCorrectionStartGateInput,
): AdminCorrectionDecision => {
  if (input.actorRole !== ADMIN_CORRECTION_AUTHORITY)
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message:
        'Hanya Admin Global yang dapat melakukan koreksi data historis pada periode tertutup.',
    };

  if (!input.period)
    return {
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
      message: 'Periode koreksi tidak ditemukan pada Komisariat yang disebut.',
    };

  if (
    input.requestedCommissariatId &&
    input.requestedCommissariatId !== input.period.commissariatId
  )
    return {
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
      message: 'Periode koreksi tidak ditemukan pada Komisariat yang disebut.',
    };

  if (input.period.lifecycleStatus !== ADMIN_CORRECTION_REQUIRED_LIFECYCLE)
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message:
        'Koreksi Admin hanya berlaku untuk Periode yang sudah ditutup. Periode ini masih terbuka: pakai alur review biasa (persetujuan atau revisi).',
    };

  if (!input.target)
    return {
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
      message: 'Data yang akan dikoreksi tidak ditemukan pada periode tertutup ini.',
    };

  /*
   * Scope target diperiksa terhadap PERIODE yang sudah diverifikasi, bukan
   * terhadap nilai dari klien: id target yang sah di Komisariat lain tidak
   * boleh menjadi jalan masuk, dan jawabannya tetap 404 supaya keberadaannya
   * tidak bocor.
   */
  if (
    input.target.commissariatId !== input.period.commissariatId ||
    input.target.periodId !== input.period.id
  )
    return {
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
      message: 'Data yang akan dikoreksi tidak ditemukan pada periode tertutup ini.',
    };

  if (input.target.publicationStatus !== CORRECTION_REQUIRED_PUBLICATION)
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message:
        'Koreksi hanya memperbaiki data yang sudah pernah terbit. Record ini belum pernah terbit, jadi koreksi tidak akan menerbitkannya diam-diam.',
    };

  if (!correctionBaselineMatches(input.requestedBaselineVersion, input.target.currentBaselineVersion))
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message:
        'Data ini sudah berubah sejak dimuat. Muat ulang data terbaru lalu ulangi koreksi; koreksi tidak menimpa perubahan yang lebih baru.',
    };

  return { ok: true };
};

export type AdminCorrectionMutation = 'save' | 'commit' | 'cancel';

/**
 * Gerbang untuk MENYIMPAN, MENERAPKAN, dan MEMBATALKAN koreksi.
 *
 * `APPLIED` bersifat final: tidak ada undo atas koreksi yang sudah diterapkan,
 * dan tidak ada cara memakai record lama untuk menulis ulang data historis.
 * Memperbaiki hasil koreksi berarti memulai koreksi BARU — sehingga jejaknya
 * tetap terbaca sebagai dua keputusan, bukan satu keputusan yang ditimpa.
 */
export const decideAdminCorrectionMutation = (input: {
  actorRole: string;
  outcome: AdminCorrectionOutcome;
  action: AdminCorrectionMutation;
}): AdminCorrectionDecision => {
  if (input.actorRole !== ADMIN_CORRECTION_AUTHORITY)
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message:
        'Hanya Admin Global yang dapat melakukan koreksi data historis pada periode tertutup.',
    };

  if (input.outcome === 'APPLIED')
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message:
        'Koreksi ini sudah diterapkan dan menjadi bagian histori. Untuk memperbaikinya lagi, mulai koreksi baru sehingga kedua keputusan tetap terbaca.',
    };

  if (input.outcome === 'CANCELLED' && input.action !== 'cancel')
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message: 'Koreksi ini sudah dibatalkan. Mulai koreksi baru bila masih diperlukan.',
    };

  return { ok: true };
};

/* -------------------------------------------------------------------------- */
/* Keselamatan metadata audit                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Kunci metadata yang TIDAK BOLEH pernah masuk ke audit.
 *
 * Daftar ini bukan formalitas: audit adalah tabel yang dibaca luas saat
 * investigasi, dan satu metadata yang membawa kunci storage dokumen privat
 * berarti dokumen privat itu berubah menjadi dapat ditemukan dari audit.
 * Karena itu kuncinya DITOLAK (fail closed) alih-alih dibersihkan diam-diam —
 * pembersihan diam-diam akan membuat audit tampak lengkap padahal tidak.
 */
const FORBIDDEN_METADATA_KEYS = [
  'password',
  'passwordhash',
  'temporarypassword',
  'passphrase',
  'token',
  'tokenhash',
  'accesstoken',
  'refreshtoken',
  'sessiontoken',
  'secret',
  'clientsecret',
  'apikey',
  'privatekey',
  'ciphertext',
  'encrypted',
  'encryptionkey',
  'credential',
  'credentials',
  'storagekey',
  'plaintext',
  'otp',
] as const;

export class CorrectionMetadataUnsafeError extends Error {
  constructor(public readonly path: string) {
    super(`Metadata audit koreksi memuat kunci terlarang: ${path}`);
    this.name = 'CorrectionMetadataUnsafeError';
  }
}

const isForbiddenMetadataKey = (key: string): boolean =>
  (FORBIDDEN_METADATA_KEYS as readonly string[]).includes(
    key.replace(/[^a-z0-9]/gi, '').toLowerCase(),
  );

/**
 * Pastikan metadata audit tidak memuat kredensial maupun kunci storage privat.
 *
 * Dipanggil SEBELUM setiap penulisan `AuditEvent` koreksi, sehingga larangan
 * "audit tanpa password/token/penyajian dokumen privat" ditegakkan sebagai
 * pemeriksaan yang gagal keras, bukan sebagai harapan pada penulis metadata.
 */
export const assertCorrectionMetadataSafe = (
  value: unknown,
  path = 'metadata',
  depth = 0,
): void => {
  if (depth > 8) throw new CorrectionMetadataUnsafeError(`${path} (terlalu dalam)`);
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertCorrectionMetadataSafe(item, `${path}[${index}]`, depth + 1));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (isForbiddenMetadataKey(key))
      throw new CorrectionMetadataUnsafeError(`${path}.${key}`);
    assertCorrectionMetadataSafe(nested, `${path}.${key}`, depth + 1);
  }
};

/* -------------------------------------------------------------------------- */
/* Bentuk record yang dibaca kembali dari AuditEvent                          */
/* -------------------------------------------------------------------------- */

export type CorrectionDiffRow = {
  field: string;
  label: string;
  before: string;
  after: string;
  changed: boolean;
};

export type AdminCorrectionEventRow = {
  id: string;
  action: string;
  entityId: string | null;
  cmsAccountId: string;
  commissariatId?: string | null;
  periodId?: string | null;
  divisionId?: string | null;
  oldStatus?: string | null;
  newStatus?: string | null;
  createdAt: Date | string;
  metadata?: unknown;
};

export type AdminCorrectionEventSummary = {
  action: AdminCorrectionAction;
  at: string;
  actorAccountId: string;
};

export type AdminCorrectionRecord = {
  correctionId: string;
  kind: AdminCorrectionKind;
  outcome: AdminCorrectionOutcome;
  reason: string;
  accountId: string;
  accountName: string | null;
  authority: typeof ADMIN_CORRECTION_AUTHORITY;
  scope: {
    commissariatId: string | null;
    commissariatName: string | null;
    periodId: string | null;
    periodLabel: string | null;
    lifecycleStatus: string | null;
    divisionId: string | null;
  };
  target: {
    entity: string;
    id: string;
    label: string;
  };
  baselineVersion: string;
  staged: {
    /** Baris usulan T07; `null` untuk koreksi Program. */
    proposalId: string | null;
    /** Baris revisi T12; `null` untuk koreksi Awardee. */
    revisionId: string | null;
    editVersion: number | null;
    stagedVersion: string;
    publicationStatus: string | null;
  };
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  diff: CorrectionDiffRow[];
  applied: Record<string, unknown> | null;
  startedAt: string;
  updatedAt: string;
  appliedAt: string | null;
  cancelledAt: string | null;
  events: AdminCorrectionEventSummary[];
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const asString = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;

const asStringOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

const asNumberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const asIso = (value: unknown): string | null => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.length > 0) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }
  return null;
};

const asDiffRows = (value: unknown): CorrectionDiffRow[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const row = asRecord(item);
      const field = asString(row.field);
      if (!field) return null;
      return {
        field,
        label: asString(row.label, field),
        before: asString(row.before, '-'),
        after: asString(row.after, '-'),
        changed: row.changed === true,
      } satisfies CorrectionDiffRow;
    })
    .filter((row): row is CorrectionDiffRow => row !== null);
};

const eventTime = (row: AdminCorrectionEventRow): number => {
  const parsed = new Date(row.createdAt);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
};

/**
 * Rekonstruksi record koreksi dari peristiwa audit.
 *
 * Peristiwa `STARTED` adalah sumber kebenaran bentuknya; peristiwa berikutnya
 * hanya boleh MENAMBAH hasil. Record tanpa `STARTED` (mis. jendela query yang
 * terpotong) dilewati, bukan ditebak: record yang tidak utuh lebih berbahaya
 * daripada record yang tidak ditampilkan.
 */
export const reduceAdminCorrectionEvents = (
  rows: readonly AdminCorrectionEventRow[],
): AdminCorrectionRecord[] => {
  const grouped = new Map<string, AdminCorrectionEventRow[]>();
  for (const row of rows) {
    if (!row.entityId || !isAdminCorrectionAction(row.action)) continue;
    const bucket = grouped.get(row.entityId);
    if (bucket) bucket.push(row);
    else grouped.set(row.entityId, [row]);
  }

  const records: AdminCorrectionRecord[] = [];
  for (const [correctionId, bucket] of grouped) {
    const ordered = [...bucket]
      .sort((left, right) => eventTime(left) - eventTime(right) || left.id.localeCompare(right.id))
      .slice(-CORRECTION_EVENT_LIMIT);

    const started = ordered.find((row) => row.action === ADMIN_CORRECTION_ACTIONS.STARTED);
    if (!started) continue;

    const startMeta = asRecord(started.metadata);
    const kind = isAdminCorrectionKind(startMeta.kind) ? startMeta.kind : null;
    if (!kind) continue;

    const startScope = asRecord(startMeta.scope);
    const startTarget = asRecord(startMeta.target);
    const startStaged = asRecord(startMeta.staged);

    const record: AdminCorrectionRecord = {
      correctionId,
      kind,
      outcome: 'PREVIEW_READY',
      reason: asString(startMeta.reason),
      accountId: started.cmsAccountId,
      accountName: asStringOrNull(startMeta.accountName),
      authority: ADMIN_CORRECTION_AUTHORITY,
      scope: {
        commissariatId: asStringOrNull(started.commissariatId) ?? asStringOrNull(startScope.commissariatId),
        commissariatName: asStringOrNull(startScope.commissariatName),
        periodId: asStringOrNull(started.periodId) ?? asStringOrNull(startScope.periodId),
        periodLabel: asStringOrNull(startScope.periodLabel),
        lifecycleStatus: asStringOrNull(startScope.lifecycleStatus),
        divisionId: asStringOrNull(started.divisionId),
      },
      target: {
        entity: asString(startTarget.entity, CORRECTION_TARGET_ENTITY[kind]),
        id: asString(startTarget.id),
        label: asString(startTarget.label),
      },
      baselineVersion: asString(startMeta.baselineVersion),
      staged: {
        proposalId: asStringOrNull(startStaged.proposalId),
        revisionId: asStringOrNull(startStaged.revisionId),
        editVersion: asNumberOrNull(startStaged.editVersion),
        stagedVersion: asString(startStaged.stagedVersion),
        publicationStatus: asStringOrNull(startStaged.publicationStatus),
      },
      before: asRecord(startMeta.before),
      after: asRecord(startMeta.after),
      diff: asDiffRows(startMeta.diff),
      applied: null,
      startedAt: asIso(started.createdAt) ?? '',
      updatedAt: asIso(started.createdAt) ?? '',
      appliedAt: null,
      cancelledAt: null,
      events: ordered.map((row) => ({
        action: row.action as AdminCorrectionAction,
        at: asIso(row.createdAt) ?? '',
        actorAccountId: row.cmsAccountId,
      })),
    };

    for (const row of ordered) {
      const meta = asRecord(row.metadata);
      if (row.action === ADMIN_CORRECTION_ACTIONS.STARTED) continue;

      record.updatedAt = asIso(row.createdAt) ?? record.updatedAt;

      if (row.action === ADMIN_CORRECTION_ACTIONS.SAVED) {
        /*
         * `SAVED` berarti perubahan sudah TERSUSUN pada baris penampung
         * (usulan T07 / revisi T12) tetapi BELUM diterapkan ke data terbit.
         * Keadaan ini dibedakan dari `PREVIEW_READY` supaya commit dapat
         * menuntut "sudah ada yang disimpan" alih-alih menerapkan koreksi
         * kosong, dan supaya layar dapat mengatakan apa adanya.
         */
        record.outcome = 'SAVED';
        if (meta.after !== undefined) record.after = asRecord(meta.after);
        if (meta.before !== undefined) record.before = asRecord(meta.before);
        const diff = asDiffRows(meta.diff);
        if (diff.length > 0) record.diff = diff;
        const staged = asRecord(meta.staged);
        record.staged = {
          proposalId: asStringOrNull(staged.proposalId) ?? record.staged.proposalId,
          revisionId: asStringOrNull(staged.revisionId) ?? record.staged.revisionId,
          editVersion: asNumberOrNull(staged.editVersion) ?? record.staged.editVersion,
          stagedVersion: asString(staged.stagedVersion, record.staged.stagedVersion),
          publicationStatus:
            asStringOrNull(staged.publicationStatus) ?? record.staged.publicationStatus,
        };
        continue;
      }

      if (row.action === ADMIN_CORRECTION_ACTIONS.APPLIED) {
        record.outcome = 'APPLIED';
        record.appliedAt = asIso(row.createdAt);
        record.applied = asRecord(meta.applied);
        if (meta.after !== undefined) record.after = asRecord(meta.after);
        const diff = asDiffRows(meta.diff);
        if (diff.length > 0) record.diff = diff;
        continue;
      }

      if (row.action === ADMIN_CORRECTION_ACTIONS.CANCELLED) {
        record.outcome = 'CANCELLED';
        record.cancelledAt = asIso(row.createdAt);
      }
    }

    records.push(record);
  }

  return records.sort(
    (left, right) =>
      new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime() ||
      left.correctionId.localeCompare(right.correctionId),
  );
};

export const findAdminCorrectionRecord = (
  rows: readonly AdminCorrectionEventRow[],
  correctionId: string,
): AdminCorrectionRecord | null =>
  reduceAdminCorrectionEvents(rows).find((record) => record.correctionId === correctionId) ?? null;

/* -------------------------------------------------------------------------- */
/* Ringkasan before/after untuk metadata audit                                */
/* -------------------------------------------------------------------------- */

/**
 * Potong teks ringkasan.
 *
 * Audit membawa RINGKASAN; potongan yang ditandai lebih jujur daripada teks
 * yang tampak lengkap padahal dipotong diam-diam.
 */
export const summarizeCorrectionText = (
  value: unknown,
  max = CORRECTION_SUMMARY_TEXT_MAX,
): string => {
  if (value === null || value === undefined) return '';
  const text =
    typeof value === 'string'
      ? value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
      : Array.isArray(value)
        ? value
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter(Boolean)
            .join(' | ')
        : String(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

/** Ringkasan generik satu himpunan field untuk `before`/`after`. */
export const summarizeCorrectionFields = (
  fields: Record<string, unknown>,
): Record<string, unknown> => {
  const summary: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    summary[key] =
      value === null || typeof value === 'number' || typeof value === 'boolean'
        ? value
        : summarizeCorrectionText(value);
  }
  return summary;
};

/** Baris diff yang hanya memuat perubahan, untuk konfirmasi dan audit. */
export const changedCorrectionRows = (rows: readonly CorrectionDiffRow[]): CorrectionDiffRow[] =>
  rows.filter((row) => row.changed);

/**
 * Field yang RINGKASANNYA BOLEH masuk audit.
 *
 * `gallery`/`cover` berisi path berkas, dan `artifact.*` berisi nama dokumen
 * privat. Keduanya berguna di layar (endpoint pratinjau memang menyajikannya
 * lengkap untuk sesi admin), tetapi audit cukup mencatat JUMLAHNYA — sejalan
 * dengan keputusan T11/T12 bahwa audit tidak menjadi salinan kedua data dan
 * tidak pernah menyajikan dokumen privat. Karena itu barisnya dibuang dari
 * diff audit dan digantikan hitungan.
 */
const AUDIT_EXCLUDED_DIFF_FIELDS = new Set(['gallery', 'cover']);

export const correctionAuditDiff = (
  rows: readonly CorrectionDiffRow[],
): CorrectionDiffRow[] =>
  rows.filter(
    (row) => !AUDIT_EXCLUDED_DIFF_FIELDS.has(row.field) && !row.field.startsWith('artifact.'),
  );

/**
 * Ringkasan satu kalimat untuk konfirmasi dan daftar histori.
 *
 * Sengaja tidak pernah memuat isi field: kalimat ini muncul di tempat yang
 * dibaca sekilas, dan justru perubahan yang perlu dibaca di tabel before/after.
 */
export const correctionDiffSummary = (rows: readonly CorrectionDiffRow[]): string => {
  const changed = changedCorrectionRows(rows);
  if (changed.length === 0)
    return 'Tidak ada perbedaan dengan versi terbit: koreksi ini tidak mengubah apa pun.';
  return `${changed.length} dari ${rows.length} bagian berubah: ${changed
    .map((row) => row.label)
    .join(', ')}.`;
};

/* -------------------------------------------------------------------------- */
/* Ringkasan perubahan non-teks (galeri & dokumen) untuk audit                */
/* -------------------------------------------------------------------------- */

/**
 * Hitungan ringkas galeri/dokumen: bentuk audit yang tidak membawa nama berkas.
 *
 * Dipakai bersama oleh layar dan audit, sehingga angka yang dibaca Admin di
 * konfirmasi sama dengan angka yang tercatat — tanpa satu pun path atau nama
 * dokumen privat masuk ke tabel audit.
 */
export type CorrectionMediaSummary = {
  galleryBefore: number;
  galleryAfter: number;
  coverBefore: boolean;
  coverAfter: boolean;
  artifactsBefore: number;
  artifactsAfter: number;
};

export const correctionMediaSummary = (input: {
  galleryBefore: readonly unknown[];
  galleryAfter: readonly unknown[];
  coverBefore: string | null;
  coverAfter: string | null;
  artifactsBefore: Readonly<Record<string, unknown>>;
  artifactsAfter: Readonly<Record<string, unknown>>;
}): CorrectionMediaSummary => ({
  galleryBefore: input.galleryBefore.length,
  galleryAfter: input.galleryAfter.length,
  coverBefore: input.coverBefore !== null,
  coverAfter: input.coverAfter !== null,
  artifactsBefore: Object.keys(input.artifactsBefore).length,
  artifactsAfter: Object.keys(input.artifactsAfter).length,
});

/** Ringkasan hitungan sebagai baris perbandingan yang dapat dibaca operator. */
export const correctionMediaDiffRows = (
  summary: CorrectionMediaSummary,
): CorrectionDiffRow[] => {
  const number = (value: number) => String(value);
  const flag = (value: boolean) => (value ? 'Ada' : 'Tidak ada');
  return [
    {
      field: 'media.gallery',
      label: 'Jumlah gambar galeri',
      before: number(summary.galleryBefore),
      after: number(summary.galleryAfter),
      changed: summary.galleryBefore !== summary.galleryAfter,
    },
    {
      field: 'media.cover',
      label: 'Cover ditentukan',
      before: flag(summary.coverBefore),
      after: flag(summary.coverAfter),
      changed: summary.coverBefore !== summary.coverAfter,
    },
    {
      field: 'media.artifacts',
      label: 'Jumlah dokumen berlaku',
      before: number(summary.artifactsBefore),
      after: number(summary.artifactsAfter),
      changed: summary.artifactsBefore !== summary.artifactsAfter,
    },
  ];
};
