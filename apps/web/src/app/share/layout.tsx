"use client";

import { AuthProvider } from "@/providers/auth-provider";

export default function ShareLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <AuthProvider>{children}</AuthProvider>;
}
