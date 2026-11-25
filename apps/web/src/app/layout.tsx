import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AnimateUIProvider } from "@animate-ui/react/provider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Agent Control Center",
  description: "Scaffold for the Agent Control Center dashboard.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        <AnimateUIProvider tempo={1.2}>{children}</AnimateUIProvider>
      </body>
    </html>
  );
}
