import ProtectedRoute from "@/components/ProtectedRoute";
import { WebsitePackages } from "@/components/websites/WebsitePackages";
export default function WebsitePackagesPage() {
  return (
    <ProtectedRoute>
      <WebsitePackages />
    </ProtectedRoute>
  );
}
