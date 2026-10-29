import type { Metadata } from "next";
import { THEME_BOOTSTRAP_SCRIPT } from "../lib/theme.mjs";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pastor Knowledge | Teachings, thoughtfully explored",
  description:
    "Explore the teachings of Pastor Oladosu Kehinde with thoughtful, source-grounded answers and clear citations.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
      </head>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
