"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function InboxRefresh() {
  const router = useRouter();
  useEffect(() => {
    const interval = setInterval(() => router.refresh(), 8000);
    return () => clearInterval(interval);
  }, [router]);
  return null;
}