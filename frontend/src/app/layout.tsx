import type { Metadata, Viewport } from "next";

import { AnalyticsTracker } from "@/components/analytics-tracker";
import { Providers, themeScript } from "@/components/providers";

import "./globals.css";

export const metadata: Metadata = {
  title: { default: "NexusAI", template: "%s · NexusAI" },
  description:
    "Ask your engineering documentation, investigate incidents with evidence, and connect GitHub repositories.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#101418" },
    { media: "(prefers-color-scheme: light)", color: "#f6f7f9" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        {/* Some browser extensions rewrite inline scripts before React hydrates; the theme script has
            already run by then, so a mismatch here is expected and harmless. */}
        <script suppressHydrationWarning dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <Providers>{children}</Providers>
        <AnalyticsTracker />
      </body>
    </html>
  );
}
