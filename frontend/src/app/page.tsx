"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { LoadingState } from "@/components/FeedbackStates";

export default function HomePage() {
  const router = useRouter();
  const { isReady, isAuthenticated, context } = useAuth();

  useEffect(() => {
    if (!isReady) return;
    if (!isAuthenticated) {
      router.replace("/login");
      return;
    }
    const role = context?.role;
    if (role === "reception") router.replace("/reception");
    else if (role === "doctor") router.replace("/opd");
    else if (role === "pharmacist") router.replace("/pharmacy");
    else if (role === "lab_tech") router.replace("/lab");
    else if (role === "billing") router.replace("/billing");
    else if (role === "nurse") router.replace("/ipd");
    else router.replace("/dashboard");
  }, [isReady, isAuthenticated, context?.role, router]);

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <LoadingState label="Initializing clinic session..." />
    </div>
  );
}
