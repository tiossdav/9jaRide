import type { Metadata } from "next";
import { Draft, LegalShell, Todo } from "@/components/ui/LegalShell";
import { SITE } from "@/lib/site";

export const metadata: Metadata = { title: "Privacy", description: "What 9jaRide collects, why, and the choices you have.", alternates: { canonical: "/privacy/" } };

export default function Privacy() {
  return (
    <LegalShell title="Privacy">
      <Draft>
        <b>Draft.</b> This is a plain-language starting point written from what the apps do. Have a Nigerian lawyer review it, and fill in the highlighted details, before you rely on it or submit the apps to an app store.
      </Draft>
      <p>
        9jaRide Pro (<Todo>company legal name</Todo>, <Todo>registered address</Todo>) runs the 9jaRide Pro rider and driver apps. This page explains what we collect and why.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li><b>Everyone:</b> your name and phone number, and the trips you take or drive (pickup, destination, time, distance, fare, payment method, ratings and comments).</li>
        <li><b>Location:</b> your position when you book, and a driver&rsquo;s live position while online and on a trip, so riders can follow their car and we can match nearby drivers. A rider&rsquo;s position is used to set the pickup.</li>
        <li><b>Messages and calls:</b> the chat messages between a rider and driver during a trip. Calls use your phone&rsquo;s own dialler.</li>
        <li><b>Drivers:</b> email address, date of birth, home address, NIN, LASDRI number, driver&rsquo;s licence details, next of kin, vehicle details, and the photos you send (face, licence, LASDRI card, vehicle).</li>
        <li><b>Safety:</b> if you press SOS, your live location and trip details are sent to our safety team.</li>
        <li><b>Money:</b> wallet balance and history. Card payments are handled by our payment partner, Paystack; we do not store your card number.</li>
        <li><b>Your phone:</b> a notification token so we can send trip alerts.</li>
      </ul>

      <h2>Why we use it</h2>
      <p>To run trips and match drivers, to work out and show fares and receipts, to keep riders and drivers safe, to verify drivers, to pay drivers, to answer support requests, and to prevent fraud and misuse.</p>

      <h2>Who sees it</h2>
      <ul>
        <li>The rider and driver on a trip see each other&rsquo;s first name, the car and plate, and the trip route. A driver is given the rider&rsquo;s number for the length of the trip only, so the phone&rsquo;s dialler can call it.</li>
        <li>Our staff see what they need to run the service, support you and handle safety alerts. Access is recorded. Our support and admin team can see where drivers are during trips, and the route a trip took afterwards; each look is logged.</li>
        <li>Service providers who help us run the apps (for example hosting, maps, notifications, text messages and payments). <Todo>List the providers you use.</Todo></li>
        <li>The authorities, when the law requires it.</li>
      </ul>

      <h2>How long we keep it</h2>
      <p>
        <b>Driver location:</b> the position readings a driver&rsquo;s phone sends during a trip are deleted after 7 days. We keep the route of a trip for longer only if our checks flagged it, an SOS was raised on it, or our team set it aside to look into a complaint or dispute.
      </p>
      <p><Todo>State your retention periods for everything else, for example trip and payment records for the period the law requires, and deleted accounts removed after a set time.</Todo></p>

      <h2>Your choices</h2>
      <p>
        You can ask to see, correct or delete your information, or delete your account, by emailing <a href={`mailto:${SITE.email}`}>{SITE.email}</a>. Some records, such as completed trips and payments, we may need to keep. You can turn off location in your phone settings, but the apps cannot book or take trips without it.
      </p>

      <h2>Contact</h2>
      <p><a href={`mailto:${SITE.email}`}>{SITE.email}</a></p>
      <p className="text-sm text-quiet">Last updated: <Todo>date</Todo></p>
    </LegalShell>
  );
}
