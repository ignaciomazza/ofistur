import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { canUseWebsite } from "@/services/websites/auth";
import { getWebsiteBackofficeAuth } from "./access";

export const dynamic = "force-dynamic";

export default async function WebsitesLayout({
  children,
}: {
  children: ReactNode;
}) {
  const auth = await getWebsiteBackofficeAuth();
  if (!auth) redirect("/login");
  if (!canUseWebsite(auth)) notFound();
  return children;
}
