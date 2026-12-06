import type { Metadata } from "next";
import { JetBrains_Mono, Lexend, Source_Sans_3 } from "next/font/google";
import "./globals.css";

const heading = Lexend({ subsets: ["latin"], variable: "--font-heading", display: "swap" });
const body = Source_Sans_3({ subsets: ["latin", "latin-ext"], variable: "--font-body", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Prompt Gateway",
  description: "Session-Aware Prompt Gateway: keeps corporate and personal data out of third-party chatbots.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${heading.variable} ${body.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
