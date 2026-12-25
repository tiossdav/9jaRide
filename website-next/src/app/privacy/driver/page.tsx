import type { Metadata } from "next";
import Link from "next/link";
import { Draft, LegalShell, LegalTable, Todo } from "@/components/ui/LegalShell";
import { SITE } from "@/lib/site";

export const metadata: Metadata = { title: "9jaRide Pro Driver app privacy policy", description: "What the 9jaRide Pro Driver app collects when you apply to drive and drive with us, why, who sees it, how long we keep it and how you can control it.", alternates: { canonical: "/privacy/driver/" } };

export default function DriverPrivacy() {
  return (
    <LegalShell title="9jaRide Pro Driver app privacy policy">
      <Draft>Draft for legal review. Fill in the highlighted details and have a Nigerian lawyer review it before the apps go to a store.</Draft>
      <p>This policy explains what 9jaRide Pro collects when you apply to drive and drive with the 9jaRide Pro Driver app, why, who sees it, how long we keep it and how you can control it. Riders have their own policy: the <Link href="/privacy/rider/">9jaRide rider app privacy policy</Link>.</p>

      <h2>Who we are</h2>
      <p>9JARIDE PRO LIMITED (“9jaRide Pro”, “we”, “us”), 9, Fadeyi Aladura, Balogun Bus Stop, Ikeja, Lagos, Nigeria, RC 9453530, runs the <b>9jaRide Pro Driver</b> app on Android and iPhone. We are the data controller for the information described here. The app is built and run for us with technology provided by Rehoboth Technology &amp; Inventions Limited.</p>
      <p>This policy covers drivers (we call them Captains), people who apply to drive, and drivers of business vehicles.</p>
      <p>Data protection contact: Victor Taiwo, <a href={`mailto:${SITE.email}`}>{SITE.email}</a>.</p>

      <h2>What we collect</h2>
      <p>We collect what we need to check that you can drive safely and legally, run trips, pay you and keep everyone safe.</p>
      <LegalTable head={["Information", "Why it is needed", "Where it comes from"]} rows={[
        ["Name, phone number, email, date of birth, home address", "Your account and identity", "You"],
        ["NIN", "Identity check, done automatically with our verification partner", "You and QoreID"],
        ["Driver’s licence details and expiry, LASDRI card and number", "To confirm you may drive commercially in Lagos", "You, checked by our staff"],
        ["Photos: your face, licence, LASDRI card, vehicle, insurance and inspection certificates", "Verification by our staff", "Your camera or gallery"],
        ["Vehicle details: make, model, colour, plate, insurance and inspection expiry dates", "To match riders with your car and keep it compliant", "You"],
        [<>How you drive: fully paid car, payment in progress or business car, and its terms (see <b>Your car and how you drive</b>)</>, "To work out what is taken from each trip", "You, and the business that owns the car"],
        ["Next of kin: name and phone number", "Emergencies", "You"],
        ["Bank account for payouts", "To pay you", "You"],
        [<>Location while online and on trips, including in the background (see <b>Location and route tracking</b>)</>, "Trip offers, the rider’s map, fares, safety", "Your phone’s GPS"],
        [<>Trip audio (see <b>Trip audio recording</b>)</>, "Safety investigations", "Your phone’s microphone"],
        ["Trips: pickups, destinations, routes, distances, fares, ratings, cancellations, chats with riders", "To run trips and settle disputes", "The app"],
        ["Earnings, service charge, tax, wallet, payouts, vehicle savings or business repayments", "To pay you correctly and keep accounts", "The app and Paystack"],
        ["Destination Mode: the place you choose to head to", "To offer you only trips going your way", "You"],
        ["Agreements you accept: trip recording, vehicle savings share, and when you accepted", "To show your consent", "The app"],
        ["SOS alerts, support requests and problem reports", "Safety and support", "You"],
        ["Device notification token, app version, crash reports", "To deliver trip offers and fix problems", "Your phone"],
      ]} />
      <p><b>We do not read your contacts, photos (other than the ones you choose to send), or other apps.</b></p>

      <h2>Your car and how you drive</h2>
      <p>When you apply, you choose one of three ways of driving. Your choice decides what extra information we keep and what, if anything, is taken from your trip earnings. The platform service charge and Lagos tax always come out of the fare first; any car share below is taken from what is left.</p>
      <LegalTable head={["", "My car, fully paid", "My car, payment in progress", "Business car"]} rows={[
        [<b key="h">What it means</b>, "You own the car outright", "You are still paying for the car", "The car belongs to a business you drive for"],
        [<b key="h">Taken from each trip</b>, "Nothing beyond the service charge and tax", "The share you choose (0% to 50% of your earnings), set aside as Vehicle Payment Savings", "The agreed share, paid to the business"],
        [<b key="h">Extra information we keep</b>, "None", "The amount still owed on the car, your chosen share, every amount set aside and the balance left, and each time you accepted the agreement", "The business, the vehicle, the agreed share and target, and every repayment made"],
        [<b key="h">When it ends</b>, "Not applicable", "By itself, when the amount owed is paid", "When the agreed target is reached, or the business and you end the arrangement"],
        [<b key="h">Who else sees it</b>, "No one", "Our finance team", <>The business that owns the car (see <b>Who sees it</b>)</>],
      ]} />
      <p>While one arrangement is running, it cannot be switched to another.</p>

      <h3>Your consent to Vehicle Payment Savings</h3>
      <p>If you choose <b>My car, payment in progress</b>:</p>
      <ul>
        <li><b>Nothing is set aside until you agree.</b> After we approve your application, the app shows you the amount owed and the share you chose. No money is taken from any trip until you accept.</li>
        <li><b>You choose the share,</b> from 0% to 50% of your trip earnings. We do not set it for you. You can change it at any time within that range, and you are asked to accept again after every change.</li>
        <li><b>We record your consent:</b> the share you agreed to and the date and time you accepted, each time.</li>
        <li><b>The money is kept separately</b> from your wallet. You cannot spend or withdraw it, and it does not count as available balance. It is not 9jaRide Pro’s revenue.</li>
        <li><b>It stops by itself</b> when the amount owed is paid.</li>
        <li><b>If you stop driving or delete your account:</b> the savings are not paid out automatically. Contact support from the number on your account and we refund the balance within <b>30 days</b>. The app reminds you of this before you delete your account.</li>
      </ul>

      <h2>Location and route tracking</h2>
      <p>While you are online, the app tracks your location so it can offer you trips and run them safely.</p>
      <ul>
        <li><b>When:</b> from the moment you go online until you go offline, <b>including when the app is in the background or the screen is off</b>. Your phone shows a notification while this is happening. When you go offline, tracking stops.</li>
        <li><b>Why:</b> to offer you nearby trips (and only trips going your way in Destination Mode), show riders where their car is, guide you to pickups, work out fares from the distance actually driven, and respond to an SOS.</li>
        <li><b>Route records:</b> during each trip we record a GPS trail: your position, accuracy and speed every few seconds. It is used to calculate the trip’s distance. Readings that are clearly wrong (a jump, a poor signal, standing still) are left out of the distance.</li>
        <li><b>Distance checks:</b> if the distance reported for a trip is much longer than the route actually driven, or a trip ends far from the drop-off, the trip is flagged for our team to review before it is settled.</li>
        <li><b>Live map:</b> your position on a trip is shared with Google’s Fleet Engine service, which shows the moving car on the rider’s map.</li>
        <li><b>Who sees it:</b> the rider on your trip sees your car on the map. Our support and safety team can see where drivers are during trips and the route a trip took afterwards; each look is logged.</li>
        <li><b>How long:</b> the detailed GPS trail is kept for <b>7 days</b>, then deleted. It is kept longer only if the trip was flagged, had an SOS, or our team placed a hold on it for a complaint or dispute. The trip’s summary (pickup, drop-off, distance, fare) stays in your trip history.</li>
      </ul>
      <p>You can turn location off in your phone’s settings, but you cannot go online or take trips without it.</p>

      <h2>Trip audio recording</h2>
      <p>To keep riders and drivers safe, your phone records the <b>audio only</b> of each trip. Nothing is filmed.</p>
      <ul>
        <li><b>You agree first:</b> you read the recording terms and tap Agree before you can go online. If we change the terms, you are asked to agree again.</li>
        <li><b>When:</b> from the moment the trip begins until the trip ends. Nothing is recorded before or after, while you wait at the pickup point, or while you are online without a trip.</li>
        <li><b>You and the rider are told:</b> your trip screen shows “Trip is being recorded”, the phone shows its own microphone indicator, and the rider’s screen says the trip is recorded.</li>
        <li><b>What it is used for:</b> only to look into safety and security incidents, complaints and disputes about a trip, including ones that protect you. We do not use recordings for advertising, to rate you, or sell them.</li>
        <li><b>Who can listen:</b> only authorised 9jaRide Pro administrators. Every time one listens or downloads a recording, it is written in an access log that cannot be edited. You cannot play recordings back on your phone, and neither can the rider.</li>
        <li><b>How it is kept:</b> encrypted, uploaded to private storage.</li>
        <li><b>How long:</b> deleted automatically after <b>30 days</b>, unless it is tied to a reported incident. Then it is kept until the matter is closed, or longer if the law or the police require it.</li>
      </ul>
      <p>If something happens on a trip, report it in the app as soon as you can so the recording is kept.</p>

      <h2>Why we use it</h2>
      <p>Under the Nigeria Data Protection Act 2023 we must have a lawful reason for each use.</p>
      <LegalTable head={["What we do", "Our lawful reason"]} rows={[
        ["Verify your identity, licence, LASDRI card, vehicle and insurance", "Legal obligation and keeping riders safe (legitimate interest)"],
        ["Offer you trips, run them, work out fares, pay you", "To provide the service you signed up for (contract)"],
        ["Track your location while online and record each trip’s route", "To provide the service (contract) and prevent fraud (legitimate interest)"],
        ["Set aside Vehicle Payment Savings from your trips", "Your consent, given in the app each time you agree a share"],
        ["Pay a business its share for a business car", "The agreement between you and that business (contract)"],
        ["Record trip audio, handle SOS alerts and investigate incidents", "To protect riders and drivers (vital and legitimate interests) and your agreement to the recording terms"],
        ["Prevent fraud and check distances driven", "Legitimate interest"],
        ["Keep earnings, tax and payment records", "Legal obligation"],
        ["Send trip offers, alerts and service messages", "To provide the service"],
        ["Send offers and promotions", "Your consent; you can opt out at any time"],
      ]} />
      <p>We do not sell your personal information, and we do not use it to show you third-party adverts.</p>

      <h2>Who sees it</h2>
      <ul>
        <li><b>Riders on your trips</b> see your first name, your car, its colour and plate number, and your position on the map during the trip. You see the rider’s first name, pickup and destination, and their phone number for that trip only, so you can call through your phone’s own dialler.</li>
        <li><b>The business that owns your car,</b> if you drive a business car, sees only its own vehicles: which of its cars you drive, your name and phone number, and the repayments taken from your trips. It does not see your NIN, licence documents, bank details, other cars, or trip recordings. <Todo>The business also sees the routes and times of trips made in its vehicles. This is not in the business portal yet: build it, or remove this sentence before publishing.</Todo></li>
        <li><b>Our staff</b> see only what they need for their role: driver onboarding, support, safety or finance. Sensitive actions, including every look at a trip recording, are logged, and anything that moves money needs a second person to approve it.</li>
        <li><b>Companies that help us run the app</b>, only for that purpose and under contract:</li>
      </ul>
      <LegalTable head={["Provider", "What it does for us"]} rows={[
        ["QoreID", "Checking your NIN"],
        ["Paystack", "Payouts to your bank, wallet top-ups"],
        ["Termii", "Text messages with sign-in codes"],
        ["Mapbox and Google Maps", "Maps, addresses, routes and turn-by-turn directions"],
        ["Google Fleet Engine", "Showing your car on the rider’s live map"],
        ["Firebase (Google)", "Push notifications, including trip offers"],
        ["Neon", "Our database"],
        ["Cloudflare R2", "Encrypted storage for your documents, photos and trip recordings"],
        ["Hostinger", "Our servers"],
        ["Resend", "Emails"],
        ["Sentry", "Crash and error reports"],
        ["Rehoboth Technology & Inventions Limited", "Builds and maintains the app"],
      ]} />
      <ul>
        <li><b>The authorities,</b> such as the police, a court, or Lagos State and tax authorities, when the law requires it or to protect someone’s safety.</li>
        <li><b>A buyer of our business,</b> if 9jaRide Pro is sold or merged; this policy would still apply.</li>
      </ul>
      <p>Some providers store data outside Nigeria. When they do, we make sure the transfer is allowed under the Nigeria Data Protection Act 2023 and that your information stays protected.</p>

      <h2>How long we keep it</h2>
      <LegalTable head={["Information", "How long"]} rows={[
        ["Trip audio recordings", "30 days, then deleted automatically; longer only while tied to a reported incident"],
        ["Detailed GPS trail of a trip", "7 days; longer only if the trip was flagged, had an SOS, or is held for a complaint or dispute"],
        ["Trip history, earnings, payouts and tax records", <>6 years, as Nigerian tax and accounting law requires</>],
        ["Vehicle Payment Savings and business repayment records, and your recorded consents", <>For as long as the arrangement runs, then 6 years as financial records</>],
        ["Application documents and photos", <>While you drive with us, then 3 years after you leave</>],
        ["Chat messages with riders", "30 days; longer only if the trip had an SOS or is held for a complaint or dispute"],
        ["Help-chat messages with our team", "30 days"],
        ["Support requests", "30 days after resolved"],
      ]} />
      <p>When you delete your account, we remove your name, phone number, email, NIN, documents and photos. Records we must keep, such as earnings and payments, are kept without your personal details.</p>

      <h2>Security</h2>
      <ul>
        <li>Information travels between the app and our servers over encrypted connections.</li>
        <li>Trip recordings, documents and photos are stored encrypted, in private storage that is not open to the public.</li>
        <li>Staff access depends on their role, and a business account sees only its own vehicles. Every change a staff member makes is written to an activity log that cannot be edited or deleted.</li>
        <li>Payouts and anything else that moves money need a second person to approve them.</li>
      </ul>
      <p>No system is perfectly secure. If a breach puts your information at risk, we will tell you and the Nigeria Data Protection Commission as the law requires.</p>

      <h2>Your rights and choices</h2>
      <p>Under the Nigeria Data Protection Act 2023 you can:</p>
      <ul>
        <li><b>See</b> the information we hold about you, and get a copy, including your recorded consents</li>
        <li><b>Correct</b> anything that is wrong</li>
        <li><b>Delete</b> your information and your account</li>
        <li><b>Withdraw consent</b> at any time. For Vehicle Payment Savings, you can set your share to 0%; nothing more is set aside from later trips</li>
        <li><b>Object</b> to a use, or ask us to limit it</li>
        <li><b>Complain</b> to the Nigeria Data Protection Commission (<a href="https://ndpc.gov.ng">ndpc.gov.ng</a>)</li>
      </ul>
      <p><b>Things you need to drive:</b> you cannot go online without location access and without agreeing to trip audio recording, because riders’ safety depends on them. You can stop at any time by going offline.</p>
      <p><b>To delete your account:</b> in the app, open More, then Personal details, and tap <b>Delete account</b> at the bottom, or email <a href={`mailto:${SITE.email}`}>{SITE.email}</a> from your registered details. We confirm it is you first. Any money in your wallet must be withdrawn first, and a trip in progress must finish. If you still have Vehicle Payment Savings, the app warns you first and asks you to confirm: the savings are not paid out automatically, so contact support and we refund the balance within 30 days. <Todo>Explain what happens to a running business car arrangement when a driver deletes their account.</Todo> We delete your account within 30 days.</p>
      <p>To use any other right, email <a href={`mailto:${SITE.email}`}>{SITE.email}</a>. We reply within 30 days.</p>

      <h2>Children</h2>
      <p>You must be 18 or older, and hold a valid driver’s licence, to drive with 9jaRide Pro.</p>

      <h2>Changes to this policy</h2>
      <p>We will post any change here and update the date below. If a change matters, such as a new use of your information, new recording terms or a change to how vehicle shares work, we will tell you in the app before it applies, and ask you to agree again where your consent is needed.</p>

      <h2>Contact</h2>
      <p>9JARIDE PRO LIMITED, 9 Fadeyi Aladura, Balogun Bus Stop, Ikeja, Lagos, Nigeria<br />Email: <a href={`mailto:${SITE.email}`}>{SITE.email}</a></p>
      <p className="text-sm text-quiet">Last updated: 25 December 2026</p>
    </LegalShell>
  );
}
