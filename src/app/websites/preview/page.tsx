import ProtectedRoute from "@/components/ProtectedRoute";
import { WebsitePreview } from "@/components/websites/WebsitePreview";

export default function WebsitePreviewPage() {
  return (
    <ProtectedRoute>
      <WebsitePreview />
    </ProtectedRoute>
  );
}
