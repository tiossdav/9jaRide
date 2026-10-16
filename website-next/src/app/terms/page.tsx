import type { Metadata } from "next";
import { Draft, LegalShell, Todo } from "@/components/ui/LegalShell";
import { SITE } from "@/lib/site";

export const metadata: Metadata = { title: "Terms of use", description: "The terms for using the 9jaRide rider and driver apps.", alternates: { canonical: "/terms/" } };

export default function Terms() {
  return (
    <LegalShell title="Terms of use">
      <Draft>
        <b>Draft.</b> A plain-language starting point written from how the apps work. It is not legal advice. Have a Nigerian lawyer review and complete it, and fill in the highlighted details, before you rely on it.
      </Draft>
      <p>
        These terms cover the 9jaRide Pro rider and driver apps, run by <Todo>company legal name</Todo>. By creating an account you agree to them.
      </p>

      <h2>Your account</h2>
      <p>Give true details and keep your phone and sign-in codes private. You are responsible for what happens on your account. We may suspend an account that breaks these terms or puts others at risk.</p>

      <h2>Riders</h2>
      <ul>
        <li>The fare you see before booking is an estimate. The final fare is worked out from the trip actually driven and shown on your receipt.</li>
        <li>Pay your driver in cash or from your wallet, as you chose when booking. Promo codes follow their own rules.</li>
        <li>You can cancel before the trip starts. <Todo>State any cancellation fee, or that there is none.</Todo></li>
        <li>Treat drivers and their cars with respect. Do not carry anything unlawful.</li>
      </ul>

      <h2>Drivers</h2>
      <ul>
        <li>Drivers are independent. You must hold a valid licence, insurance and the documents we ask for, and we may inspect your vehicle.</li>
        <li>9jaRide Pro keeps a service charge from each fare. <Todo>State the service charge and how it is shown to drivers.</Todo> Where a vehicle is provided by a business or an owner, the agreed share goes toward it.</li>
        <li>Drive safely and follow the law. Do not take a trip while impaired or tired.</li>
        <li>Frequently declining, ignoring or cancelling trips can reduce how many you are offered.</li>
      </ul>

      <h2>Safety</h2>
      <p>Use the SOS button in an emergency, and call 112 where you can. We may share trip and location details with the authorities when the law requires it.</p>

      <h2>Payments</h2>
      <p>Wallet top-ups are processed by our payment partner. <Todo>State refund rules and how driver payouts are made.</Todo></p>

      <h2>Our responsibility</h2>
      <p><Todo>A lawyer should write this section: what we do and do not promise, limits on liability, insurance, and how disputes are settled under Nigerian law.</Todo></p>

      <h2>Changes and contact</h2>
      <p>
        We may update these terms and will tell you in the app. Questions: <a href={`mailto:${SITE.email}`}>{SITE.email}</a>.
      </p>
      <p className="text-sm text-quiet">Last updated: <Todo>date</Todo></p>
    </LegalShell>
  );
}
