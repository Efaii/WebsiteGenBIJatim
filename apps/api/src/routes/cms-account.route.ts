/*
 * Rute pengelolaan akun operator CMS dan pengiriman kredensialnya.
 *
 * Hanya Admin Global. Prefix ini TIDAK tercakup pencocokan literal
 * `cmsSensitiveMutationGuard`, sehingga router memasang guard Origin/JSON dan
 * `private, no-store` sendiri. Bila menambah prefix sensitif baru, daftarkan
 * juga di `SENSITIVE_MUTATION_PREFIXES` — kelalaian di sana membuat penulisan
 * tidak terlindungi tanpa error apa pun.
 */import { Router } from "express";
import { CmsRole } from "@prisma/client";
import { asyncHandler } from "../middlewares/asyncHandler";
import {
  requireCmsRole,
  requireCmsSession,
} from "../middlewares/cms-session.middleware";
import { cmsSensitiveMutationGuard } from "../middlewares/cms-sensitive-mutation.middleware";
import {
  createCmsAccount,
  finishCmsCredentialDisclosure,
  getCmsCredentialDelivery,
  listCmsAccounts,
  openCmsCredentialDisclosure,
  resetCmsAccountPassword,
  updateCmsAccountStatus,
} from "../controllers/cms-account.controller";

/*
 * Pengelolaan akun hanya untuk ADMIN_GLOBAL dan selalu `private, no-store`
 * (termasuk respons kesalahan) karena permukaannya menyentuh kredensial.
 *
 * PENAMPILAN kredensial adalah pengecualian yang disengaja: kontraknya adalah
 * kredensial hasil persetujuan pengajuan diserahkan oleh Sekretaris umum
 * PENGAJU, bukan oleh Admin yang menyetujui. Selama seluruh prefix ini dijaga
 * ADMIN_GLOBAL, pengaju yang justru ditawari dialog penampilan selalu ditolak
 * 403 oleh penjaga peran — sebelum logika penerima sempat berjalan. Karena itu
 * tiga route penampilan dipasang lebih dulu dengan penjaga peran yang lebih
 * luas, dan izin sebenarnya tetap ditentukan PER DELIVERY
 * (`recipientAccountId`/`createdByAccountId` di `decideDisclosure`), bukan oleh
 * peran saja. Peran yang dapat menjadi penerima hanya dua: Admin Global (pembuat
 * langsung) dan Sekretaris umum (pengaju pembuatan maupun reset).
 *
 * Guard `cmsSensitiveMutationGuard` menolak Origin asing pada penulisan akun
 * dan penampilan kredensial; `Origin` yang tidak ada tetap diterima untuk klien
 * API non-browser yang sah. CORS saja bukan proteksi CSRF.
 */
const router = Router();

router.use(cmsSensitiveMutationGuard);
router.use(requireCmsSession);

/* Penampilan sekali-tampil: warning di UI, lalu buka/selesai/status. */
const credentialRecipients = requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM);

router.get("/credentials/:id", credentialRecipients, asyncHandler(getCmsCredentialDelivery));
router.post("/credentials/:id/open", credentialRecipients, asyncHandler(openCmsCredentialDisclosure));
router.post("/credentials/:id/finish", credentialRecipients, asyncHandler(finishCmsCredentialDisclosure));

/* Sisanya — termasuk daftar, pembuatan, reset, dan status akun — Admin Global. */
router.use(requireCmsRole(CmsRole.ADMIN_GLOBAL));

router.get("/", asyncHandler(listCmsAccounts));
router.post("/", asyncHandler(createCmsAccount));
router.post("/:id/reset-password", asyncHandler(resetCmsAccountPassword));
router.post("/:id/status", asyncHandler(updateCmsAccountStatus));

export default router;
