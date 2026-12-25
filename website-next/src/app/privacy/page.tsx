import type { Metadata } from "next";
import Link from "next/link";
import { LegalShell } from "@/components/ui/LegalShell";
import { SITE } from "@/lib/site";

export const metadata: Metadata = { title: "Privacy policy", description: "How 9jaRide Pro uses your information: one policy for riders and one for drivers.", alternates: { canonical: "/privacy/" } };

export default function Privacy() {
  return (
    <LegalShell title="Privacy policy">
      <p>9JARIDE PRO LIMITED (RC 9453530) runs two apps, and each has its own privacy policy. Choose the one that matches how you use 9jaRide Pro.</p>
      <ul>
        <li><Link href="/privacy/rider/"><b>9jaRide rider app privacy policy</b></Link>: for people who book rides.</li>
        <li><Link href="/privacy/driver/"><b>9jaRide Pro Driver app privacy policy</b></Link>: for drivers (we call them Captains), people who apply to drive, and drivers of business vehicles.</li>
      </ul>
      <p>The agreement for using the apps is in our <Link href="/terms/"><b>Terms of use</b></Link>.</p>
      <p>Questions about your information: <a href={`mailto:${SITE.email}`}>{SITE.email}</a>.</p>
    </LegalShell>
  );
}
