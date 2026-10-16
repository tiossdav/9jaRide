import type { Metadata } from "next";
import { ApplyFlow, ApplyHeader } from "@/components/apply/ApplyFlow";

export const metadata: Metadata = {
  title: "Apply to drive",
  description: "Apply to drive with 9jaRide Pro. Create your account, tell us about you and your vehicle, and send your documents. About ten minutes.",
  alternates: { canonical: "/drive/apply/" },
};

export default function ApplyPage() {
  return (
    <>
      <ApplyHeader />
      <main id="main" className="min-h-[calc(100vh-61px)]">
        <ApplyFlow />
      </main>
    </>
  );
}
