import ProtectedRoute from "@/components/ProtectedRoute";
import { WebsiteEditor } from "@/components/websites/WebsiteEditor";

export default function WebsitesPage() {
  return (
    <ProtectedRoute>
      <WebsiteEditor />
    </ProtectedRoute>
  );
}
