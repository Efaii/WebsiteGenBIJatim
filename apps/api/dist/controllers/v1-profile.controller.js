"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.postProfileMedia = exports.putProfileContent = exports.getProfileContent = exports.getProfilePeriods = void 0;
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const profile_content_service_1 = require("../services/profile-content.service");
/**
 * Konten halaman Profil tingkat Korwil, per periode.
 *
 * Baca publik, tulis hanya admin global. Slug periode memakai bentuk URL
 * (`2025-2026`); label yang dikembalikan selalu bentuk tampil (`2025/2026`).
 * Periode yang belum punya konten menjawab `content: null`, bukan salinan
 * periode lain.
 */
const getProfilePeriods = async (_req, res) => (0, request_context_middleware_1.sendSuccess)(res, await (0, profile_content_service_1.listProfilePeriods)());
exports.getProfilePeriods = getProfilePeriods;
const getProfileContent = async (req, res) => (0, request_context_middleware_1.sendSuccess)(res, await (0, profile_content_service_1.readProfileContent)(req.params.slug));
exports.getProfileContent = getProfileContent;
const putProfileContent = async (req, res) => (0, request_context_middleware_1.sendSuccess)(res, await (0, profile_content_service_1.saveProfileContent)(req.params.slug, req.body));
exports.putProfileContent = putProfileContent;
const postProfileMedia = async (req, res) => (0, request_context_middleware_1.sendSuccess)(res, await (0, profile_content_service_1.stageProfileMedia)(req.params.slug, req.file, req.body?.alt));
exports.postProfileMedia = postProfileMedia;
