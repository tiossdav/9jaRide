import Image from "next/image";
import Link from "next/link";
import { Arrow, CalendarIcon, CarIcon, LifebuoyIcon, ReceiptIcon, ShieldCheckIcon, Tick, WalletIcon } from "@/components/ui/icons";

const FACTS = ["Fare shown first", "Live trip tracking", "SOS in one tap"];

/** The strip along the bottom of the hero: what a rider can count on, one short line each. */
const TRUST = [
  { label: "Verified drivers", Icon: ShieldCheckIcon },
  { label: "Cash or wallet", Icon: WalletIcon },
  { label: "Scheduled rides", Icon: CalendarIcon },
  { label: "Receipts for every trip", Icon: ReceiptIcon },
  { label: "Help when you need it", Icon: LifebuoyIcon },
];

// The hero fills the window, less 64px so a little of the next section shows (a hint to scroll): never shorter than 700px (short laptops) or taller than 1000px
// (big monitors). svh keeps a phone's browser bars out of the sum. Its words sit in the middle of that height, between the header and the strip at the bottom.
export function Hero() {
  return (
    <section className="relative flex min-h-[720px] flex-col justify-center overflow-hidden bg-night text-[#eaf5ee] md:min-h-[clamp(700px,calc(100svh-64px),1000px)]">
      {/* the photo runs across the hero and melts into the dark on the left, under the words. On very wide screens it stops at a fixed width, centred, and
          melts into the dark on the right too, so it does not run hard into the edge of the window (see .hero-photo in globals.css) */}
      <div className="absolute inset-y-0 inset-x-0 mx-auto max-w-(--wrap)">
        <div className="absolute inset-y-0 left-0 right-0 lg:left-[38px] lg:right-[38px]">
        <div className="hero-photo absolute inset-y-0 right-0 w-full overflow-hidden lg:w-[82%]">
          <Image
            src="/images/car-driving.jpg"
            alt="A 9jaRide Pro driver at the wheel of a green car moving through the city"
            fill
            priority
            sizes="100vw"
            className="anim-drift object-cover"
            style={{ objectPosition: "66% 50%" }}
          />
        </div>
        </div>
      </div>
      <div className="absolute inset-0" style={{ background: "linear-gradient(90deg,rgba(6,19,12,.97) 0%,rgba(6,19,12,.84) 28%,rgba(6,19,12,.3) 58%,rgba(6,19,12,0) 100%)" }} />
      <div className="absolute inset-x-0 top-0 h-[150px]" style={{ background: "linear-gradient(180deg,rgba(6,19,12,.8),rgba(6,19,12,0))" }} />
      <div className="absolute inset-x-0 bottom-0 h-[200px]" style={{ background: "linear-gradient(0deg,#06130c 8%,rgba(6,19,12,0))" }} />
      {/* on phones the words sit on a darker wash so they stay easy to read */}
      <div className="absolute inset-0 bg-night/55 lg:hidden" />

      <div className="relative z-[2] mx-auto w-full max-w-(--wrap) px-5 pb-48 pt-32 sm:px-7 lg:px-[38px] sm:pb-36 lg:pb-[116px] lg:pt-[132px]">
        <div className="anim-rise max-w-[540px]">
          <div className="inline-flex items-center gap-[9px] rounded-full border border-neon/30 bg-neon/[.07] px-[13px] py-1.5 text-[12.5px] font-semibold text-neon-soft">
            <span className="h-1.5 w-1.5 rounded-full bg-neon" />
            Modern mobility, built in Nigeria
          </div>
          <h1 className="display mt-5 text-[40px] leading-[1.04] sm:text-[52px]" style={{ letterSpacing: "-.03em" }}>
            Move Freely.
            <br />
            Move Smart.
            <br />
            <span className="text-neon">Move with 9jaRide.</span>
          </h1>
          <p className="mt-5 max-w-[460px] text-base leading-[1.6] text-[#c4d4c9]">
            9jaRide makes getting around easier, safer and more convenient across Nigeria. See your fare before you go, follow your driver live, and get help in a tap.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-2.5">
            <Link href="/#app" className="btn btn-neon gap-2.5 px-[26px] py-3.5 text-[15px]">
              <CarIcon size={19} />
              Book a Ride <Arrow />
            </Link>
            <Link href="/#app" className="btn btn-line px-[22px] py-[13px] text-[15px]">
              Get the App
            </Link>
            <Link href="/drive/" className="px-2.5 py-[13px] text-[15px] font-semibold text-[#eaf5ee] transition-colors hover:text-neon">
              Become a Driver &rarr;
            </Link>
          </div>
          <ul className="mt-[34px] flex flex-wrap gap-x-[22px] gap-y-2 text-[13px] font-medium text-soft">
            {FACTS.map((f) => (
              <li key={f} className="flex items-center gap-[7px]">
                <Tick />
                {f}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* a few moments from the app, floating over the photo. They are placed from the edges of the same centred box as the photo, not of the window, so they stay with it on wide screens */}
      <div className="pointer-events-none absolute inset-y-0 inset-x-0 mx-auto max-w-(--wrap)">
        <div className="absolute inset-y-0 left-[38px] right-[38px]">
      <div className="anim-float-b absolute right-[110px] top-[150px] z-[3] hidden rounded-xl border border-white/15 bg-[rgba(9,29,20,.88)] px-[15px] py-3 shadow-[0_18px_44px_rgba(0,0,0,.45)] xl:block">
        <div className="text-[10.5px] font-bold tracking-[.1em] text-[#8ca395]">ESTIMATED FARE</div>
        <div className="display mt-0.5 text-[22px]">
          &#8358;2,400<span className="text-sm font-semibold text-[#8ca395]">&nbsp;&ndash;&nbsp;&#8358;2,900</span>
        </div>
        <div className="mt-px text-[11.5px] font-semibold text-neon">Shown before you ride</div>
      </div>
      <div className="anim-float absolute bottom-[150px] right-[190px] z-[3] hidden w-[248px] rounded-xl border border-white/15 bg-[rgba(9,29,20,.88)] px-[15px] py-[13px] shadow-[0_18px_44px_rgba(0,0,0,.45)] xl:block">
        <div className="flex items-center justify-between text-[10.5px] font-bold tracking-[.1em] text-[#8ca395]">
          DRIVER ARRIVING<span className="text-xs tracking-normal text-neon">3 min</span>
        </div>
        <div className="mt-2.5 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-neon text-[15px] font-extrabold text-night">T</div>
          <div className="flex-1">
            <div className="text-sm font-bold">
              Tunde A. <span className="text-xs text-[#f2c14e]">&#9733; 4.9</span>
            </div>
            <div className="text-xs text-[#8ca395]">Black Toyota Camry &middot; KJA-482AB</div>
          </div>
        </div>
        <div className="mt-3 h-1 overflow-hidden rounded-sm bg-white/10">
          <div className="anim-eta h-full w-full bg-neon" />
        </div>
      </div>
      <div className="anim-float-c absolute bottom-[98px] right-[190px] z-[3] hidden items-center gap-2 rounded-full border border-neon/45 bg-[rgba(9,29,20,.88)] px-3.5 py-[9px] shadow-[0_18px_44px_rgba(0,0,0,.45)] xl:flex">
        <span className="h-[7px] w-[7px] rounded-full bg-neon" />
        <span className="text-[13px] font-bold">In Transit</span>
        <span className="text-xs text-[#8ca395]">4.2 km to go</span>
      </div>
        </div>
      </div>

      <div className="absolute inset-x-0 bottom-0 z-[2]">
        <div className="mx-auto max-w-(--wrap) px-5 sm:px-7 lg:px-[38px]">
          <ul className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-white/10 py-4 sm:grid-cols-3 lg:grid-cols-5 lg:gap-0 lg:py-5">
            {TRUST.map(({ label, Icon }, i) => (
              <li key={label} className={`flex items-center gap-3 text-[13.5px] font-semibold leading-tight text-[#dbe8df] lg:px-5 lg:first:pl-0 lg:last:pr-0 ${i > 0 ? "lg:border-l lg:border-white/10" : ""}`}>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-neon/25 bg-neon/[.08] text-neon">
                  <Icon size={18} />
                </span>
                {label}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
