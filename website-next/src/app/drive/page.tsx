import type { Metadata } from "next";
import Image from "next/image";
import { Navbar } from "@/components/navbar/Navbar";
import { Footer } from "@/components/footer/Footer";
import { Reveal } from "@/components/ui/Reveal";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Drive with 9jaRide",
  description: "Join 9jaRide as a driver. Sign up in the app, send your documents from your phone, and start earning once you are approved.",
  alternates: { canonical: "/drive/" },
};

const STEPS = [
  ["Create your account", "Download the driver app and sign up with your phone number."],
  ["Choose how you drive", "Your own car fully paid, your own car still being paid for, or a business vehicle."],
  ["Send your documents", "Take clear photos with your phone. Our team checks them and inspects the vehicle."],
  ["Go online", "Once approved, go online and bookings near you come straight to your phone."],
];

const NEED = [
  ["Driver's licence", "With its number and expiry date."],
  ["LASDRI card and NIN", "Your LASDRI card for Lagos, and your National Identification Number."],
  ["Photos of you and the car", "A clear photo of your face and of the car showing the plate, both taken with the camera."],
  ["A next of kin", "Someone we can reach in an emergency."],
];

const WAYS = [
  [
    "My Car — Fully Paid",
    "I own my vehicle outright.\n\nThe vehicle belongs to me, and I have no outstanding payment to make toward acquiring it.\n\nEarnings: No vehicle repayment deduction. Only the applicable 9jaRide Pro service charge and other legitimate, disclosed charges apply.",
  ],
  [
    "My Car — Payment in Progress",
    "I am still paying for my vehicle.\n\nThe vehicle is assigned to me or being acquired by me, but I have not completed the agreed purchase or repayment. I choose or agree to a percentage of my earnings to set aside toward the remaining vehicle payment.\n\nEarnings: The agreed amount is recorded separately as my vehicle payment contribution. It is not company revenue, a service charge, or part of the amount shared with a vehicle-owning business.",
  ],
  [
    "Business Vehicle",
    "I drive a vehicle provided by a business.\n\nA business or fleet partner provides the vehicle under an agreed arrangement. The driver is required to contribute toward the vehicle's repayment or other agreed vehicle-related obligation.\n\nEarnings: The configured vehicle repayment is recorded separately from the 9jaRide Pro service charge and any business or fleet revenue share.",
  ],
];

const PERKS = [
  ["Know what you earn", "After every trip you see the fare and what you earn, and your earnings screen shows your totals."],
  ["Bookings come to you", "A booking shows on your phone even when it is locked. Accept it with one tap."],
  ["Stay in touch", "Call or message your rider from the app, and agree a longer trip when they ask to go further."],
  ["Help when you need it", "An SOS button sends your live location and trip to our safety team."],
  ["Daily bonuses", "When a bonus is running, your targets and progress show in the app."],
  ["Real support", "Report a problem from the app, or email us."],
];

export default function Drive() {
  return (
    <>
      <Navbar />
      <main id="main">
        <section className="relative overflow-hidden bg-night pb-24 pt-36 text-[#eaf5ee]">
          <div className="absolute inset-y-0 right-0 w-full lg:w-[70%]" style={{ WebkitMaskImage: "linear-gradient(90deg,rgba(0,0,0,0) 0%,#000 45%)", maskImage: "linear-gradient(90deg,rgba(0,0,0,0) 0%,#000 45%)" }}>
            <Image src="/images/car-driving.jpg" alt="A 9jaRide driver at the wheel of a green car" fill priority sizes="100vw" className="object-cover" style={{ objectPosition: "66% 50%" }} />
          </div>
          <div className="absolute inset-0 bg-night/50 lg:bg-transparent" />
          <div className="relative mx-auto max-w-(--wrap) px-5 sm:px-7 lg:px-[38px]">
            <div className="eyebrow text-neon-soft">FOR DRIVERS</div>
            <h1 className="display mt-3 max-w-[11em] text-[40px] leading-[1.04] sm:text-[52px]">
              Drive when you want. <span className="text-neon">Earn every trip.</span>
            </h1>
            <p className="mt-5 max-w-[480px] text-base leading-[1.6] text-[#c4d4c9]">
              Go online when you are ready, accept the trips you want, and see exactly what each trip pays. Apply here in about ten minutes, or in the driver app, and send your documents from your phone or computer.
            </p>
            <div className="mt-7 flex flex-wrap gap-2.5" id="join">
              <a href="/drive/apply/" className="btn btn-neon px-6 py-3.5 text-[15px]">
                Apply to drive <span className="arr">&rarr;</span>
              </a>
              <a href={`mailto:${SITE.email}?subject=Driver%20enquiry`} className="btn btn-line px-[22px] py-[13px] text-[15px]">
                Ask us a question
              </a>
            </div>
          </div>
        </section>

        <section className="bg-deep py-[76px] text-[#eaf5ee]">
          <div className="mx-auto max-w-(--wrap) px-5 sm:px-7 lg:px-[38px]">
            <Reveal>
              <div className="eyebrow text-neon">GETTING STARTED</div>
              <h2 className="display mt-3 text-[34px] leading-[1.1]">Four steps to your first trip</h2>
            </Reveal>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map(([t, x], i) => (
                <Reveal key={t} delay={i * 80} className="rounded-2xl border border-white/10 bg-panel p-5">
                  <div className="display text-3xl text-neon">0{i + 1}</div>
                  <h3 className="mt-2 text-lg font-bold">{t}</h3>
                  <p className="mt-1.5 text-sm leading-[1.55] text-soft">{x}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        <section id="requirements" className="bg-paper py-[76px] text-ink">
          <div className="mx-auto max-w-(--wrap) px-5 sm:px-7 lg:px-[38px]">
            <Reveal className="max-w-[640px]">
              <div className="eyebrow text-brand">WHAT YOU NEED</div>
              <h2 className="display mt-3 text-[34px] leading-[1.1]">Have these ready</h2>
              <ul className="mt-6 flex list-none flex-col gap-4 p-0">
                {NEED.map(([t, x]) => (
                  <li key={t} className="flex gap-3.5">
                    <span className="mt-0.5 flex h-[22px] w-[22px] flex-none items-center justify-center rounded-full bg-neon">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#06130c" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M5 12l5 5 9-10" />
                      </svg>
                    </span>
                    <span>
                      <b className="block">{t}</b>
                      <span className="text-[#4a6153]">{x}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-6 rounded-lg bg-sage p-4 text-sm text-[#2c4435]">Photos of your licence, LASDRI card and insurance policy can be taken with the camera or chosen from your gallery or files.</p>
            </Reveal>
          </div>
        </section>

        <section className="bg-sage py-[76px] text-ink">
          <div className="mx-auto max-w-(--wrap) px-5 sm:px-7 lg:px-[38px]">
            <Reveal>
              <div className="eyebrow text-brand">THREE WAYS TO DRIVE</div>
              <h2 className="display mt-3 text-[34px] leading-[1.1]">Choose what fits you</h2>
            </Reveal>
            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {WAYS.map(([t, x], i) => (
                <Reveal key={t} delay={i * 80} className="rounded-2xl bg-white p-6 shadow-sm">
                  <h3 className="text-lg font-bold">{t}</h3>
                  <p className="mt-1.5 whitespace-pre-line text-sm leading-[1.55] text-[#4a6153]">{x}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-night py-[76px] text-[#eaf5ee]">
          <div className="mx-auto max-w-(--wrap) px-5 sm:px-7 lg:px-[38px]">
            <Reveal>
              <div className="eyebrow text-neon">ON THE ROAD</div>
              <h2 className="display mt-3 text-[34px] leading-[1.1]">Built to help you earn and stay safe</h2>
            </Reveal>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {PERKS.map(([t, x], i) => (
                <Reveal key={t} delay={(i % 3) * 80} className="rounded-2xl border border-white/10 bg-panel p-6">
                  <h3 className="text-lg font-bold">{t}</h3>
                  <p className="mt-1.5 text-sm leading-[1.55] text-soft">
                    {x}
                    {t === "Real support" && (
                      <>
                        {" "}
                        <a href={`mailto:${SITE.email}`} className="text-neon underline">{SITE.email}</a>.
                      </>
                    )}
                  </p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
