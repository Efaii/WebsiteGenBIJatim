"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from "lucide-react";
import { ProfilSections } from "@/app/profil/ProfilSections";
import { profileMediaSrc } from "@/lib/utils";
import { periodSlug } from "@/lib/services/period.service";
import {
  PROFILE_HIGHLIGHT_PHOTO_MIN,
  makeBlankProfileContent,
  normalizeProfileDraft,
  prepareProfileContentForSave,
  validateProfileContent,
} from "@/lib/services/profile-content.mjs";
import {
  getProfileDetail, profileContentSchema, saveProfileContent, uploadProfileMedia,
  type ProfileContent, type ProfileMedia,
} from "@/lib/services/profile-content.service";
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SMALL, FIELD, LABEL, PANEL, FILE_INPUT } from "../../ui";

type Props = { periods: string[]; initialPeriod: string; initialContent: ProfileContent | null };
const blank = () => profileContentSchema.parse(makeBlankProfileContent());
const toDraft = (content: ProfileContent | null): ProfileContent =>
  content ? profileContentSchema.parse(normalizeProfileDraft(content)) : blank();

/**
 * Nama label bagian dalam bahasa manusia, untuk pesan galat.
 *
 * Memakai nama kunci mentah (`structureDescription`) membuat pesan tidak bisa
 * ditindaklanjuti: pengguna tidak tahu bagian mana yang dimaksud.
 */
const LABEL_NAMES: Record<string, string> = {
  visionMission: "judul bagian visi/misi",
  vision: "label visi",
  mission: "label misi",
  activities: "judul bagian kegiatan",
  structure: "judul bagian struktur",
  structureDescription: "keterangan struktur",
};

const errorText = (error: unknown) => {
  if (typeof error === "object" && error !== null && "response" in error) {
    const response = error.response as { data?: { error?: { message?: string } } };
    if (response?.data?.error?.message) return response.data.error.message;
  }
  return error instanceof Error ? error.message : "Permintaan gagal. Silakan coba lagi.";
};
const errorAnchor = (message: string) => {
  if (/hero|aksen|label periode|periodLabel/i.test(message)) return "#profile-hero-edit";
  if (/struktur|structure/i.test(message)) return "#profile-structure-edit";
  if (/\bvision|\bvisi\b|\bmisi\b|\bmission|foto utama|mainImage/i.test(message)) return "#profile-vision-edit";
  if (/kegiatan|activities|highlight|kutipan|quote/i.test(message)) return "#profile-activities-edit";
  if (/cerita|story|paragraf/i.test(message)) return "#profile-story-edit";
  return undefined;
};
const reorder = <T,>(items: T[], index: number, direction: number) => {
  const target = index + direction;
  if (target < 0 || target >= items.length) return;
  const [item] = items.splice(index, 1);
  items.splice(target, 0, item);
};

function TextField({ label, value, onChange, multiline = false, max = 2000, invalid = false }: {
  label: string; value: string; onChange: (value: string) => void; multiline?: boolean; max?: number; invalid?: boolean;
}) {
  const id = useId();
  const missing = invalid && !value.trim();
  const props = { id, value, maxLength: max, className: `${FIELD} mt-2`, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value), "aria-invalid": missing, "aria-describedby": missing ? `${id}-error` : undefined };
  return <div><label htmlFor={id} className={LABEL}>{label}</label>{multiline ? <textarea {...props} rows={3} /> : <input {...props} type="text" />}{missing && <p id={`${id}-error`} className="mt-1 text-xs text-red-700">Wajib diisi.</p>}</div>;
}

function OrderButtons({ label, index, length, move, remove, removable = true }: {
  label: string; index: number; length: number; move: (direction: number) => void; remove: () => void; removable?: boolean;
}) {
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" className={BTN_SMALL} disabled={index === 0} aria-label={`Naikkan ${label}`} onClick={() => move(-1)}><ArrowUp size={15} aria-hidden /></button>
    <button type="button" className={BTN_SMALL} disabled={index === length - 1} aria-label={`Turunkan ${label}`} onClick={() => move(1)}><ArrowDown size={15} aria-hidden /></button>
    <button type="button" className={BTN_SMALL} disabled={!removable} aria-label={`Hapus ${label}`} onClick={remove}><Trash2 size={15} aria-hidden /> Hapus</button>
  </div>;
}

function PhotoField({ label, photo, onAlt, onUpload, busy, invalid }: {
  label: string; photo: ProfileMedia; onAlt: (value: string) => void; onUpload: (file: File) => void; busy: boolean; invalid: boolean;
}) {
  const id = useId();
  return <div className="min-w-0 rounded-thumb border border-genbi-line bg-genbi-soft p-4">
    <p className="mb-3 text-sm font-semibold text-genbi-ink">{label}</p>
    <div className="relative mb-3 aspect-[4/3] overflow-hidden rounded-thumb bg-genbi-haze">
      {photo.src ? <Image src={profileMediaSrc(photo.src)} alt={photo.alt} fill sizes="(max-width: 768px) 90vw, 320px" className="object-contain" /> : <span className="absolute inset-0 grid place-items-center text-sm text-slate-600">Foto belum diisi</span>}
    </div>
    <label htmlFor={id} className={`${LABEL} mb-2`}>{photo.src ? "Ganti" : "Unggah"} {label.toLowerCase()}</label>
    <input id={id} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} className={FILE_INPUT} aria-invalid={invalid && !photo.src} aria-describedby={invalid && !photo.src ? `${id}-error` : undefined} onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) onUpload(file); }} />
    {invalid && !photo.src && <p id={`${id}-error`} className="mt-2 text-xs text-red-700">Foto wajib diisi.</p>}
    <div className="mt-3"><TextField label={`Teks alternatif ${label}`} value={photo.alt} max={300} invalid={invalid && label === "Foto utama"} onChange={onAlt} /></div>
  </div>;
}

export function ProfileEditor({ periods, initialPeriod, initialContent }: Props) {
  const [period, setPeriod] = useState(initialPeriod);
  const [saved, setSaved] = useState<ProfileContent | null>(() =>
    initialContent ? toDraft(initialContent) : null,
  );
  const [draft, setDraft] = useState<ProfileContent>(() => toDraft(initialContent));
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [message, setMessage] = useState("");
  const errorSummary = useRef<HTMLDivElement>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved ?? blank());

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => { if (errors.length) errorSummary.current?.focus(); }, [errors]);

  const update = (change: (content: ProfileContent) => void) => {
    setDraft(current => { const next = structuredClone(current); change(next); return next; });
    setMessage("");
  };
  const reset = () => {
    if (dirty && !window.confirm("Buang perubahan yang belum disimpan?")) return;
    setDraft(saved ? structuredClone(saved) : blank()); setErrors([]); setSubmitted(false); setMessage("");
  };
  const choosePeriod = async (nextPeriod: string) => {
    if (nextPeriod === period || busy) return;
    if (dirty && !window.confirm("Perubahan belum disimpan. Pindah periode dan buang perubahan?")) return;
    setBusy(true); setErrors([]); setMessage("");
    try {
      const detail = await getProfileDetail(nextPeriod);
      const normalized = detail.content ? toDraft(detail.content) : null;
      setPeriod(nextPeriod); setSaved(normalized); setDraft(normalized ?? blank()); setSubmitted(false);
    } catch (error) { setErrors([errorText(error)]); }
    finally { setBusy(false); }
  };
  const upload = async (file: File, setPhoto: (content: ProfileContent, photo: ProfileMedia) => void) => {
    if (file.size > 8 * 1024 * 1024) { setErrors(["Ukuran foto maksimal 8 MB."]); return; }
    setBusy(true); setErrors([]); setMessage("");
    try { const photo = await uploadProfileMedia(period, file); update(content => setPhoto(content, photo)); setMessage("Foto masuk pratinjau. Klik Simpan untuk menampilkannya di halaman publik."); }
    catch (error) { setErrors([errorText(error)]); }
    finally { setBusy(false); }
  };
  const save = async () => {
    setSubmitted(true); setMessage("");
    /*
     * Galat validasi dikumpulkan dalam SATU daftar supaya pesannya bisa
     * ditelusuri. Sebelumnya pesan "Label ... wajib diisi" hanya menyebut nama
     * kunci mentah (mis. `structureDescription`), padahal tidak ada input untuk
     * field itu di form — pengguna melihat galat yang mustahil diperbaiki.
     */
    const problems = validateProfileContent(draft);
    for (const [key, value] of Object.entries(draft.labels)) {
      if (!value.trim()) problems.push(`Label bagian "${LABEL_NAMES[key] ?? key}" wajib diisi.`);
    }
    if (problems.length) { setErrors(problems); return; }
    setBusy(true); setErrors([]);
    try {
      const payload = profileContentSchema.parse(prepareProfileContentForSave(draft));
      const result = await saveProfileContent(period, payload);
      if (!result.content) throw new Error("Respons simpan tidak berisi konten.");
      const normalized = toDraft(result.content);
      setSaved(normalized); setDraft(normalized); setSubmitted(false); setMessage(`Profil ${period} berhasil disimpan dan sudah tampil publik.`);
    } catch (error) {
      /*
       * Galat jaringan/sesi juga wajib terbaca: beri awalan yang menegaskan
       * tidak ada yang tersimpan, agar tidak disalahartikan sebagai "simpan
       * berhasil tetapi tampilan tidak berubah".
       */
      setErrors([`Tidak ada yang tersimpan. ${errorText(error)}`]);
    }
    finally { setBusy(false); }
  };
  const photos = (
    items: ProfileMedia[],
    group: string,
    edit: (content: ProfileContent) => ProfileMedia[],
    requiredCount = items.length,
  ) => <div className="grid gap-4 sm:grid-cols-2">
    {items.map((photo, index) => <PhotoField key={index} label={`${group} ${index + 1}`} photo={photo} busy={busy} invalid={submitted && index < requiredCount} onAlt={alt => update(content => { edit(content)[index].alt = alt; })} onUpload={file => upload(file, (content, uploaded) => { const existing = edit(content)[index]; edit(content)[index] = { ...uploaded, alt: existing.alt || uploaded.alt }; })} />)}
  </div>;
  const strings = (items: string[], group: string, edit: (content: ProfileContent) => string[], maxItems: number, maxLength: number) => <div className="space-y-4">
    {items.map((value, index) => <div key={index} className="rounded-thumb border border-genbi-line p-4">
      <TextField label={`${group} ${index + 1}`} value={value} multiline max={maxLength} invalid={submitted} onChange={value => update(content => { edit(content)[index] = value; })} />
      <div className="mt-3"><OrderButtons label={`${group} ${index + 1}`} index={index} length={items.length} move={direction => update(content => reorder(edit(content), index, direction))} remove={() => update(content => { edit(content).splice(index, 1); })} /></div>
    </div>)}
    <button type="button" className={BTN_SMALL} disabled={items.length >= maxItems} onClick={() => update(content => { edit(content).push(""); })}><Plus size={15} aria-hidden /> Tambah {group.toLowerCase()}</button>
  </div>;

  return <div className="space-y-6" data-profile-editor>
    <header><p className="text-xs font-semibold uppercase tracking-widest text-genbi-blue">Konten per periode</p><h1 className="mt-2 text-2xl font-bold text-genbi-ink">Profil</h1><p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">Semua teks dan foto, termasuk visi/misi, hanya berubah untuk periode yang dipilih. Jumlah dan posisi foto kolase tetap.</p></header>
    <div className="grid items-start gap-6 xl:grid-cols-[400px_minmax(0,1fr)]">
      <aside className={`${PANEL} space-y-6 p-6`}>
        <div>
          <label htmlFor="profile-period" className={LABEL}>Periode kepengurusan</label>
          <select id="profile-period" className={`${FIELD} mt-2`} value={period} disabled={busy} onChange={e => void choosePeriod(e.target.value)}>{periods.map(value => <option key={value} value={value}>{value}</option>)}</select>
          <p className="mt-2 text-xs text-slate-500">{saved ? "Konten sudah tersedia publik." : "Belum dipublikasikan. Lengkapi semua bagian sebelum menyimpan."}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-500"><span>JPG, PNG, atau WebP maksimal 8 MB.</span><Link className="font-semibold text-genbi-blue underline" href={`/profil/${periodSlug(period)}`} target="_blank" rel="noopener noreferrer">Buka halaman publik</Link></div>
        </div>
        {errors.length > 0 && <div ref={errorSummary} tabIndex={-1} role="alert" aria-labelledby="profile-errors" className="rounded-thumb border border-red-200 bg-red-50 p-5 text-sm text-red-800"><h2 id="profile-errors" className="font-semibold">Perubahan belum dapat disimpan</h2><ul className="mt-2 list-disc space-y-1 pl-5">{errors.map((error, index) => <li key={index}>{errorAnchor(error) ? <a href={errorAnchor(error)} className="underline underline-offset-2">{error}</a> : error}</li>)}</ul></div>}
        <p role="status" aria-live="polite" className="text-sm text-genbi-ink">{message || (dirty ? "Ada perubahan yang belum disimpan." : "Tidak ada perubahan.")}</p>
        <form onSubmit={e => { e.preventDefault(); void save(); }}>
          <fieldset disabled={busy} className="space-y-6 disabled:opacity-60">
            <section className={`${PANEL} space-y-4 p-5`} aria-labelledby="profile-hero-edit"><h2 id="profile-hero-edit" tabIndex={-1} className="scroll-mt-24 text-lg font-semibold text-genbi-ink">Judul halaman</h2>
              <TextField label="Judul hero" value={draft.hero.heading} max={120} invalid={submitted} onChange={value => update(c => { c.hero.heading = value; })} />
              <TextField label="Aksen judul (kuning)" value={draft.hero.accent} max={120} invalid={submitted} onChange={value => update(c => { c.hero.accent = value; })} />
              <TextField label="Label periode (gunakan {period})" value={draft.hero.periodLabel} max={80} invalid={submitted} onChange={value => update(c => { c.hero.periodLabel = value; })} />
            </section>
            <section className={`${PANEL} space-y-5 p-5`} aria-labelledby="profile-vision-edit"><h2 id="profile-vision-edit" tabIndex={-1} className="scroll-mt-24 text-lg font-semibold text-genbi-ink">Foto utama, visi & misi</h2>
              <TextField label="Judul bagian visi/misi" value={draft.labels.visionMission} max={160} invalid={submitted} onChange={value => update(c => { c.labels.visionMission = value; })} />
              <PhotoField label="Foto utama" photo={draft.mainImage} busy={busy} invalid={submitted} onAlt={value => update(c => { c.mainImage.alt = value; })} onUpload={file => upload(file, (c, photo) => { c.mainImage = { ...photo, alt: c.mainImage.alt || photo.alt }; })} />
              <TextField label="Label visi" value={draft.labels.vision} max={160} invalid={submitted} onChange={value => update(c => { c.labels.vision = value; })} />
              <TextField label="Visi" value={draft.vision} multiline max={1000} invalid={submitted} onChange={value => update(c => { c.vision = value; })} />
              <TextField label="Label misi" value={draft.labels.mission} max={160} invalid={submitted} onChange={value => update(c => { c.labels.mission = value; })} />
              {strings(draft.missions, "Misi", c => c.missions, 10, 400)}
            </section>
            <section className={`${PANEL} space-y-5 p-5`} aria-labelledby="profile-activities-edit"><h2 id="profile-activities-edit" tabIndex={-1} className="scroll-mt-24 text-lg font-semibold text-genbi-ink">Kegiatan & kutipan</h2>
              <TextField label="Judul bagian kegiatan" value={draft.labels.activities} max={160} invalid={submitted} onChange={value => update(c => { c.labels.activities = value; })} />
              {draft.highlights.map((item, index) => <div key={index} className="space-y-3 rounded-thumb border border-genbi-line p-4"><TextField label={`Judul kegiatan ${index + 1}`} value={item.title} max={160} invalid={submitted} onChange={value => update(c => { c.highlights[index].title = value; })} /><TextField label={`Ringkasan kegiatan ${index + 1}`} value={item.summary} multiline max={1200} invalid={submitted} onChange={value => update(c => { c.highlights[index].summary = value; })} /><OrderButtons label={`kegiatan ${index + 1}`} index={index} length={draft.highlights.length} move={direction => update(c => reorder(c.highlights, index, direction))} remove={() => update(c => { c.highlights.splice(index, 1); })} /></div>)}
              <button type="button" className={BTN_SMALL} disabled={draft.highlights.length >= 12} onClick={() => update(c => { c.highlights.push({ title: "", summary: "" }); })}><Plus size={15} aria-hidden /> Tambah kegiatan</button>
              {photos(draft.highlightPhotos, "Foto kegiatan", c => c.highlightPhotos, PROFILE_HIGHLIGHT_PHOTO_MIN)}
              <TextField label="Kutipan" value={draft.quote} multiline max={600} invalid={submitted} onChange={value => update(c => { c.quote = value; })} />
            </section>
            {/*
              Label bagian struktur sebelumnya TIDAK punya input sama sekali
              padahal divalidasi API, jadi tampil di halaman publik tetapi tidak
              bisa diubah dari CMS. Poster/divisi tetap statis sesuai ADR dan
              `docs/cms-profil.md`; hanya labelnya yang dibuka di sini.
            */}
            <section className={`${PANEL} space-y-5 p-5`} aria-labelledby="profile-structure-edit"><h2 id="profile-structure-edit" tabIndex={-1} className="scroll-mt-24 text-lg font-semibold text-genbi-ink">Struktur organisasi</h2>
              <TextField label="Judul bagian struktur" value={draft.labels.structure} max={160} invalid={submitted} onChange={value => update(c => { c.labels.structure = value; })} />
              <TextField label="Keterangan struktur" value={draft.labels.structureDescription} multiline max={400} invalid={submitted} onChange={value => update(c => { c.labels.structureDescription = value; })} />
              <p className="text-xs leading-relaxed text-slate-500">Poster struktur dan judul divisi dikelola di luar CMS (berkas statis), jadi tidak muncul di sini.</p>
            </section>
            <section className={`${PANEL} space-y-5 p-5`} aria-labelledby="profile-story-edit"><h2 id="profile-story-edit" tabIndex={-1} className="scroll-mt-24 text-lg font-semibold text-genbi-ink">Cerita & kolase</h2>
              <TextField label="Judul cerita" value={draft.story.title} max={120} invalid={submitted} onChange={value => update(c => { c.story.title = value; })} />
              {strings(draft.story.paragraphs, "Paragraf cerita", c => c.story.paragraphs, 12, 1500)}
              <p className="text-sm text-slate-500">Sepuluh slot kolase hanya dapat diganti fotonya. Posisi, ukuran, dan jumlahnya tetap.</p>
              {photos(draft.story.photos, "Foto cerita", c => c.story.photos)}
            </section>
            <div className="flex flex-wrap gap-3">
              <button type="submit" className={BTN_PRIMARY}><Save size={17} aria-hidden /> {busy ? "Menyimpan…" : `Simpan Profil ${period}`}</button>
              <button type="button" className={BTN_SECONDARY} disabled={busy || !dirty} onClick={reset}>Buang perubahan</button>
            </div>
          </fieldset>
        </form>
      </aside>
      <section className="min-w-0" aria-label="Pratinjau Profil">
        <div className="mb-2 flex items-center justify-between gap-3"><h2 className="text-sm font-semibold text-slate-900">Pratinjau Profil</h2><span className="text-xs text-slate-400">Tampilan draft · geser horizontal bila perlu</span></div>
        <div className="overflow-x-auto rounded-2xl border border-genbi-line bg-white">
          <div className="min-w-[1280px]" data-profile-preview onClickCapture={event => { if ((event.target as HTMLElement).closest("a")) event.preventDefault(); }}>
            <div className="relative" style={{ transform: "translateZ(0)" }}>
              <div className="min-h-screen bg-white font-sans selection:bg-genbi-haze selection:text-slate-900"><ProfilSections period={period} content={draft} /></div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>;
}
