"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Plus,
  Power,
  RefreshCw,
} from "lucide-react";
import {
  createCmsAccount,
  listCmsAccounts,
  newOperationKey,
  resetCmsAccountCredential,
  setCmsAccountStatus,
  type CmsAccountListMeta,
  type CmsCredentialDeliveryMetadata,
  type CmsOperatorAccount,
  type CmsProvisionableRole,
} from "@/lib/services/cms-account.service";
import { getCmsMasters, type CmsMasterCommissariat } from "@/lib/services/cms-master.service";
import { ADMIN_ROLE_LABELS } from "../../../nav";
import {
  ADMIN_BADGE,
  BTN_CLEAN_DANGER,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  BTN_CLEAN_SMALL,
  FIELD_CLEAN,
  LABEL_CLEAN,
  SURFACE,
  TABLE_HEAD,
  TABLE_ROW,
} from "../../../ui";
import { CredentialDisclosureDialog } from "./CredentialDisclosureDialog";

/*
 * Pengelolaan akun operator (admin global).
 *
 * Alur tahunan hanya membuat akun Sekretaris umum / Sekretaris divisi. Password
 * tidak pernah diisi di form: server membuat password sementara acak dan
 * menyerahkannya lewat dialog penampilan sekali-tampil. Admin Global yang ada
 * dipertahankan apa adanya (tidak di-rollover, tidak dibuat ulang).
 */

const ROLE_OPTIONS: Array<{ value: CmsProvisionableRole; label: string }> = [
  { value: "SEKRETARIS_UMUM", label: "Sekretaris umum" },
  { value: "SEKRETARIS_DIVISI", label: "Sekretaris divisi" },
];

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const response = (
      error as { response?: { data?: { error?: { message?: string; code?: string } } } }
    ).response;
    const message = response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Gagal memproses akun. Periksa koneksi ke API lalu coba lagi.";
};

const EMPTY_FORM = {
  username: "",
  name: "",
  role: "SEKRETARIS_UMUM" as CmsProvisionableRole,
  commissariatId: "",
  periodId: "",
  divisionId: "",
};

type CreateForm = typeof EMPTY_FORM;

type FieldErrors = Record<string, string[]>;

const DELIVERY_LABELS: Record<CmsCredentialDeliveryMetadata["status"], string> = {
  AVAILABLE: "Kredensial siap ditampilkan",
  DISCLOSING: "Sedang ditampilkan",
  COMPLETED: "Kredensial sudah ditutup",
  EXPIRED: "Kredensial kedaluwarsa",
  REVOKED: "Kredensial dibatalkan",
};

const deliveryBadgeClass = (status: CmsCredentialDeliveryMetadata["status"]): string => {
  if (status === "AVAILABLE") return "border-amber-200 bg-amber-50 text-amber-800";
  if (status === "DISCLOSING") return "border-genbi-haze bg-genbi-light text-genbi-blue";
  if (status === "COMPLETED") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  return "border-slate-200 bg-slate-100 text-slate-600";
};

export function AccountManager({
  accounts: initialAccounts,
  periods: initialPeriods,
  meta: initialMeta,
  loadError: initialLoadError,
}: {
  accounts: CmsOperatorAccount[];
  /** Master kanonik bila server berhasil memuatnya; null berarti gagal. */
  periods: CmsMasterCommissariat[] | null;
  meta: CmsAccountListMeta;
  loadError: string | null;
}) {
  const router = useRouter();
  const [accounts, setAccounts] = useState<CmsOperatorAccount[]>(initialAccounts);
  const [masters, setMasters] = useState<CmsMasterCommissariat[] | null>(initialPeriods);
  const [meta, setMeta] = useState<CmsAccountListMeta>(initialMeta);
  const [loadError, setLoadError] = useState<string | null>(initialLoadError);
  const [reloading, setReloading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<CreateForm>({ ...EMPTY_FORM });
  const [confirmRole, setConfirmRole] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [resetTarget, setResetTarget] = useState<CmsOperatorAccount | null>(null);
  const [disclosure, setDisclosure] = useState<{
    deliveryId: string;
    username: string;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const usernameRef = useRef<HTMLInputElement | null>(null);

  /** Kunci operasi stabil per percobaan pengguna; percobaan ulang aman. */
  const createOperationKey = useRef<string>(newOperationKey());
  const resetOperationKeys = useRef<Map<string, string>>(new Map());

  const commissariats = useMemo(() => masters ?? [], [masters]);

  const periodOptions = useMemo(() => {
    const commissariat = masters?.find((item) => item.id === form.commissariatId);
    return commissariat?.periods ?? [];
  }, [masters, form.commissariatId]);

  const selectedPeriod = useMemo(
    () => periodOptions.find((item) => item.id === form.periodId) ?? null,
    [periodOptions, form.periodId],
  );

  const divisionOptions = selectedPeriod?.divisions ?? [];

  const focusSummary = useCallback(() => {
    // Ringkasan galat difokuskan supaya pengguna keyboard langsung menemuinya.
    window.requestAnimationFrame(() => summaryRef.current?.focus());
  }, []);

  const reload = useCallback(async () => {
    setReloading(true);
    try {
      const [accountResult, masterResult] = await Promise.allSettled([
        listCmsAccounts(),
        getCmsMasters(),
      ]);
      if (accountResult.status === "fulfilled") {
        setAccounts(accountResult.value.accounts);
        setMeta(accountResult.value.meta);
        setLoadError(null);
      } else setLoadError(extractMessage(accountResult.reason));
      if (masterResult.status === "fulfilled") setMasters(masterResult.value);
      else setMasters(null);
    } finally {
      setReloading(false);
    }
  }, []);

  /*
   * Kesiapan konfigurasi kunci dan URL login tepercaya hanya ada pada envelope
   * meta API, bukan pada props server component. Diambil sekali saat mount
   * supaya banner kesiapan dan berkas Markdown memakai nilai sebenarnya.
   * Daftar akun sengaja TIDAK ditimpa di sini: data server sudah cukup sampai
   * pengguna menekan Muat ulang atau menyelesaikan sebuah aksi.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await listCmsAccounts();
        if (!cancelled) setMeta(result.meta);
      } catch {
        // Tidak fatal: halaman tetap menampilkan data server dan tombol Muat
        // ulang tetap tersedia; banner kesiapan hanya tidak tampil.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openCreate = () => {
    createOperationKey.current = newOperationKey();
    setForm({ ...EMPTY_FORM });
    setConfirmRole(false);
    setFieldErrors({});
    setCreateOpen(true);
    setResetTarget(null);
    setError(null);
    setMessage(null);
    window.requestAnimationFrame(() => usernameRef.current?.focus());
  };

  const applyFieldErrors = (fields: FieldErrors | undefined, fallback: string) => {
    setFieldErrors(fields ?? {});
    setError(fallback);
    focusSummary();
  };

  const submitCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!masters) {
      setError(
        "Data master Komisariat/Periode belum dapat dimuat, jadi akun tidak dapat dibuat. Muat ulang halaman ini.",
      );
      focusSummary();
      return;
    }
    if (form.role === "SEKRETARIS_DIVISI" && !form.divisionId) {
      applyFieldErrors({ divisionId: ["Divisi wajib dipilih."] }, "Lengkapi pilihan Divisi.");
      return;
    }
    setBusy("create");
    setError(null);
    setMessage(null);
    setFieldErrors({});
    try {
      const result = await createCmsAccount({
        role: form.role,
        username: form.username.trim().toLowerCase(),
        name: form.name.trim(),
        commissariatId: form.commissariatId,
        periodId: form.periodId,
        divisionId: form.role === "SEKRETARIS_DIVISI" ? form.divisionId : null,
        operationKey: createOperationKey.current,
      });
      setConfirmRole(false);
      setCreateOpen(false);
      setMessage(
        result.replayed
          ? `Permintaan sebelumnya sudah diproses; akun ${result.username} tidak dibuat dua kali.`
          : `Akun ${result.username} dibuat. Buka kredensial sementara dan serahkan sebelum jendela penampilan berakhir.`,
      );
      setDisclosure({ deliveryId: result.delivery.id, username: result.username });
      await reload();
      router.refresh();
    } catch (err) {
      const response = (
        err as { response?: { data?: { error?: { message?: string; fields?: FieldErrors } } } }
      ).response;
      applyFieldErrors(response?.data?.error?.fields, extractMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const submitReset = async () => {
    if (!resetTarget) return;
    const key = resetOperationKeys.current.get(resetTarget.id) ?? newOperationKey();
    resetOperationKeys.current.set(resetTarget.id, key);
    setBusy(`reset:${resetTarget.id}`);
    setError(null);
    setMessage(null);
    try {
      const result = await resetCmsAccountCredential(resetTarget.id, key);
      resetOperationKeys.current.delete(resetTarget.id);
      setResetTarget(null);
      setMessage(
        `Kredensial sementara baru untuk ${result.username} dibuat. ${result.sessionCount} sesi lama dihentikan.`,
      );
      setDisclosure({ deliveryId: result.delivery.id, username: result.username });
      await reload();
      router.refresh();
    } catch (err) {
      setError(extractMessage(err));
      focusSummary();
    } finally {
      setBusy(null);
    }
  };

  const toggleStatus = async (account: CmsOperatorAccount) => {
    const next = account.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
    setBusy(`status:${account.id}`);
    setError(null);
    setMessage(null);
    try {
      const result = await setCmsAccountStatus(account.id, next);
      setMessage(
        result.status === "DISABLED"
          ? `Akun ${account.username} dinonaktifkan: sesi dicabut, kredensial sementara dibatalkan, dan klaim scope dilepas.`
          : `Akun ${account.username} diaktifkan kembali dan klaim scope-nya dipulihkan bila masih bebas.`,
      );
      await reload();
      router.refresh();
    } catch (err) {
      setError(extractMessage(err));
      focusSummary();
    } finally {
      setBusy(null);
    }
  };

  const resetButtonFor = (account: CmsOperatorAccount): { disabled: boolean; reason: string } => {
    if (account.status !== "ACTIVE")
      return { disabled: true, reason: "Aktifkan akun lebih dulu sebelum reset kredensial." };
    if (account.role === "ADMIN_GLOBAL")
      return {
        disabled: true,
        reason:
          "Admin Global memakai ganti password mandiri; alur ini tidak mereset akun global yang sedang dipakai.",
      };
    return { disabled: false, reason: "Buat password sementara baru tanpa membuat ulang akun." };
  };

  return (
    <div className="space-y-4">
      <div ref={summaryRef} tabIndex={-1} className="outline-none">
        {loadError ? (
          <div
            role="alert"
            className="flex flex-wrap items-start gap-2 rounded-[6px] border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="flex-1 leading-relaxed">
              Daftar akun gagal dimuat sepenuhnya: {loadError}
            </span>
            <button
              type="button"
              onClick={() => void reload()}
              disabled={reloading}
              className={BTN_CLEAN_SMALL}
            >
              {reloading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              )}
              Muat ulang
            </button>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-[6px] border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p className="leading-relaxed">{error}</p>
          </div>
        ) : null}

        {message ? (
          <div
            role="status"
            className="mt-3 flex items-start gap-2 rounded-[6px] border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p className="leading-relaxed">{message}</p>
          </div>
        ) : null}
      </div>

      {meta.credentialDeliveryReady === false ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm leading-relaxed text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            Pengiriman kredensial belum siap di deployment ini (konfigurasi kunci/TTL/URL login
            belum lengkap). Pembuatan dan reset akun akan ditolak sampai konfigurasi diperbaiki;
            tidak ada password yang dibuat sebagian.
          </span>
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">{accounts.length} akun operator terdaftar.</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void reload()}
            disabled={reloading}
            className={BTN_CLEAN_SECONDARY}
          >
            {reloading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden />
            )}
            Muat ulang
          </button>
          <button
            type="button"
            onClick={openCreate}
            className={BTN_CLEAN_PRIMARY}
            disabled={createOpen}
          >
            <Plus className="h-4 w-4" aria-hidden />
            Buat akun sekretaris
          </button>
        </div>
      </div>

      {createOpen ? (
        <section className={`${SURFACE} p-4 md:p-5`}>
          <h2 className="font-heading text-lg font-bold tracking-tight text-slate-900">
            Buat akun sekretaris
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">
            Pilih peran dan scope dari data master. Password sementara dibuat otomatis dan hanya
            ditampilkan satu sesi setelah akun dibuat.
          </p>

          <form onSubmit={submitCreate} className="mt-4" noValidate>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className={LABEL_CLEAN} htmlFor="akun-role">
                  Peran
                </label>
                <select
                  id="akun-role"
                  className={`${FIELD_CLEAN} mt-1`}
                  value={form.role}
                  onChange={(event) => {
                    const role = event.target.value as CmsProvisionableRole;
                    setFieldErrors({});
                    setForm((prev) => ({ ...prev, role, divisionId: "" }));
                  }}
                >
                  {ROLE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={LABEL_CLEAN} htmlFor="akun-username">
                  Username
                </label>
                <input
                  id="akun-username"
                  ref={usernameRef}
                  className={`${FIELD_CLEAN} mt-1`}
                  value={form.username}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, username: event.target.value }))
                  }
                  autoComplete="off"
                  aria-describedby="akun-username-hint"
                  aria-invalid={fieldErrors.username ? true : undefined}
                  required
                />
                <p id="akun-username-hint" className="mt-1 text-xs text-slate-500">
                  Huruf kecil, angka, titik, garis bawah, atau strip.
                </p>
                {fieldErrors.username ? (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.username.join(" ")}</p>
                ) : null}
              </div>

              <div>
                <label className={LABEL_CLEAN} htmlFor="akun-nama">
                  Nama akun bersama
                </label>
                <input
                  id="akun-nama"
                  className={`${FIELD_CLEAN} mt-1`}
                  value={form.name}
                  onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                  aria-invalid={fieldErrors.name ? true : undefined}
                  required
                />
                {fieldErrors.name ? (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.name.join(" ")}</p>
                ) : null}
              </div>

              <div>
                <label className={LABEL_CLEAN} htmlFor="akun-komisariat">
                  Komisariat
                </label>
                <select
                  id="akun-komisariat"
                  className={`${FIELD_CLEAN} mt-1`}
                  value={form.commissariatId}
                  onChange={(event) => {
                    setFieldErrors({});
                    setForm((prev) => ({
                      ...prev,
                      commissariatId: event.target.value,
                      periodId: "",
                      divisionId: "",
                    }));
                  }}
                  aria-invalid={fieldErrors.commissariatId ? true : undefined}
                  required
                >
                  <option value="">Pilih komisariat</option>
                  {commissariats.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                {fieldErrors.commissariatId ? (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.commissariatId.join(" ")}</p>
                ) : null}
              </div>

              <div>
                <label className={LABEL_CLEAN} htmlFor="akun-periode">
                  Periode
                </label>
                <select
                  id="akun-periode"
                  className={`${FIELD_CLEAN} mt-1`}
                  value={form.periodId}
                  onChange={(event) => {
                    setFieldErrors({});
                    setForm((prev) => ({
                      ...prev,
                      periodId: event.target.value,
                      divisionId: "",
                    }));
                  }}
                  aria-invalid={fieldErrors.periodId ? true : undefined}
                  aria-describedby="akun-periode-hint"
                  disabled={!form.commissariatId}
                  required
                >
                  <option value="">Pilih periode</option>
                  {periodOptions.map((item) => (
                    <option key={item.id} value={item.id} disabled={item.lifecycleStatus === "CLOSED"}>
                      {item.label}
                      {item.lifecycleStatus === "CLOSED" ? " - periode ditutup" : ""}
                    </option>
                  ))}
                </select>
                <p id="akun-periode-hint" className="mt-1 text-xs text-slate-500">
                  {!form.commissariatId
                    ? "Pilih komisariat lebih dulu."
                    : periodOptions.length === 0
                      ? "Komisariat ini belum punya periode. Buat periode di halaman Data terlebih dahulu."
                      : selectedPeriod?.lifecycleStatus === "CLOSED"
                        ? "Periode ditutup: akun baru tidak dapat dibuat untuk periode ini. Pemulihan password akun yang sudah ada tetap dapat dilakukan."
                        : "Periode tertutup tampil nonaktif: provisioning akun baru ditolak server."}
                </p>
                {fieldErrors.periodId ? (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.periodId.join(" ")}</p>
                ) : null}
              </div>

              {form.role === "SEKRETARIS_DIVISI" ? (
                <div>
                  <label className={LABEL_CLEAN} htmlFor="akun-divisi">
                    Divisi
                  </label>
                  <select
                    id="akun-divisi"
                    className={`${FIELD_CLEAN} mt-1`}
                    value={form.divisionId}
                    onChange={(event) => {
                      setFieldErrors({});
                      setForm((prev) => ({ ...prev, divisionId: event.target.value }));
                    }}
                    aria-invalid={fieldErrors.divisionId ? true : undefined}
                    aria-describedby="akun-divisi-hint"
                    disabled={!form.periodId}
                    required
                  >
                    <option value="">Pilih divisi</option>
                    {divisionOptions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                  <p id="akun-divisi-hint" className="mt-1 text-xs text-slate-500">
                    {!form.periodId
                      ? "Pilih periode lebih dulu."
                      : divisionOptions.length === 0
                        ? "Periode ini belum punya Divisi. Buat Divisi di halaman Data terlebih dahulu."
                        : "Daftar Divisi berasal dari data master periode ini."}
                  </p>
                  {fieldErrors.divisionId ? (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.divisionId.join(" ")}</p>
                  ) : null}
                </div>
              ) : null}
            </div>

            <p className="mt-4 rounded-[6px] border border-genbi-line bg-genbi-soft/50 px-3 py-2 text-xs leading-relaxed text-slate-600">
              Akun dibuat dengan password sementara acak dan wajib diganti saat login pertama.
              Password lama akun tidak pernah ditampilkan di daftar akun.
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={busy !== null || !confirmRole}
                className={BTN_CLEAN_PRIMARY}
              >
                {busy === "create" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Plus className="h-4 w-4" aria-hidden />
                )}
                Buat akun
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  setCreateOpen(false);
                  setFieldErrors({});
                  setError(null);
                }}
                className={BTN_CLEAN_SECONDARY}
              >
                Batal
              </button>
            </div>

            <label className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-slate-600">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={confirmRole}
                onChange={(event) => setConfirmRole(event.target.checked)}
              />
              <span>
                Saya sudah memastikan peran <strong>{ROLE_OPTIONS.find((option) => option.value === form.role)?.label}</strong>{" "}
                dan scope di atas benar. Satu scope hanya boleh punya satu akun aktif.
              </span>
            </label>
          </form>
        </section>
      ) : null}

      {resetTarget ? (
        <section className={`${SURFACE} p-4 md:p-5`}>
          <h2 className="font-heading text-lg font-bold tracking-tight text-slate-900">
            Reset kredensial {resetTarget.username}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">
            Server membuat password sementara baru tanpa membuat ulang akun. Password lama, sesi
            lama, dan kredensial sementara yang belum ditampilkan tidak berlaku lagi.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void submitReset()}
              disabled={busy !== null}
              className={BTN_CLEAN_PRIMARY}
            >
              {busy === `reset:${resetTarget.id}` ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <KeyRound className="h-4 w-4" aria-hidden />
              )}
              Buat kredensial baru
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                setResetTarget(null);
                setError(null);
              }}
              className={BTN_CLEAN_SECONDARY}
            >
              Batal
            </button>
          </div>
        </section>
      ) : null}

      {accounts.length === 0 ? (
        <div className={`${SURFACE} flex flex-col items-center px-6 py-14 text-center`}>
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-genbi-light text-genbi-blue">
            <KeyRound className="h-6 w-6" aria-hidden />
          </span>
          <p className="mt-4 text-sm font-semibold text-slate-900">Belum ada akun operator</p>
          <p className="mt-1 text-sm text-slate-500">
            Mulai dengan membuat akun Sekretaris umum untuk periode yang sedang disiapkan.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop: tabel. Mobile: kartu satu kolom di bawah. */}
          <div className={`${SURFACE} hidden overflow-hidden lg:block`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px] text-left text-sm">
                <thead className={TABLE_HEAD}>
                  <tr>
                    <th className="px-4 py-3 font-semibold">Akun</th>
                    <th className="px-4 py-3 font-semibold">Peran</th>
                    <th className="px-4 py-3 font-semibold">Scope</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-genbi-line">
                  {accounts.map((account) => {
                    const resetState = resetButtonFor(account);
                    return (
                      <tr key={account.id} className={TABLE_ROW}>
                        <td className="max-w-[240px] px-4 py-3">
                          <span className="block font-medium text-slate-900">{account.name}</span>
                          <span className="block text-xs text-slate-500">{account.username}</span>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {ADMIN_ROLE_LABELS[account.role]}
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {account.assignment
                            ? `${account.assignment.commissariat ?? "-"} - ${
                                account.assignment.period ?? "-"
                              }${account.assignment.division ? ` - ${account.assignment.division}` : ""}`
                            : "Lintas komisariat"}
                        </td>
                        <td className="px-4 py-3">
                          <AccountStatusBadges account={account} />
                        </td>
                        <td className="px-4 py-3">
                          <AccountActions
                            account={account}
                            resetState={resetState}
                            busy={busy}
                            onReset={() => {
                              setResetTarget(account);
                              setCreateOpen(false);
                              setError(null);
                              setMessage(null);
                            }}
                            onToggle={() => void toggleStatus(account)}
                            onOpenCredential={() =>
                              account.credential
                                ? setDisclosure({
                                    deliveryId: account.credential.id,
                                    username: account.username,
                                  })
                                : undefined
                            }
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-3 lg:hidden">
            {accounts.map((account) => {
              const resetState = resetButtonFor(account);
              return (
                <article key={account.id} className={`${SURFACE} p-4`}>
                  <p className="font-semibold text-slate-900">{account.name}</p>
                  <p className="text-xs text-slate-500">{account.username}</p>
                  <p className="mt-2 text-sm text-slate-600">
                    {ADMIN_ROLE_LABELS[account.role]}
                    {account.assignment
                      ? ` - ${account.assignment.commissariat ?? "-"} - ${
                          account.assignment.period ?? "-"
                        }${account.assignment.division ? ` - ${account.assignment.division}` : ""}`
                      : " - Lintas komisariat"}
                  </p>
                  <div className="mt-2">
                    <AccountStatusBadges account={account} />
                  </div>
                  <div className="mt-3">
                    <AccountActions
                      account={account}
                      resetState={resetState}
                      busy={busy}
                      onReset={() => {
                        setResetTarget(account);
                        setCreateOpen(false);
                        setError(null);
                        setMessage(null);
                      }}
                      onToggle={() => void toggleStatus(account)}
                      onOpenCredential={() =>
                        account.credential
                          ? setDisclosure({
                              deliveryId: account.credential.id,
                              username: account.username,
                            })
                          : undefined
                      }
                    />
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {disclosure ? (
        <CredentialDisclosureDialog
          deliveryId={disclosure.deliveryId}
          username={disclosure.username}
          trustedLoginUrl={meta.loginUrl ?? null}
          onClose={() => setDisclosure(null)}
          onFinished={() => {
            void reload();
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

/** Status delivery dan status ganti password adalah dua fakta terpisah. */
function AccountStatusBadges({ account }: { account: CmsOperatorAccount }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      <span
        className={`${ADMIN_BADGE} ${
          account.status === "ACTIVE"
            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
            : "border-slate-200 bg-slate-100 text-slate-600"
        }`}
      >
        {account.status === "ACTIVE" ? "Aktif" : "Nonaktif"}
      </span>
      {account.assignment?.periodLifecycleStatus === "CLOSED" ? (
        <span className={`${ADMIN_BADGE} border-slate-200 bg-slate-100 text-slate-600`}>
          Periode ditutup
        </span>
      ) : null}
      {account.credential ? (
        <span className={`${ADMIN_BADGE} ${deliveryBadgeClass(account.credential.status)}`}>
          {DELIVERY_LABELS[account.credential.status]}
        </span>
      ) : null}
      {account.mustChangePassword ? (
        <span className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`}>
          Wajib ganti password
        </span>
      ) : (
        <span className={`${ADMIN_BADGE} border-emerald-200 bg-emerald-50 text-emerald-700`}>
          Password permanen aktif
        </span>
      )}
    </span>
  );
}

function AccountActions({
  account,
  resetState,
  busy,
  onReset,
  onToggle,
  onOpenCredential,
}: {
  account: CmsOperatorAccount;
  resetState: { disabled: boolean; reason: string };
  busy: string | null;
  onReset: () => void;
  onToggle: () => void;
  onOpenCredential: () => void;
}) {
  const disclosable =
    account.credential &&
    (account.credential.status === "AVAILABLE" || account.credential.status === "DISCLOSING");
  return (
    <span className="flex flex-wrap gap-2">
      {disclosable ? (
        <button type="button" disabled={busy !== null} onClick={onOpenCredential} className={BTN_CLEAN_SMALL}>
          <KeyRound className="h-3.5 w-3.5" aria-hidden />
          Tampilkan kredensial
        </button>
      ) : null}
      <button
        type="button"
        disabled={busy !== null || resetState.disabled}
        onClick={onReset}
        className={resetState.disabled ? BTN_CLEAN_SMALL : BTN_CLEAN_DANGER}
        title={resetState.reason}
      >
        <KeyRound className="h-3.5 w-3.5" aria-hidden />
        Reset kredensial
      </button>
      <button
        type="button"
        disabled={busy !== null}
        onClick={onToggle}
        className={BTN_CLEAN_SMALL}
        title={
          account.status === "ACTIVE"
            ? "Nonaktifkan akun: sesi dicabut dan klaim scope dilepas."
            : "Aktifkan kembali akun; periode tidak dibuka dan kredensial tidak dibuat ulang."
        }
      >
        {busy === `status:${account.id}` ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        ) : (
          <Power className="h-3.5 w-3.5" aria-hidden />
        )}
        {account.status === "ACTIVE" ? "Nonaktifkan" : "Aktifkan"}
      </button>
    </span>
  );
}
