import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BugBounty: explainable code review",
  description: "Beginner-friendly code review with explained findings.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
