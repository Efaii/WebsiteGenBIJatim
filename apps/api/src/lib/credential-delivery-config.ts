import { timingSafeEqual } from "node:crypto";

/*
 * Konfigurasi pengiriman kredensial sementara (T04 / issue #118).
 *
 * Kredensial sementara dienkripsi AES-256-GCM sebelum disimpan. Kunci TIDAK
 * PERNAH diturunkan dari secret lain (ADMIN_PASSWORD, JWT_SECRET, cookie
 * secret) dan tidak ada fallback plaintext: bila konfigurasi hilang atau tidak
 * valid, seluruh jalur provisioning/reset gagal tertutup sebelum menulis apa
 * pun.
 *
 * Bentuk konfigurasi:
 *   CREDENTIAL_DELIVERY_KEY          base64 ketat berisi tepat 32 byte acak
 *   CREDENTIAL_DELIVERY_KEY_VERSION  label versi kunci (mis. "v1")
 *   CREDENTIAL_DELIVERY_TTL_SECONDS  masa berlaku delivery (default 86400)
 *   CREDENTIAL_DISCLOSURE_TTL_SECONDS jendela tampil (default 300, maks 900)
 *   CMS_LOGIN_URL                    URL login absolut tepercaya
 */

export const CREDENTIAL_DELIVERY_DEFAULTS = {
  availabilityTtlSeconds: 86_400,
  disclosureTtlSeconds: 300,
} as const;

export const CREDENTIAL_DELIVERY_BOUNDS = {
  minAvailabilityTtlSeconds: 300,
  maxAvailabilityTtlSeconds: 604_800,
  minDisclosureTtlSeconds: 30,
  /** Batas keras: jendela tampil tidak boleh lebih panjang dari 15 menit. */
  maxDisclosureTtlSeconds: 900,
  minRetainedResponses: 0,
} as const;

export const CREDENTIAL_DELIVERY_KEY_BYTES = 32;
export const CREDENTIAL_DELIVERY_KEY_VERSION_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;

/** Kode masalah konfigurasi; dipakai agar pesan tidak pernah memuat nilai. */
export type CredentialDeliveryConfigIssue =
  | "CREDENTIAL_DELIVERY_KEY_MISSING"
  | "CREDENTIAL_DELIVERY_KEY_MALFORMED"
  | "CREDENTIAL_DELIVERY_KEY_VERSION_MISSING"
  | "CREDENTIAL_DELIVERY_KEY_VERSION_MALFORMED"
  | "CREDENTIAL_DELIVERY_TTL_INVALID"
  | "CREDENTIAL_DISCLOSURE_TTL_INVALID"
  | "CMS_LOGIN_URL_MISSING"
  | "CMS_LOGIN_URL_MALFORMED";

export class CredentialDeliveryConfigError extends Error {
  constructor(
    public readonly issue: CredentialDeliveryConfigIssue,
    message: string,
  ) {
    super(message);
    this.name = "CredentialDeliveryConfigError";
  }
}

export type CredentialDeliveryConfig = {
  key: Buffer;
  keyVersion: string;
  availabilityTtlSeconds: number;
  disclosureTtlSeconds: number;
  loginUrl: string;
};

const readPositiveInteger = (
  raw: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
  issue: CredentialDeliveryConfigIssue,
): number => {
  const value = raw?.trim();
  if (!value) return fallback;
  if (!/^[0-9]+$/.test(value))
    throw new CredentialDeliveryConfigError(
      issue,
      "Nilai TTL pengiriman kredensial harus berupa bilangan bulat detik.",
    );
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum)
    throw new CredentialDeliveryConfigError(
      issue,
      `Nilai TTL pengiriman kredensial di luar rentang yang diizinkan (${minimum}-${maximum} detik).`,
    );
  return parsed;
};

/**
 * Base64 ketat: hanya alfabet standar, padding benar, dan hasil decode tepat 32
 * byte. Varian base64url, spasi, atau panjang lain ditolak — bukan dinormalkan.
 */
const decodeKey = (raw: string | undefined): Buffer => {
  const value = raw ?? "";
  if (!value)
    throw new CredentialDeliveryConfigError(
      "CREDENTIAL_DELIVERY_KEY_MISSING",
      "CREDENTIAL_DELIVERY_KEY belum dikonfigurasi; pengiriman kredensial dinonaktifkan.",
    );
  if (value !== value.trim() || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0)
    throw new CredentialDeliveryConfigError(
      "CREDENTIAL_DELIVERY_KEY_MALFORMED",
      "CREDENTIAL_DELIVERY_KEY harus base64 standar tanpa spasi.",
    );
  const key = Buffer.from(value, "base64");
  if (key.length !== CREDENTIAL_DELIVERY_KEY_BYTES)
    throw new CredentialDeliveryConfigError(
      "CREDENTIAL_DELIVERY_KEY_MALFORMED",
      `CREDENTIAL_DELIVERY_KEY harus berisi tepat ${CREDENTIAL_DELIVERY_KEY_BYTES} byte acak.`,
    );
  return key;
};

const readLoginUrl = (raw: string | undefined): string => {
  const value = raw?.trim();
  if (!value)
    throw new CredentialDeliveryConfigError(
      "CMS_LOGIN_URL_MISSING",
      "CMS_LOGIN_URL belum dikonfigurasi; URL login tepercaya wajib untuk berkas serah-terima.",
    );
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CredentialDeliveryConfigError(
      "CMS_LOGIN_URL_MALFORMED",
      "CMS_LOGIN_URL harus berupa URL absolut.",
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new CredentialDeliveryConfigError(
      "CMS_LOGIN_URL_MALFORMED",
      "CMS_LOGIN_URL harus memakai skema http atau https.",
    );
  if (url.username || url.password || url.search || url.hash)
    throw new CredentialDeliveryConfigError(
      "CMS_LOGIN_URL_MALFORMED",
      "CMS_LOGIN_URL tidak boleh memuat kredensial, query, atau fragment.",
    );
  if (["staging", "production"].includes(process.env.NODE_ENV ?? "") && url.protocol !== "https:")
    throw new CredentialDeliveryConfigError(
      "CMS_LOGIN_URL_MALFORMED",
      "CMS_LOGIN_URL wajib https pada staging dan produksi.",
    );
  return value;
};

/**
 * Baca konfigurasi dari environment secara ketat. Melempar
 * `CredentialDeliveryConfigError` — tanpa pernah memuat nilai rahasia pada
 * pesannya — sehingga pemanggil dapat memetakannya menjadi 503 fail-closed.
 */
export const loadCredentialDeliveryConfig = (
  env: NodeJS.ProcessEnv = process.env,
): CredentialDeliveryConfig => {
  const key = decodeKey(env.CREDENTIAL_DELIVERY_KEY);

  const keyVersion = env.CREDENTIAL_DELIVERY_KEY_VERSION?.trim() ?? "";
  if (!keyVersion)
    throw new CredentialDeliveryConfigError(
      "CREDENTIAL_DELIVERY_KEY_VERSION_MISSING",
      "CREDENTIAL_DELIVERY_KEY_VERSION belum dikonfigurasi.",
    );
  if (!CREDENTIAL_DELIVERY_KEY_VERSION_PATTERN.test(keyVersion))
    throw new CredentialDeliveryConfigError(
      "CREDENTIAL_DELIVERY_KEY_VERSION_MALFORMED",
      "CREDENTIAL_DELIVERY_KEY_VERSION hanya boleh huruf, angka, titik, garis bawah, atau strip.",
    );

  const availabilityTtlSeconds = readPositiveInteger(
    env.CREDENTIAL_DELIVERY_TTL_SECONDS,
    CREDENTIAL_DELIVERY_DEFAULTS.availabilityTtlSeconds,
    CREDENTIAL_DELIVERY_BOUNDS.minAvailabilityTtlSeconds,
    CREDENTIAL_DELIVERY_BOUNDS.maxAvailabilityTtlSeconds,
    "CREDENTIAL_DELIVERY_TTL_INVALID",
  );
  const disclosureTtlSeconds = readPositiveInteger(
    env.CREDENTIAL_DISCLOSURE_TTL_SECONDS,
    CREDENTIAL_DELIVERY_DEFAULTS.disclosureTtlSeconds,
    CREDENTIAL_DELIVERY_BOUNDS.minDisclosureTtlSeconds,
    CREDENTIAL_DELIVERY_BOUNDS.maxDisclosureTtlSeconds,
    "CREDENTIAL_DISCLOSURE_TTL_INVALID",
  );

  return {
    key,
    keyVersion,
    availabilityTtlSeconds,
    disclosureTtlSeconds,
    loginUrl: readLoginUrl(env.CMS_LOGIN_URL),
  };
};

/**
 * Versi boolean tanpa melempar, untuk readiness/startup check dan pengambilan
 * keputusan UI ("apakah pengiriman kredensial siap di deployment ini").
 */
export const credentialDeliveryConfigStatus = (
  env: NodeJS.ProcessEnv = process.env,
): { ready: boolean; issue: CredentialDeliveryConfigIssue | null } => {
  try {
    loadCredentialDeliveryConfig(env);
    return { ready: true, issue: null };
  } catch (error) {
    if (error instanceof CredentialDeliveryConfigError)
      return { ready: false, issue: error.issue };
    return { ready: false, issue: "CREDENTIAL_DELIVERY_KEY_MALFORMED" };
  }
};

/** Peta kesalahan konfigurasi ke 503 fail-closed pada boundary HTTP. */
export const credentialDeliveryConfigApiError = (
  error: unknown,
): { code: "INTERNAL_ERROR"; message: string; status: number } => {
  const issue =
    error instanceof CredentialDeliveryConfigError
      ? error.issue
      : "CREDENTIAL_DELIVERY_KEY_MALFORMED";
  return {
    code: "INTERNAL_ERROR",
    status: 503,
    message: `Pengiriman kredensial belum siap (${issue}). Hubungi pengelola deployment; tidak ada password yang dibuat.`,
  };
};

/**
 * Perbandingan kunci konstan-waktu; disediakan untuk pemeriksaan rotasi kunci
 * dan pengujian, bukan untuk membandingkan password pengguna.
 */
export const credentialDeliveryKeyMatches = (a: Buffer, b: Buffer): boolean =>
  a.length === b.length && timingSafeEqual(a, b);
