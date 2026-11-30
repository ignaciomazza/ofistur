import { notFound } from "next/navigation";
import ProtectedRoute from "@/components/ProtectedRoute";
import { WebsiteDomainPanel } from "@/components/websites/WebsiteDomainPanel";
import { canPublishWebsite, canUseWebsite } from "@/services/websites/auth";
import { getWebsiteBackofficeAuth } from "../access";

export default async function WebsiteDomainPage() {
  const auth = await getWebsiteBackofficeAuth();
  if (!auth || !canUseWebsite(auth) || !canPublishWebsite(auth.role))
    notFound();
  return (
    <ProtectedRoute>
      <WebsiteDomainPanel />
    </ProtectedRoute>
  );
}
