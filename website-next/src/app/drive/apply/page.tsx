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
      {/* Before the page script runs: if this tab already has a sign-in, hide the sign-up card (the script shows "loading" instead), so a returning driver never sees a sign-up form flash by. */}
      <script dangerouslySetInnerHTML={{ __html: `try{if(sessionStorage.getItem("9jaride.apply.session")||localStorage.getItem("9jaride.apply.signedin"))document.documentElement.setAttribute("data-signed-in","1")}catch(e){}` }} />
      <main id="main" className="min-h-[calc(100vh-61px)]">
        <ApplyFlow />
      </main>
    </>
  );
}
