// src/app/layout.tsx
import { Poppins } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";
import LayoutWrapper from "@/components/LayoutWrapper";
import { AuthProvider } from "@/context/AuthContext";
import { WEBSITE_PUBLIC_LAYOUT_HEADER } from "@/lib/websites/domains";
import "react-toastify/dist/ReactToastify.css";

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-poppins",
});

export const metadata = {
  title: "Ofistur",
  description: "Sistema de gestión para Agencias de Viaje",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const isPublishedWebsite = (await headers()).has(WEBSITE_PUBLIC_LAYOUT_HEADER);
  return (
    <html lang="es" className={`${poppins.variable}`}>
      <body className="font-sans">
        {isPublishedWebsite ? (
          children
        ) : (
          <AuthProvider>
            <LayoutWrapper>{children}</LayoutWrapper>
          </AuthProvider>
        )}
      </body>
    </html>
  );
}
