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

export const metadata: Metadata = {
  title: "Hargeisa Group Hospital | Management Workspace",
  description: "A secure workspace for hospital management and operations.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
