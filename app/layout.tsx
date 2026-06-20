import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Specto — visual QC you talk to",
  description: "Zero-shot defect detection. Upload an image, describe what good looks like, get defects localized and explained. No training.",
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
