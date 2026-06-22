import type { Metadata, Viewport } from "next";
import { Space_Grotesk, JetBrains_Mono, Inter } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const display = Space_Grotesk({ subsets: ["latin"], variable: "--font-display", weight: ["500", "600", "700"], display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", weight: ["400", "500", "700"], display: "swap" });
const body = Inter({ subsets: ["latin"], variable: "--font-body", display: "swap" });

const DESCRIPTION =
  "An inspection instrument you talk to. Show it an image, say what good looks like, and it locates and explains every defect — then learns your corrections and trains its own detector. No setup.";

export const metadata: Metadata = {
  metadataBase: new URL("https://specto-sage.vercel.app"),
  title: "Specto — point it at anything, see what's wrong",
  description: DESCRIPTION,
  applicationName: "Specto",
  keywords: ["visual inspection", "anomaly detection", "defect detection", "quality control", "computer vision"],
  openGraph: {
    title: "Specto — point it at anything, see what's wrong",
    description: DESCRIPTION,
    url: "/",
    siteName: "Specto",
    type: "website",
  },
  twitter: { card: "summary_large_image", title: "Specto", description: DESCRIPTION },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#070A11",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${display.variable} ${mono.variable} ${body.variable} min-h-screen bg-bench antialiased flex flex-col`}>
        <div className="flex-1">{children}</div>
        <footer className="border-t border-white/5">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-5 py-5">
            <span className="readout">Specto · optical inspection</span>
            <nav className="flex items-center gap-4 text-[11px] text-neutral-500">
              <Link href="/privacy" className="hover:text-neutral-300">Privacy</Link>
              <Link href="/terms" className="hover:text-neutral-300">Terms</Link>
              <span className="text-neutral-700">Your images are yours — delete everything anytime.</span>
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
