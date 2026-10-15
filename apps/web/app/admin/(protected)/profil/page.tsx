import { getCmsPageSession } from "@/lib/cms-guard";
import { getProfileAvailability, getProfileDetail } from "@/lib/services/profile-content.service";
import { AdminForbiddenPanel } from "../AdminForbiddenPanel";
import { ProfileEditor } from "./ProfileEditor";

export const metadata = { title: "Profil" };

export default async function CmsProfilPage() {
  const session = await getCmsPageSession();
  if (session.role !== "ADMIN_GLOBAL") return <AdminForbiddenPanel session={session} />;
  const availability = await getProfileAvailability();
  const period = availability.latestPeriod ?? availability.periods[0];
  if (!period) return <p role="alert">Belum ada periode yang dapat dikelola.</p>;
  const detail = await getProfileDetail(period);
  return <ProfileEditor periods={availability.periods} initialPeriod={period} initialContent={detail.content} />;
}
