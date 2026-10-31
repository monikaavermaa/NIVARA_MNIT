import { Suspense } from "react";
import { AuthForm } from "@/components/onboarding";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Suspense><AuthForm mode="signup" /></Suspense>;
}