import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Specto — inspect anything, instantly",
  description: "Upload any image — a part, panel, package, produce, or damage claim — describe what good looks like, and get problems localized and explained. No training, no setup.",
};

export const viewport: Viewport = {
  themeColor: "#0a0a0b",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-grid antialiased">{children}</body>
    </html>
  );
}
