import type { Metadata } from "next";
import "./globals.css";
import {ShopShell} from "@/components/shop/shell";

export const metadata: Metadata = {
  title: "Petal & Stem | Flower Shop",
  description: "Fresh flowers, handcrafted bouquets, garlands, plants and gifts. Local flower shop.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-IN">
      <body><ShopShell>{children}</ShopShell></body>
    </html>
  );
}
