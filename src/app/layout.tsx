import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Griphook",
  description: "A desktop tool for managing Azure Key Vault secrets",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
