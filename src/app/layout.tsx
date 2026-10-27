import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pastor Knowledge | Explore teachings",
  description:
    "A thoughtful space to explore a pastor's teachings. The knowledge assistant is coming soon.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
