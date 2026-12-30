"use client";

import { AuthProvider } from "@/providers/auth-provider";

export default function RemixLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <AuthProvider>{children}</AuthProvider>;
}
