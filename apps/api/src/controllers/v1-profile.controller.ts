import { Request, Response } from 'express';
import { sendSuccess } from '../middlewares/request-context.middleware';
import {
  listProfilePeriods,
  readProfileContent,
  saveProfileContent,
  stageProfileMedia,
} from '../services/profile-content.service';

/**
 * Konten halaman Profil tingkat Korwil, per periode.
 *
 * Baca publik, tulis hanya admin global. Slug periode memakai bentuk URL
 * (`2025-2026`); label yang dikembalikan selalu bentuk tampil (`2025/2026`).
 * Periode yang belum punya konten menjawab `content: null`, bukan salinan
 * periode lain.
 */

export const getProfilePeriods = async (_req: Request, res: Response) =>
  sendSuccess(res, await listProfilePeriods());

export const getProfileContent = async (req: Request, res: Response) =>
  sendSuccess(res, await readProfileContent(req.params.slug));

export const putProfileContent = async (req: Request, res: Response) =>
  sendSuccess(res, await saveProfileContent(req.params.slug, req.body));

export const postProfileMedia = async (req: Request, res: Response) =>
  sendSuccess(res, await stageProfileMedia(req.params.slug, req.file, req.body?.alt));
