import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Appalti Review — Lombardia 2024 Procurement Integrity Triage",
  description:
    "Auditable public-procurement integrity triage workbench over full-year 2024 Lombardia non-health ANAC BDNCP open data (CC BY-SA 4.0).",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false, noimageindex: true },
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
