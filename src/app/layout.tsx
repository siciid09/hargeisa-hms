import type { Metadata } from "next";
import "./globals.css";
import "./modules.css";
import "./dashboard.css";
import "./module-route.css";
import "./hospital-shell.css";
import "./audit.css";
import "./login.css";
import "./hms-design-system.css";
import "./ui-modern.css";
import "./ds.css";
import "./signin.css";
import { Public_Sans } from "next/font/google";

// Design system typeface (backlog 2026-11-22c item 4): used by pages on the .ds design system.
const publicSans = Public_Sans({ subsets: ["latin"], variable: "--font-ds", display: "swap" });

export const metadata: Metadata = {
  title: "Hargeisa Group Hospital | Management Workspace",
  description: "A secure workspace for hospital management and operations.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`h-full antialiased ${publicSans.variable}`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
