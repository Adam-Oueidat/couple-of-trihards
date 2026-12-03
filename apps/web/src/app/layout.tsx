import type { Metadata } from "next";
import { Geist, Geist_Mono, Saira_Condensed } from "next/font/google";
import "./globals.css";
import { InlineScript } from "@/components/InlineScript";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Condensed, technical display face — used for the wordmark, the form
// verdict, big numerics, and section eyebrows. Reads like an
// instrument-panel readout, which suits a training cockpit.
const sairaCondensed = Saira_Condensed({
  variable: "--font-display",
  weight: ["500", "600", "700"],
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TriLog",
  description: "Triathlon training dashboard powered by Strava",
};

// Runs synchronously while the HTML is parsed, before first paint and before
// React hydrates, so the chosen palette is on <html> from the first frame.
// Rendered through InlineScript so the client render doesn't emit a <script>.
const themeInit = `(function(){try{var t=localStorage.getItem('theme');var d=t==='dark'||((!t||t==='system')&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(d)document.documentElement.classList.add('dark');}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${sairaCondensed.variable} h-full antialiased`}
    >
      <head>
        <InlineScript html={themeInit} />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
