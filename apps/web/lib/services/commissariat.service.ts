import { CommissariatData } from "@repo/types";
import { apiFetch } from "./api-fetch.mjs";

const API_BASE =
  process.env.API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  "http://localhost:5000/api";
const PUBLIC_CACHE = { next: { revalidate: 60 } } as const;

export type CommissariatSummary = {
  id: string;
  slug: string;
  name: string;
  university: string;
  logo_univ: string;
  logoGenbi: string;
  coverImage: string;
  description: string;
  memberCount: number;
  prokerCount: number;
};

/**
 * Urutan tampil daftar komisariat: program kerja terbanyak di atas, lalu nama
 * sebagai pemecah seri supaya urutannya stabil (UINSA dan UPN Veteran Jatim
 * sama-sama 22 proker, nama yang menentukan siapa di depan). Pengurutan
 * diletakkan di service, bukan di halaman, supaya render server dan pemuatan
 * ulang tombol "Coba Lagi" memakai urutan yang sama.
 */
const byProkerCountDesc = (
  a: CommissariatSummary,
  b: CommissariatSummary,
): number =>
  (b.prokerCount ?? 0) - (a.prokerCount ?? 0) ||
  a.name.localeCompare(b.name, "id");

export const getAllCommissariats = async (): Promise<CommissariatSummary[]> => {
  const res = await apiFetch(`${API_BASE}/commissariats`, PUBLIC_CACHE);
  if (!res.ok) throw new Error(`Failed to fetch commissariats: ${res.status}`);
  const rows = (await res.json()) as CommissariatSummary[];
  return [...rows].sort(byProkerCountDesc);
};

export const getCommissariatBySlug = async (slug: string, period?: string): Promise<CommissariatData | null> => {
  const query = period ? `?periodLabel=${encodeURIComponent(period)}` : "";
  const res = await apiFetch(`${API_BASE}/commissariats/${encodeURIComponent(slug)}${query}`, PUBLIC_CACHE);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to fetch commissariat ${slug}: ${res.status}`);
  return await res.json();
};

export const getCommissariatCount = async (): Promise<number> => {
  const res = await apiFetch(`${API_BASE}/commissariats`, PUBLIC_CACHE);
  if (!res.ok) throw new Error(`Failed to fetch commissariats: ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data.length : 0;
};

export const getGlobalCommissariatStats = async (): Promise<{
  totalProker: number;
  totalCommissariats: number;
  totalMembers: number;
}> => {
  const res = await apiFetch(`${API_BASE}/commissariats/stats`, PUBLIC_CACHE);
  if (!res.ok) throw new Error(`Failed to fetch commissariat stats: ${res.status}`);
  return await res.json();
};

export type StructureMember = { name: string; position: string };
export type CommissariatStructure = {
  commissariat: { slug: string; name: string };
  period: string;
  bph: StructureMember[];
  divisions: Array<{ name: string; members: StructureMember[] }>;
};

export const getCommissariatStructure = async (
  slug: string,
  period: string,
): Promise<CommissariatStructure | null> => {
  const res = await apiFetch(
    `${API_BASE}/v1/commissariats/${encodeURIComponent(slug)}/structure?period=${encodeURIComponent(period)}`,
    PUBLIC_CACHE,
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to fetch structure for ${slug}: ${res.status}`);
  const body = await res.json();
  return body.data ?? null;
};

export type CommissariatAwardee = {
  id: string;
  name: string;
  position: string;
  studyProgram: string;
  division: string;
  period: string;
};

export const getCommissariatAwardees = async (
  slug: string,
  period: string,
): Promise<CommissariatAwardee[]> => {
  const res = await apiFetch(
    `${API_BASE}/v1/awardees?period=${encodeURIComponent(period)}&commissariatSlug=${encodeURIComponent(slug)}`,
    PUBLIC_CACHE,
  );
  if (!res.ok) throw new Error(`Failed to fetch awardees for ${slug}: ${res.status}`);
  const body = await res.json();
  return Array.isArray(body.data?.awardees) ? body.data.awardees : [];
};
