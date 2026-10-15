import { computeActiveScopeKey } from './account-scope';

/*
 * Kebijakan permintaan RESET kredensial (T06 / issue #120) — murni: tanpa
 * Prisma, tanpa kripto, tanpa I/O.
 *
 * Alur yang dijaga modul ini: Sekretaris umum kehilangan kredensial salah satu
 * akun Sekretaris divisi pada Komisariat–Periode PENUGASANNYA, lalu meminta
 * reset untuk akun ITU. Admin Global menyetujui; password baru menggantikan yang
 * lama. Permintaan reset TIDAK PERNAH membuat akun kedua, tidak pernah mengubah
 * username, peran, atau scope, dan tidak pernah menunjuk akun di luar
 * Komisariat–Periode pengaju.
 *
 * Modul ini sengaja tidak menggandakan:
 *  - state machine pengajuan (`domain/account-request.ts`, T05): kind, status,
 *    kunci penengah balapan, dan keputusan review memakai fungsi yang sama;
 *  - siklus hidup penampilan sekali-tampil (`domain/credential-delivery.ts`, T04);
 *  - apa pun yang menyentuh database.
 *
 * Bedanya dengan T05 hanya DUA, dan keduanya dinyatakan di sini:
 *  1. cakupan target lebih sempit — akun yang SUDAH ada, bukan Divisi kosong;
 *  2. aturan periode berbeda — lihat `decideResetApprovalPeriod`.
 */

/* --------------------------- kunci penengah balapan ------------------------ */

/**
 * Kunci "satu permintaan reset menunggu per akun target".
 *
 * Berbeda dari kunci T05 (`AR:NEW_ACCOUNT:…` per Divisi) dan dari
 * `activeScopeKey` T04 (satu AKUN per scope): di sini yang dijaga adalah satu
 * PERMINTAAN per AKUN. Karena itu `targetAccountId` ikut masuk kunci — bila
 * hanya scope yang dipakai, dua akun berbeda pada scope yang sama (mis. setelah
 * akun lama dinonaktifkan dan akun pengganti dibuat) akan saling memblokir.
 *
 * Panjang maksimum: `targetAccountId` adalah UUID (36) + UUID Komisariat dan
 * Periode serta prefiks, jauh di bawah `varchar(191)` kolomnya.
 */
export const computeActiveResetRequestKey = (input: {
  commissariatId: string;
  periodId: string;
  targetAccountId: string;
}): string => ['ARR', input.commissariatId, input.periodId, input.targetAccountId].join(':');

/** Bentuk nilai kolom `requestedRole` untuk kind reset (tidak pernah berubah). */
export const RESET_REQUESTED_ROLE = 'SEKRETARIS_DIVISI';

/**
 * Peran yang TIDAK PERNAH boleh menjadi target reset lewat jalur pengajuan.
 * Admin Global direset hanya lewat administrasi akun langsung (T04), dan akun
 * pengaju sendiri tidak boleh menjadi target (self-reset).
 */
export const RESET_FORBIDDEN_TARGET_ROLES = ['ADMIN_GLOBAL'] as const;

/* ------------------------------ validasi target --------------------------- */

export type ResetTargetProblem =
  | 'REQUESTER_ROLE'
  | 'TARGET_ACCOUNT_REQUIRED'
  | 'NO_ACTIVE_ASSIGNMENT'
  | 'TARGET_OUTSIDE_ASSIGNMENT_SCOPE'
  | 'TARGET_ROLE_NOT_RESETTABLE'
  | 'SELF_RESET_NOT_ALLOWED'
  | 'OPERATION_KEY_REQUIRED';

export const RESET_TARGET_MESSAGES: Record<ResetTargetProblem, string> = {
  REQUESTER_ROLE:
    'Hanya Sekretaris umum yang dapat meminta reset kredensial akun Divisi. Peran lain memakai jalur administrasi akun masing-masing.',
  TARGET_ACCOUNT_REQUIRED:
    'Pilih satu akun Sekretaris divisi yang kredensialnya hilang. Permintaan reset tidak boleh dibuat tanpa akun target.',
  NO_ACTIVE_ASSIGNMENT:
    'Akun ini tidak punya penugasan Komisariat–Periode aktif, sehingga tidak dapat dicocokkan dengan scope penugasan Anda.',
  TARGET_OUTSIDE_ASSIGNMENT_SCOPE:
    'Akun target berada di luar Komisariat–Periode penugasan akun ini. Reset hanya dapat diminta untuk akun Divisi pada penugasan yang sedang aktif.',
  TARGET_ROLE_NOT_RESETTABLE:
    'Peran akun target tidak dapat direset lewat jalur ini. Reset akun Admin Global adalah tindakan administrasi akun langsung.',
  SELF_RESET_NOT_ALLOWED:
    'Permintaan reset tidak boleh menunjuk akun pengaju sendiri; gunakan penggantian password mandiri.',
  OPERATION_KEY_REQUIRED:
    'Kunci operasi wajib dikirim agar percobaan ulang tidak membuat permintaan reset kedua.',
};

/** Fakta yang dibaca server; `requested` dari client hanya divalidasi. */
export type ResetTargetFacts = {
  requesterRole: string;
  requesterAccountId: string;
  /** Penugasan aktif pengaju; `null` bila tidak ada. */
  assignment: { commissariatId: string; periodId: string; divisionId: string | null } | null;
  /**
   * Akun target yang benar-benar ada beserta penugasan aktifnya. `null` berarti
   * id yang disebut client tidak menunjuk akun mana pun; scope target SELALU
   * berasal dari database, tidak pernah dari body permintaan. Akun dengan lebih
   * dari satu penugasan aktif (invariant yang seharusnya tidak terjadi) ditolak
   * sebagai `AMBIGUOUS_TARGET_ASSIGNMENT` alih-alih dipilihkan salah satu.
   */
  target: {
    id: string;
    role: string;
    status: string;
    assignments: Array<{
      commissariatId: string;
      periodId: string;
      divisionId: string | null;
    }>;
  } | null;
  /** Scope yang dikirim client; nilai menyimpang DITOLAK, bukan diabaikan. */
  requested: { commissariatId?: string | null; periodId?: string | null; divisionId?: string | null };
  operationKey: string;
};

export type ResetTargetScope = {
  commissariatId: string;
  periodId: string;
  divisionId: string | null;
};

/**
 * Validasi target reset secara murni.
 *
 * Urutan pemeriksaan sengaja: peran pengaju, keberadaan akun target, scope
 * penugasan pengaju, kecocokan scope target, peran target, lalu self-reset.
 * Scope SELALU diturunkan dari penugasan pengaju — field scope dari client
 * hanya dapat MENOLAK permintaan, tidak pernah memperluasnya.
 */
export const inspectResetTarget = (
  facts: ResetTargetFacts,
):
  | { problem: ResetTargetProblem }
  | { problem: null; scope: ResetTargetScope; targetAccountId: string } => {
  if (facts.requesterRole !== 'SEKRETARIS_UMUM') return { problem: 'REQUESTER_ROLE' };
  if (!facts.target) return { problem: 'TARGET_ACCOUNT_REQUIRED' };

  const assignment = facts.assignment;
  if (!assignment?.commissariatId || !assignment.periodId)
    return { problem: 'NO_ACTIVE_ASSIGNMENT' };

  const requestedCommissariat = (facts.requested.commissariatId ?? '').trim();
  const requestedPeriod = (facts.requested.periodId ?? '').trim();
  if (
    (requestedCommissariat && requestedCommissariat !== assignment.commissariatId) ||
    (requestedPeriod && requestedPeriod !== assignment.periodId)
  )
    return { problem: 'TARGET_OUTSIDE_ASSIGNMENT_SCOPE' };

  const targetAssignment = facts.target.assignments[0];
  if (!targetAssignment) return { problem: 'NO_ACTIVE_ASSIGNMENT' };
  if (facts.target.assignments.length > 1) return { problem: 'TARGET_OUTSIDE_ASSIGNMENT_SCOPE' };
  if (!targetAssignment.commissariatId || !targetAssignment.periodId)
    return { problem: 'NO_ACTIVE_ASSIGNMENT' };

  /*
   * Komisariat DAN Periode akun target harus sama dengan penugasan pengaju.
   * Inilah batas yang membuat "reset akun Komisariat/Periode lain" mustahil:
   * scope tidak pernah diambil dari client, hanya dari penugasan pengaju dan
   * penugasan akun target yang dibaca server.
   *
   * Divisi akun target tidak dibandingkan dengan Divisi PENGAJU: Sekretaris umum
   * memang tidak berdivisi (`divisionId: null`) sedangkan akun target selalu
   * berdivisi — membandingkannya akan menolak setiap permintaan yang sah. Yang
   * dijaga adalah bahwa target berdivisi DI DALAM Komisariat–Periode pengaju
   * (diverifikasi di database saat pembacaan fakta). Bila kelak ada peran
   * pengaju yang berdivisi, kecocokan divisi ikut dituntut.
   */
  if (
    targetAssignment.commissariatId !== assignment.commissariatId ||
    targetAssignment.periodId !== assignment.periodId
  )
    return { problem: 'TARGET_OUTSIDE_ASSIGNMENT_SCOPE' };

  const targetDivisionId = targetAssignment.divisionId ?? null;
  const requesterDivisionId = assignment.divisionId ?? null;
  if (requesterDivisionId && targetDivisionId !== requesterDivisionId)
    return { problem: 'TARGET_OUTSIDE_ASSIGNMENT_SCOPE' };

  if ((RESET_FORBIDDEN_TARGET_ROLES as readonly string[]).includes(facts.target.role))
    return { problem: 'TARGET_ROLE_NOT_RESETTABLE' };

  if (facts.target.id === facts.requesterAccountId) return { problem: 'SELF_RESET_NOT_ALLOWED' };

  const requestedDivision = (facts.requested.divisionId ?? '').trim();
  if (requestedDivision && requestedDivision !== (targetDivisionId ?? ''))
    return { problem: 'TARGET_OUTSIDE_ASSIGNMENT_SCOPE' };

  if (!facts.operationKey.trim() || facts.operationKey.length > 200)
    return { problem: 'OPERATION_KEY_REQUIRED' };

  return {
    problem: null,
    scope: {
      commissariatId: assignment.commissariatId,
      periodId: assignment.periodId,
      divisionId: targetDivisionId,
    },
    targetAccountId: facts.target.id,
  };
};

/** Kunci scope operasional akun target; dipakai untuk pesan dan pengujian. */
export const targetScopeKey = (input: {
  role: string;
  commissariatId: string;
  periodId: string;
  divisionId: string | null;
}): string | null =>
  computeActiveScopeKey(input.role, {
    commissariatId: input.commissariatId,
    periodId: input.periodId,
    divisionId: input.divisionId,
  });

/* -------------------------------- keputusan -------------------------------- */

export const RESET_DECISION = {
  approve: 'APPROVE',
  reject: 'REJECT',
} as const;
export type ResetDecisionValue = (typeof RESET_DECISION)[keyof typeof RESET_DECISION];

export type ResetReviewProblem =
  | 'ALREADY_DECIDED'
  | 'REASON_REQUIRED'
  | 'TARGET_ACCOUNT_MISSING'
  | 'TARGET_ROLE_NOT_RESETTABLE'
  | 'TARGET_OUTSIDE_SCOPE_CHANGED'
  | 'TARGET_DISABLED'
  | 'REQUESTER_INVALID'
  | 'PERIOD_CLOSED_RESET';

export const RESET_REVIEW_MESSAGES: Record<ResetReviewProblem, string> = {
  ALREADY_DECIDED:
    'Permintaan reset ini sudah diputuskan. Keputusan lama tidak diubah; Sekretaris umum mengajukan permintaan baru yang eksplisit bila perlu.',
  REASON_REQUIRED: 'Alasan penolakan wajib diisi (maksimal 2000 karakter).',
  TARGET_ACCOUNT_MISSING:
    'Akun target permintaan reset ini tidak ditemukan lagi, sehingga tidak ada yang dapat direset.',
  TARGET_ROLE_NOT_RESETTABLE:
    'Akun target sekarang berperan Admin Global, dan peran itu tidak dapat direset lewat permintaan reset akun Divisi. Gunakan administrasi akun langsung.',
  TARGET_OUTSIDE_SCOPE_CHANGED:
    'Penugasan akun target sudah berubah dan tidak lagi berada pada Komisariat–Periode pengaju. Reset tidak dijalankan berdasarkan data lama.',
  TARGET_DISABLED:
    'Akun target sedang nonaktif. Reset TIDAK mengaktifkan akun kembali; aktifkan akun lebih dulu lewat administrasi akun, lalu mintakan reset baru.',
  REQUESTER_INVALID:
    'Akun pengaju tidak lagi aktif, sehingga kredensial hasil reset tidak dapat diserahkan kepadanya. Permintaan tidak disetujui berdasarkan data lama.',
  PERIOD_CLOSED_RESET:
    'Periode akun target sudah ditutup, sehingga persetujuan reset yang menerbitkan kredensial baru tidak dijalankan. Batalikan permintaan ini lewat inventaris penutupan Periode dengan alasan, atau mintakan reset pada periode yang terbuka.',
};

/**
 * Fakta yang dibaca ULANG di dalam transaksi keputusan. Tidak ada field
 * kredensial di sini: fakta delivery bukan bagian dari keputusan pengajuan
 * (aturan yang sama dengan T05).
 */
export type ResetReviewFacts = {
  decision: ResetDecisionValue;
  status: string;
  /** Akun target masih ada. */
  targetAccountExists: boolean;
  /** Akun target masih memegang penugasan pada scope permintaan. */
  targetAssignmentMatches: boolean;
  /** Akun target masih ACTIVE (reset tidak pernah mengaktifkan akun). */
  targetAccountActive: boolean;
  /** Akun target bukan ADMIN_GLOBAL (eskalasi peran). */
  targetRoleResettable: boolean;
  /** Akun pengaju masih ACTIVE; kredensial harus dapat diserahkan kepadanya. */
  requesterAccountActive: boolean;
  /** Pengaju masih memegang penugasan pada scope permintaan. */
  requesterAssignmentMatches: boolean;
  /** Status periode scope permintaan. */
  periodLifecycleStatus: 'OPEN' | 'CLOSED';
  reason: string;
};

export type ResetReviewDecision =
  | { kind: 'proceed' }
  | { kind: 'replay' }
  | { kind: 'deny'; problem: ResetReviewProblem; status: number; message: string };

const deny = (problem: ResetReviewProblem, status: number): ResetReviewDecision => ({
  kind: 'deny',
  problem,
  status,
  message: RESET_REVIEW_MESSAGES[problem],
});

/**
 * Putuskan apakah permintaan reset boleh dijalankan.
 *
 * ATURAN PERIODE — inilah satu-satunya titik yang berbeda dari pengajuan akun
 * baru T05, dan perbedaannya disengaja:
 *
 *  - Pemulihan kredensial akun yang SUDAH ADA tetap boleh pada periode tertutup
 *    (spec §2: akses Berita berlanjut setelah penutupan, dan tombol reset
 *    langsung T04 memang tidak memanggil guard periode). Karena itu
 *    `TARGET_DISABLED` dan periode tertutup TIDAK memblokir permintaan itu
 *    sendiri.
 *  - Persetujuan lewat jalur PENGAJUAN tetap DILARANG pada periode tertutup.
 *    Persetujuan berarti operator MENERBITKAN kredensial sementara BARU atas
 *    nama akun orang lain, dan itu adalah penulisan period-bound. Pemulihan pada
 *    periode tertutup tetap tersedia lewat jalur administratif (Admin Global
 *    mereset langsung dari halaman Akun Operator), sehingga tidak ada akun yang
 *    buntu — hanya jalur persetujuannya yang berbeda.
 *
 * Keputusan yang sudah diambil bersifat terminal; meminta hasil yang sudah
 * menjadi keadaan sekarang adalah pemutaran ulang, bukan keputusan kedua.
 */
export const decideResetRequest = (facts: ResetReviewFacts): ResetReviewDecision => {
  if (facts.decision === 'REJECT') {
    const reason = facts.reason.trim();
    if (!reason || reason.length > 2000) return deny('REASON_REQUIRED', 400);
  }

  if (facts.status !== 'PENDING') {
    const alreadyWanted =
      (facts.decision === 'APPROVE' && facts.status === 'APPROVED') ||
      (facts.decision === 'REJECT' && facts.status === 'REJECTED');
    if (alreadyWanted) return { kind: 'replay' };
    return deny('ALREADY_DECIDED', 409);
  }

  // Penolakan selalu mungkin — juga pada periode tertutup maupun akun nonaktif —
  // supaya sebuah permintaan tidak pernah "terdampar" tanpa penyelesaian.
  if (facts.decision === 'REJECT') return { kind: 'proceed' };

  if (facts.periodLifecycleStatus !== 'OPEN') return deny('PERIOD_CLOSED_RESET', 403);
  if (!facts.targetAccountExists) return deny('TARGET_ACCOUNT_MISSING', 409);
  if (!facts.targetRoleResettable) return deny('TARGET_ROLE_NOT_RESETTABLE', 403);
  if (!facts.targetAssignmentMatches) return deny('TARGET_OUTSIDE_SCOPE_CHANGED', 409);
  if (!facts.targetAccountActive) return deny('TARGET_DISABLED', 409);
  if (!facts.requesterAccountActive) return deny('REQUESTER_INVALID', 403);
  if (!facts.requesterAssignmentMatches) return deny('REQUESTER_INVALID', 403);

  return { kind: 'proceed' };
};

/* ---------------------------------- util ---------------------------------- */

/**
 * Apakah permintaan reset pada status ini menahan penutupan Periode.
 *
 * Jawabannya SELALU tidak. Menutup Periode tidak boleh menghentikan pemulihan
 * kredensial akun aktif yang sah (spec §2), sehingga permintaan reset tidak
 * pernah menjadi penghalang penutupan. Permintaan yang belum diputuskan tetap
 * terlihat di daftar pengaju dan di antrean Admin, dan tetap dapat ditolak atau
 * diselesaikan lewat jalur administratif — ia hanya tidak memblokir.
 *
 * Fungsi ini ada supaya aturan itu eksplisit dan dapat diuji, bukan tersirat
 * dari ketiadaan kode.
 */
export const resetBlocksPeriodClosure = (_input: { status: string }): boolean => false;

/** Label tampilan kind permintaan; dipakai UI dan inventaris. */
export const resetKindLabel = (kind: string): string =>
  kind === 'CREDENTIAL_RESET' ? 'Permintaan reset kredensial' : 'Pengajuan akun baru';
