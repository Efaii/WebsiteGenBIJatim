import type { Metadata } from "next";
import { connection } from "next/server";
import {
  getCommissariatBySlug,
  getCommissariatAwardees,
  getCommissariatStructure,
} from "@/lib/services/commissariat.service";
import { getPublicPeriods, periodFromSlug } from "@/lib/services/period.service";
import CommissariatDetail from "./CommissariatDetail";
import { notFound } from "next/navigation";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  await connection();
  const { slug } = await params;
  const data = await getCommissariatBySlug(slug);
  if (!data) {
    return {
      title: "Komisariat Tidak Ditemukan - GenBI Jatim",
      robots: { index: false, follow: false },
    };
  }
  return {
    title: `${data.name} - GenBI Jatim`,
    description: data.description,
  };
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ periode?: string; tab?: string }>;
}) {
  await connection();
  const { slug } = await params;
  const { periode, tab } = await searchParams;

  const content = tab === "proker" ? "program" : "awardee";
  const { periods, defaultPeriod } = await getPublicPeriods(content, slug);
  const registered = periode ? (await getPublicPeriods()).periods : periods;
  const period = (periode && periodFromSlug(periode, registered)) || defaultPeriod || "";
  const commissariat = await getCommissariatBySlug(slug, period || undefined);
  if (!commissariat) notFound();
  // No eligible period means an honest empty list, never all historical programs.
  if (!period) commissariat.proker = [];

  const [structure, awardees] = await Promise.all([
    period ? getCommissariatStructure(slug, period) : Promise.resolve(null),
    period ? getCommissariatAwardees(slug, period) : Promise.resolve([]),
  ]);

  return (
    <CommissariatDetail
      data={commissariat}
      periods={periods}
      period={period}
      structure={structure}
      awardees={awardees}
      initialTab={tab}
    />
  );
}
