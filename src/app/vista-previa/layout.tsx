import type { Metadata } from "next";
import type { ReactNode } from "react";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Vista previa privada",
  description: "Vista previa de un sitio en preparación.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function PreviewLayout({ children }: { children: ReactNode }) {
  return children;
}
