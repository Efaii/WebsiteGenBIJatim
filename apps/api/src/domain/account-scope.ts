/*
 * Kebijakan scope akun operator — murni, tanpa ketergantungan Prisma.
 *
 * Dipisahkan dari layanan transaksi supaya aturan "satu akun peran aktif per
 * scope operasional" dapat diuji dan dipakai ulang oleh skrip inventaris tanpa
 * menyentuh database. Layanan `cms-account-provisioning.service` adalah penulis
 * tunggal kolom `CmsAssignment.activeScopeKey`; modul ini hanya menghitung
 * nilainya.
 */

export type AccountRole = "ADMIN_GLOBAL" | "SEKRETARIS_UMUM" | "SEKRETARIS_DIVISI";

export type AccountScopeFacts = {
  commissariatId?: string | null;
  periodId?: string | null;
  divisionId?: string | null;
};

export type AssignmentScopeFacts = {
  assignmentId: string;
  cmsAccountId: string;
  username: string;
  role: string;
  accountStatus: string;
  active: boolean;
  activeScopeKey: string | null;
  commissariatId: string | null;
  periodId: string | null;
  divisionId: string | null;
};

export type ScopeCollisionReport = {
  scopeKey: string;
  accountIds: string[];
  usernames: string[];
};

export type ScopeFinding = {
  code:
    | "DUPLICATE_SCOPE"
    | "MALFORMED_SCOPE"
    | "MULTIPLE_ACTIVE_ASSIGNMENTS"
    | "ROLE_SCOPE_MISMATCH"
    | "SCOPE_KEY_DRIFT";
  severity: "blocker" | "warning";
  message: string;
  assignmentIds: string[];
  accountIds: string[];
};

/**
 * Kunci kanonik dari tuple scope yang sudah tervalidasi:
 *   Sekretaris umum   -> `SU:<commissariatId>:<periodId>`
 *   Sekretaris divisi -> `SD:<commissariatId>:<periodId>:<divisionId>`
 * ADMIN_GLOBAL tidak berscope, sehingga tidak pernah memegang kunci.
 */
export const computeActiveScopeKey = (
  role: AccountRole | string,
  scope: AccountScopeFacts,
): string | null => {
  if (role === "SEKRETARIS_UMUM")
    return scope.commissariatId && scope.periodId
      ? `SU:${scope.commissariatId}:${scope.periodId}`
      : null;
  if (role === "SEKRETARIS_DIVISI")
    return scope.commissariatId && scope.periodId && scope.divisionId
      ? `SD:${scope.commissariatId}:${scope.periodId}:${scope.divisionId}`
      : null;
  return null;
};

/** Kunci yang SEHARUSNYA terpasang, atau null bila baris tidak memenuhi syarat. */
export const expectedScopeKey = (row: AssignmentScopeFacts): string | null =>
  row.active && row.accountStatus === "ACTIVE"
    ? computeActiveScopeKey(row.role, {
        commissariatId: row.commissariatId,
        periodId: row.periodId,
        divisionId: row.divisionId,
      })
    : null;

/**
 * Analisis tabrakan scope dari baris penugasan. Skrip inventaris memakainya
 * sebelum constraint diberlakukan; tidak ada keputusan otomatis di sini.
 */
export const analyzeScopeAssignments = (
  rows: AssignmentScopeFacts[],
): {
  collisions: ScopeCollisionReport[];
  findings: ScopeFinding[];
  expectedScopeKeys: Map<string, string>;
} => {
  const findings: ScopeFinding[] = [];
  const expectedScopeKeys = new Map<string, string>();
  const byScopeKey = new Map<string, AssignmentScopeFacts[]>();
  const activeByAccount = new Map<string, AssignmentScopeFacts[]>();

  for (const row of rows) {
    const expected = expectedScopeKey(row);
    if (expected) {
      expectedScopeKeys.set(row.assignmentId, expected);
      const bucket = byScopeKey.get(expected) ?? [];
      bucket.push(row);
      byScopeKey.set(expected, bucket);
    }
    if (row.active) {
      const bucket = activeByAccount.get(row.cmsAccountId) ?? [];
      bucket.push(row);
      activeByAccount.set(row.cmsAccountId, bucket);
    }

    if (row.role !== "ADMIN_GLOBAL" && row.active && !expected)
      findings.push({
        code: "MALFORMED_SCOPE",
        severity: "blocker",
        message: `Penugasan aktif akun ${row.username} (${row.role}) tidak punya scope lengkap, sehingga tidak dapat diberi kunci.`,
        assignmentIds: [row.assignmentId],
        accountIds: [row.cmsAccountId],
      });

    if (row.role === "ADMIN_GLOBAL" && row.activeScopeKey)
      findings.push({
        code: "ROLE_SCOPE_MISMATCH",
        severity: "blocker",
        message: `Akun ADMIN_GLOBAL ${row.username} memegang kunci scope; akun global tidak boleh berscope.`,
        assignmentIds: [row.assignmentId],
        accountIds: [row.cmsAccountId],
      });

    if (row.activeScopeKey !== expected)
      findings.push({
        code: "SCOPE_KEY_DRIFT",
        severity: row.activeScopeKey && !expected ? "blocker" : "warning",
        message:
          row.activeScopeKey && !expected
            ? `Kunci ${row.activeScopeKey} masih terpasang pada penugasan akun ${row.username} yang tidak lagi memenuhi syarat (status ${row.accountStatus}, active=${row.active}).`
            : `Penugasan akun ${row.username} belum memegang kunci scope yang diharapkan (${expected ?? "-"}).`,
        assignmentIds: [row.assignmentId],
        accountIds: [row.cmsAccountId],
      });
  }

  const collisions: ScopeCollisionReport[] = [];
  for (const [scopeKey, bucket] of byScopeKey)
    if (bucket.length > 1)
      collisions.push({
        scopeKey,
        accountIds: bucket.map((row) => row.cmsAccountId),
        usernames: bucket.map((row) => row.username),
      });

  for (const [accountId, bucket] of activeByAccount)
    if (bucket.length > 1)
      findings.push({
        code: "MULTIPLE_ACTIVE_ASSIGNMENTS",
        severity: "blocker",
        message: `Akun ${bucket[0].username} punya ${bucket.length} penugasan aktif; invariant satu penugasan aktif per akun sudah dilanggar sebelum perubahan ini.`,
        assignmentIds: bucket.map((row) => row.assignmentId),
        accountIds: [accountId],
      });

  return { collisions, findings, expectedScopeKeys };
};

export type ScopeKeyBackfillPlan = {
  toAssign: Array<{ assignmentId: string; scopeKey: string; username: string }>;
  alreadyCorrect: number;
  toRelease: Array<{ assignmentId: string; scopeKey: string; username: string }>;
};

/**
 * Rencana backfill: mengisi kunci yang sah dan membersihkan kunci basi.
 * Tidak pernah menonaktifkan, menghapus, menggabungkan, atau memindahkan akun.
 */
export const planScopeKeyBackfill = (rows: AssignmentScopeFacts[]): ScopeKeyBackfillPlan => {
  const { expectedScopeKeys } = analyzeScopeAssignments(rows);
  const toAssign: ScopeKeyBackfillPlan["toAssign"] = [];
  const toRelease: ScopeKeyBackfillPlan["toRelease"] = [];
  let alreadyCorrect = 0;

  for (const row of rows) {
    const expected = expectedScopeKeys.get(row.assignmentId) ?? null;
    if (expected && row.activeScopeKey === expected) {
      alreadyCorrect += 1;
      continue;
    }
    if (expected)
      toAssign.push({ assignmentId: row.assignmentId, scopeKey: expected, username: row.username });
    else if (row.activeScopeKey)
      toRelease.push({
        assignmentId: row.assignmentId,
        scopeKey: row.activeScopeKey,
        username: row.username,
      });
  }

  return { toAssign, alreadyCorrect, toRelease };
};

/* ------------------------------------------------------------------ *
 * Kebijakan password akun
 * ------------------------------------------------------------------ */

export const MIN_PASSWORD_LENGTH = 8;
/**
 * bcrypt memotong input setelah 72 byte. Batas inilah yang otoritatif: input
 * yang lebih panjang ditolak, bukan diterima lalu dipotong diam-diam (dua
 * password yang hanya berbeda setelah byte ke-72 akan tampak sama).
 */
export const MAX_PASSWORD_BYTES = 72;
export const BCRYPT_COST = 10;

export type PasswordShapeIssue = "MIN_LENGTH" | "TOO_LONG" | null;

/**
 * Validasi bentuk password. Satu-satunya batas panjang adalah 72 byte, sesuai
 * perilaku bcrypt; tidak ada batas karakter terpisah yang dapat bertentangan
 * dengan aturan byte (mis. password multibyte yang sah).
 */
export const passwordShapeIssue = (password: string): PasswordShapeIssue => {
  if (password.length < MIN_PASSWORD_LENGTH) return "MIN_LENGTH";
  if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) return "TOO_LONG";
  return null;
};

const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,30}$/;

export const isValidAccountUsername = (username: string): boolean =>
  USERNAME_PATTERN.test(username);

/** Field yang tidak boleh dikirim client pada alur provisioning. */
export const CLIENT_SUPPLIED_SECRET_FIELDS = [
  "password",
  "newPassword",
  "initialPassword",
  "temporaryPassword",
] as const;

export const findClientSuppliedSecret = (body: Record<string, unknown>): string | null => {
  for (const field of CLIENT_SUPPLIED_SECRET_FIELDS) {
    const value = body[field];
    if (value !== undefined && value !== null && value !== "") return field;
  }
  return null;
};
