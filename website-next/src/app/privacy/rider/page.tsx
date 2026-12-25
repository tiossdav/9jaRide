import type { Metadata } from "next";
import Link from "next/link";
import { Draft, LegalShell, LegalTable } from "@/components/ui/LegalShell";
import { SITE } from "@/lib/site";

export const metadata: Metadata = { title: "9jaRide rider app privacy policy", description: "What the 9jaRide rider app collects, why, who sees it, how long we keep it and how you can control it.", alternates: { canonical: "/privacy/rider/" } };

export default function RiderPrivacy() {
  return (
    <LegalShell title="9jaRide rider app privacy policy">
      <Draft>Draft for legal review. Fill in the highlighted details and have a Nigerian lawyer review it before the apps go to a store.</Draft>
      <p>This policy explains what 9jaRide Pro collects when you ride with the 9jaRide app, why, who sees it, how long we keep it and how you can control it. Drivers have their own policy: the <Link href="/privacy/driver/">9jaRide Pro Driver privacy policy</Link>.</p>

      <h2>Who we are</h2>
      <p>9JARIDE PRO LIMITED (“9jaRide Pro”, “we”, “us”), 9, Fadeyi Aladura, Balogun Bus Stop, Ikeja, Lagos, Nigeria, RC 9453530, runs the <b>9jaRide</b> rider app and the <b>9jaRide Pro Driver</b> app on Android and iPhone, and the website 9jaridepro.com. We are the data controller for the information described here.</p>
      <p>The apps are built and run for us with technology provided by Rehoboth Technology &amp; Inventions Limited.</p>
      <p>This policy covers everyone who uses the 9jaRide rider app or contacts our support team as a rider.</p>
      <p>Data protection contact: Victor Taiwo, <a href={`mailto:${SITE.email}`}>{SITE.email}</a>.</p>

      <h2>What we collect</h2>
      <p>We collect only what we need to run your trips, take payment and keep you safe.</p>
      <LegalTable head={["Information", "When", "Where it comes from"]} rows={[
        ["Name and phone number", "Always", "You, when you sign up"],
        ["Email address", "Optional", "You"],
        ["Profile photo", "Optional", "Your camera or gallery"],
        ["Trip details: pickup, destination, any changed destination, stopovers, route, time, distance, fare, payment method, ratings and comments", "Every trip", "The app, during each trip"],
        ["Scheduled rides: pickup, destination and time", "When you schedule one", "You"],
        [<>Location (see <b>Location and route tracking</b>)</>, "When booking and during a trip", "Your phone’s GPS"],
        [<>Your voice, if you speak during a recorded trip (see <b>Trip audio recording</b>)</>, "During a trip", "The driver’s phone microphone"],
        ["Chat messages with your driver", "When you chat", "You"],
        ["SOS alerts: your live location and trip details", "If you press SOS", "You"],
        ["Wallet balance, top-ups and transactions", "When you use the wallet", "The app and Paystack"],
        ["Home address", "Only if we ask and you agree; you can withdraw it", "You"],
        ["Referral and promo codes you use", "When you use one", "You"],
        ["Support requests and problem reports", "When you contact us", "You"],
        ["Device notification token, app version, crash reports", "Always", "Your phone"],
      ]} />
      <p><b>We do not collect or store your card number.</b> Card payments are made on Paystack’s own secure page inside the app.</p>
      <p><b>We do not read your contacts, photos (other than the ones you choose to send), or other apps.</b></p>

      <h2>Trip audio recording</h2>
      <p>To keep riders and drivers safe, we record the <b>audio only</b> of each trip. Nothing is filmed.</p>
      <ul>
        <li><b>When:</b> from the moment the trip begins until the trip ends. Nothing is recorded before or after, including while your driver waits at the pickup point.</li>
        <li><b>Whose phone:</b> the driver’s phone records. <b>Your phone does not record anything.</b></li>
        <li><b>You are told:</b> your trip screen says the trip is being recorded (audio only).</li>
        <li><b>What it is used for:</b> only to look into safety and security incidents, complaints and disputes about a trip. We do not use recordings for advertising, and we do not sell them.</li>
        <li><b>Who can listen:</b> only authorised 9jaRide Pro administrators. Every time one listens or downloads a recording, it is written in an access log that cannot be edited. Your driver cannot play the recording.</li>
        <li><b>How it is kept:</b> encrypted, in private storage.</li>
        <li><b>How long:</b> deleted automatically after <b>30 days</b>, unless it is tied to a reported incident. Then it is kept until the matter is closed, or longer if the law or the police require it.</li>
      </ul>
      <p>If you have a safety concern about a trip, report it in the app as soon as you can so the recording is kept.</p>

      <h2>Location and route tracking</h2>
      <p>Ride-hailing does not work without location. This is how the rider app uses it.</p>
      <ul>
        <li><b>Your location:</b> we use it when the app is open, to set your pickup and show cars nearby. The rider app does not track you in the background when you are not booking or riding.</li>
        <li><b>During a trip:</b> the car’s position is tracked by the driver’s phone so you can follow it on the map, and the route driven is recorded. The final fare is worked out from the distance and time actually driven.</li>
        <li><b>Live map and trip sharing:</b> to show the car moving on your map, trip progress passes through Google’s Fleet Engine service. If you share your trip with someone you trust, they can follow it until the trip ends.</li>
        <li><b>Route records:</b> the detailed GPS trail of a trip is kept for <b>7 days</b>, then deleted. It is kept longer only if the trip was flagged for review, had an SOS, or is part of a complaint or dispute. Your trip history (pickup, destination, distance, fare) stays in your account.</li>
        <li><b>Who sees it:</b> your driver sees your pickup and destination. Our support and safety team can see a trip’s route; each look is logged.</li>
      </ul>
      <p>You can turn location off in your phone’s settings at any time, but you will then need to type your pickup address, and the app cannot show nearby cars.</p>

      <h2>Why we use it</h2>
      <p>Under the Nigeria Data Protection Act 2023 we must have a lawful reason for each use.</p>
      <LegalTable head={["What we do", "Our lawful reason"]} rows={[
        ["Match you with a driver, run trips, show fares and receipts, take payments", "To provide the service you signed up for (contract)"],
        ["Track the route and distance of a trip, and work out the fare from it", "To provide the service (contract) and prevent fraud (legitimate interest)"],
        ["Trip audio recording, SOS alerts and investigating incidents", "To protect riders and drivers (vital and legitimate interests)"],
        ["Ask for a home address", "Your consent, which you can withdraw in the app"],
        ["Prevent fraud and keep the platform secure", "Legitimate interest"],
        ["Answer support requests", "To provide the service"],
        ["Keep trip, tax and payment records", "Legal obligation"],
        ["Send trip alerts and service messages", "To provide the service"],
        ["Send offers and promotions", "Your consent; you can opt out at any time"],
      ]} />
      <p>We do not sell your personal information, and we do not use it to show you third-party adverts.</p>

      <h2>Who sees it</h2>
      <ul>
        <li><b>Your driver</b> sees your first name, pickup and destination, and is given your phone number for that trip only, so they can call you through the phone’s own dialler. You see your driver’s name, car and plate number.</li>
        <li><b>Our staff</b> see only what they need for their role: support, safety or finance. Sensitive actions, including every look at a trip recording, are logged.</li>
        <li><b>Companies that help us run the apps</b>, only for that purpose and under contract:</li>
      </ul>
      <LegalTable head={["Provider", "What it does for us"]} rows={[
        ["Paystack", "Card and bank payments, wallet top-ups"],
        ["Termii", "Text messages with sign-in codes"],
        ["Google Maps", "Maps, addresses and routes"],
        ["Google Fleet Engine", "The live map of your trip"],
        ["Firebase (Google)", "Push notifications"],
        ["Neon", "Our database"],
        ["Cloudflare R2", "Encrypted storage for profile photos and trip recordings"],
        ["Hostinger", "Our servers"],
        ["Resend", "Emails"],
        ["Sentry", "Crash and error reports"],
        ["Rehoboth Technology & Inventions Limited", "Builds and maintains the app"],
      ]} />
      <ul>
        <li><b>The authorities</b>, such as the police or a court, when the law requires it or to protect someone’s safety.</li>
        <li><b>A buyer of our business</b>, if 9jaRide Pro is sold or merged; this policy would still apply.</li>
      </ul>
      <p>Some providers store data outside Nigeria. When they do, we make sure the transfer is allowed under the Nigeria Data Protection Act 2023 and that your information stays protected.</p>

      <h2>How long we keep it</h2>
      <LegalTable head={["Information", "How long"]} rows={[
        ["Trip audio recordings", "30 days, then deleted automatically; longer only while tied to a reported incident"],
        ["Detailed GPS trail of a trip", "7 days; longer only if the trip was flagged, had an SOS, or is part of a complaint or dispute"],
        ["Trip history and payment records", <>6 years, as Nigerian tax and accounting law requires</>],
        ["Chat messages with your driver", "30 days; longer only if the trip had an SOS or is held for a complaint or dispute"],
        ["Help-chat messages with our team", "30 days"],
        ["Support requests", "30 days after resolved"],
        ["Home address", "Until you withdraw it or delete your account"],
        ["Profile photo", "Until you remove it or delete your account"],
      ]} />
      <p>When you delete your account, we remove your name, phone number, email, photo and home address. Trip and payment records we must keep are kept without your personal details.</p>

      <h2>Security</h2>
      <ul>
        <li>Information travels between the apps and our servers over encrypted connections.</li>
        <li>Trip recordings, documents and photos are stored encrypted, in private storage that is not open to the public.</li>
        <li>Staff access depends on their role. Every change a staff member makes is written to an activity log that cannot be edited or deleted.</li>
        <li>Anything that moves money or changes prices needs a second person to approve it.</li>
      </ul>
      <p>No system is perfectly secure. If a breach puts your information at risk, we will tell you and the Nigeria Data Protection Commission as the law requires.</p>

      <h2>Your rights and choices</h2>
      <p>Under the Nigeria Data Protection Act 2023 you can:</p>
      <ul>
        <li><b>See</b> the information we hold about you, and get a copy</li>
        <li><b>Correct</b> anything that is wrong (you can edit your details in Account)</li>
        <li><b>Delete</b> your information and your account</li>
        <li><b>Withdraw consent</b>, for example to your home address or to offers, at any time</li>
        <li><b>Object</b> to a use, or ask us to limit it</li>
        <li><b>Complain</b> to the Nigeria Data Protection Commission (<a href="https://ndpc.gov.ng">ndpc.gov.ng</a>)</li>
      </ul>
      <p><b>To delete your account:</b> in the app, open Account, then Personal details, and tap <b>Delete account</b> at the bottom. Or email <a href={`mailto:${SITE.email}`}>{SITE.email}</a> from your registered details. We confirm it is you, then delete your account within 30 days.</p>
      <p>To use any other right, email <a href={`mailto:${SITE.email}`}>{SITE.email}</a>. We reply within 30 days.</p>
      <p><b>Phone settings:</b> you can turn off location, camera, microphone and notifications in your phone’s settings. Without location you need to type your pickup address.</p>

      <h2>Children</h2>
      <p>You must be 18 or older to use 9jaRide Pro. We do not knowingly collect information from children. If you think a child has given us information, contact us and we will delete it.</p>

      <h2>Changes to this policy</h2>
      <p>We will post any change here and update the date below. If a change matters, such as a new use of your information or new recording terms, we will tell you in the app before it applies.</p>

      <h2>Contact</h2>
      <p>9JARIDE PRO LIMITED, 9, Fadeyi Aladura, Balogun Bus Stop, Ikeja, Lagos, Nigeria<br />Email: <a href={`mailto:${SITE.email}`}>{SITE.email}</a></p>
      <p className="text-sm text-quiet">Last updated: 25 December 2026</p>
    </LegalShell>
  );
}
