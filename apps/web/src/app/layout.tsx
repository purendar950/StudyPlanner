import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { PwaClient } from "@/components/PwaClient";

export const metadata: Metadata = {
  title: "StudyPlanner — Online Mock Tests, PYQs & Rank Analytics",
  description:
    "Practice SSC & Railway mock tests with EDIQUITY and TCS CBT interfaces, bilingual solutions, saved questions, and all-India rank analytics.",
  applicationName: "StudyPlanner",
  appleWebApp: {
    capable: true,
    title: "StudyPlanner",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0f1e",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('sp_theme');if(t!=='light'){t='dark';}if(t==='dark')document.documentElement.classList.add('dark-mode');}catch(e){document.documentElement.classList.add('dark-mode');}})();`,
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `window.MathJax={tex:{inlineMath:[['\\\\(','\\\\)'],['$','$']],displayMath:[['\\\\[','\\\\]'],['$$','$$']]},options:{skipHtmlTags:['script','noscript','style','textarea','pre']}};`,
          }}
        />
      </head>
      <body style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
        <PwaClient />
        <Navbar />
        <main style={{ flex: 1 }}>{children}</main>
        <Footer />
        <Script
          src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
