import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import "@fontsource-variable/inter-tight";
import "./globals.css";
import { brandCss } from "@/lib/brand";
import { getWorkspace } from "@/lib/workspace";

const appName = process.env.NEXT_PUBLIC_APP_NAME ?? "The Digital Elites";

export const metadata: Metadata = {
  title: { default: appName, template: `%s | ${appName}` },
  description: "Projects, clients and time for the whole team, in one place.",
  // An internal tool: keep it out of search engines.
  robots: { index: false, follow: false },
};

/**
 * Applies the brand colour saved in Admin > Settings. The stylesheet already
 * carries the default palette, so the page looks right before this streams in.
 */
async function BrandStyle() {
  let css: string | null = null;
  try {
    css = brandCss((await getWorkspace())?.brandColor);
  } catch {
    // Database not reachable: keep the default palette rather than fail the page.
  }
  return css ? <style>{css}</style> : null;
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full">
        <Suspense fallback={null}>
          <BrandStyle />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
