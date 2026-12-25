import type { Metadata } from "next";
import { Draft, LegalShell, Todo } from "@/components/ui/LegalShell";
import { SITE } from "@/lib/site";

export const metadata: Metadata = { title: "Terms of use", description: "The agreement for using the 9jaRide Pro rider and driver apps.", alternates: { canonical: "/terms/" } };

export default function Terms() {
  return (
    <LegalShell title="Terms of use">
      <Draft>Draft for legal review. Written from how the apps and platform actually work. A Nigerian lawyer must review it, complete the highlighted parts, and write the sections on liability and disputes, before it is published or the apps go to a store.</Draft>

      <p>
        This is the agreement between you and 9JARIDE PRO LIMITED (“9jaRide Pro”, “we”, “us”), 9, Fadeyi Aladura, Balogun Bus Stop, Ikeja, Lagos, Nigeria, RC 9453530. It covers the 9jaRide Pro rider app, the 9jaRide Pro Driver app, this website and our support. By creating an account or using the apps you agree to these terms and to our <a href="/privacy/">Privacy notice</a>. If you do not agree, do not use them.
      </p>
      <p>You must be 18 or over, and the details you give us must be true.</p>

      <h2>1. Your account</h2>
      <ul>
        <li>You sign in with your phone number and a code we send you, and may add a password. Keep your phone, codes and password private. You are responsible for what happens on your account.</li>
        <li>One person, one account. Do not let anyone else use yours.</li>
        <li>You can see the devices signed in to your account and sign any of them out.</li>
        <li>We may suspend or close an account that breaks these terms, is used for fraud, or puts anyone at risk. A suspended driver goes offline at once. We will tell you why unless the law or safety prevents it.</li>
        <li>You can ask us to delete your account at any time (see the Privacy notice). Records we must keep by law, such as completed trips and payments, stay.</li>
      </ul>

      <h2>2. For riders</h2>
      <p><b>Fares.</b> Before you book you see a price range. The final fare is worked out from the distance and time actually driven (using the driver’s GPS) and from the fees that applied when you booked: a booking fee, a distance fee, a time fee, a waiting fee after the free waiting time at pickup, tax, and a toll or car-park charge if the trip passed a recorded toll gate or started or ended in a recorded car park. At busy places and times the price may be higher, and you always see the price before you confirm. Your receipt shows each part. A promo code lowers the fare as its own rules say.</p>
      <p><b>Paying.</b> You pay in cash to the driver, or from your wallet, as you chose when booking. For a wallet trip we hold the fare from your wallet when we start looking for a driver and settle it when the trip ends. If no driver is found you are not charged. Wallet top-ups are taken by Paystack; we never see your card number.</p>
      <p><b>Cancelling.</b> You can cancel before the trip starts. <Todo>State any cancellation fee, or that there is none, and what happens once a driver has arrived.</Todo></p>
      <p><b>Refunds and complaints.</b> If a fare looks wrong, raise it in the app’s help section or email <a href={`mailto:${SITE.email}`}>{SITE.email}</a>. Refunds and corrections are approved by a second member of our staff. <Todo>State how long a rider has to complain.</Todo></p>
      <p><b>Your behaviour.</b> Treat the driver and the car with respect. Do not carry anything unlawful or dangerous, do not damage the car, and do not ask the driver to break the law. A driver may report a rider, and we may suspend riders who are reported repeatedly.</p>

      <h2>3. For drivers</h2>
      <p><b>You drive for yourself.</b> You are an independent driver, not our employee. You choose when you go online. We provide the platform that connects you with riders. <Todo>Lawyer: confirm the independent-contractor wording.</Todo></p>
      <p><b>Becoming a driver.</b> You must hold a valid driver’s licence, the insurance and papers we ask for, and a roadworthy vehicle. You give us the documents and photos listed in the application, and we check them, including your licence against the official record. You cannot take rides until our staff approve you. We may ask you to change something, or reject the application, and tell you why. We may check your vehicle at any time. You must tell us when a document expires or changes, and send a new one.</p>
      <p><b>Your vehicle arrangement.</b> When you apply you choose how you drive:</p>
      <ul>
        <li><b>Your own car, fully paid:</b> nothing is taken from you beyond the service charge.</li>
        <li><b>Your own car, still being paid for:</b> you choose a share of your earnings, between 0% and 50%, to be set aside toward the car. You can change it, and you must agree again each time you do.</li>
        <li><b>A business’s car:</b> a share of each trip’s earnings goes to the business until the agreed target is met. The business sees only information about its own vehicles and drivers.</li>
        <li><b>Someone else’s car:</b> the agreed percentage goes to the vehicle’s owner after each trip.</li>
      </ul>
      <p>You may not switch to another arrangement while a plan is running. The details of the arrangement you chose are shown to you and you accept them in the app.</p>
      <p><b>How you are paid.</b></p>
      <ul>
        <li>We keep a <b>service charge</b>, currently <b>10%</b> of the fare before tax after the booking fee has come off. We keep the booking fee and the tax too. A toll or car-park charge is paid to you in full, with no service charge. A promo discount is paid for by us; you are paid in full. We will tell you in the app before any change to the service charge starts. <Todo>Confirm the figures at launch.</Todo></li>
        <li>Your earnings go into your <b>wallet</b>. For a cash trip you collect the fare from the rider, and we take our service charge and the tax from your wallet, which may take it below zero. Money that reaches your wallet later (earnings, top-ups, bonuses) pays off any negative balance first.</li>
        <li>To go online for the first time each day you must have at least <b>₦1,000</b> in your wallet.</li>
        <li>You can ask to withdraw from your wallet to your bank account. Our finance team approves or rejects each request, and may hold one that looks unusual. We pay to the account you gave us, so check the details are right. <Todo>State processing times and any limit.</Todo></li>
        <li>You are responsible for your own tax.</li>
      </ul>
      <p><b>Bonuses and referrals.</b> Where we offer them, the rules are shown in the app. We may change or stop them. They are paid only after approval.</p>
      <p><b>Driving well.</b> Follow the law and drive safely. Never take a trip while impaired or tired. Keep the car clean and in good condition. Do not ask riders for extra money, and do not take rides outside the app. Do not use another person’s account, and do not share yours. Keep to the route and the fare shown. If the distance you report is much longer than the route driven, we review the trip, and we may correct the fare.</p>
      <p><b>Accepting trips.</b> You have 15 seconds to answer a request. Declining or ignoring many requests, or cancelling often, may mean you are offered fewer trips. <Todo>Describe any cancellation penalty if it is switched on.</Todo></p>
      <p><b>Location and recording.</b> While you are online we collect your location, including when the app is in the background, so riders can see you and we can match you. When trip audio recording is switched on, we record audio from the moment you confirm arrival until the trip ends, only to look into safety incidents; you are asked to agree before you go online, and a recording is deleted after 30 days unless tied to an incident. See the Privacy notice.</p>

      <h2>4. Safety</h2>
      <p>If you are in danger, use the SOS button in the app and call 112 or the police where you can. SOS sends your location and trip to our safety team, who respond. During a trip we may ask whether you are okay. We may share trip, location and identity details with the police or other authorities when the law requires or to protect someone’s safety. The SOS button is a way to reach our team; it is not a substitute for the emergency services.</p>

      <h2>5. Messages, ratings and conduct</h2>
      <p>Chat is for the trip only. Ratings and comments must be honest and not abusive or discriminatory. We may remove content that breaks this. Do not harass, threaten or discriminate against anyone, and do not use the apps to break the law. Do not copy, take apart or interfere with the apps, or try to get into other people’s accounts or our systems.</p>

      <h2>6. Payments, tax and receipts</h2>
      <p>Prices are in naira. Prices include the tax we are required to collect, shown on your receipt. Our payment partner handles card payments under its own terms. We keep a record of every payment and wallet movement.</p>

      <h2>7. Promo codes and wallet balance</h2>
      <p>A promo code has its own limits (dates, minimum fare, number of uses) and cannot be exchanged for cash. A wallet balance is held for you to pay for trips; <Todo>state whether and how a rider may withdraw an unused balance, and any expiry.</Todo></p>

      <h2>8. Our responsibility</h2>
      <p><Todo>This section must be written by a lawyer: what we do and do not promise (for example the availability of the apps and of drivers), limits on our liability, the insurance that covers trips and who it covers, and how claims are made.</Todo> Nothing in these terms limits any right you have by law that cannot be limited.</p>

      <h2>9. Changes to the service or these terms</h2>
      <p>We may change the apps, fees or these terms. We will tell you in the app before a change that affects you starts. If you keep using the apps after that, you accept the change; if you do not agree, stop using them and ask us to delete your account.</p>

      <h2>10. Ending this agreement</h2>
      <p>You can stop using 9jaRide Pro at any time. We can suspend or close your account as set out in section 1. When an account closes, what you are owed (a wallet balance, or earnings you have not withdrawn) is paid to you after any amount you owe us is taken off, <Todo>within a stated time</Todo>.</p>

      <h2>11. Law and disputes</h2>
      <p>These terms are governed by the laws of the Federal Republic of Nigeria. <Todo>Lawyer: how disputes are settled (talks first, then mediation or arbitration, or the courts of Lagos State).</Todo> Please contact us first at <a href={`mailto:${SITE.email}`}>{SITE.email}</a> so we can try to put things right.</p>

      <h2>12. Contact</h2>
      <p>9JARIDE PRO LIMITED, 9, Fadeyi Aladura, Balogun Bus Stop, Ikeja, Lagos, Nigeria (RC 9453530). Email <a href={`mailto:${SITE.email}`}>{SITE.email}</a>.</p>

      <p className="text-sm text-quiet">Last updated: 25 December 2026</p>
    </LegalShell>
  );
}
