import Image from "next/image";
import { Reveal } from "@/components/ui/Reveal";
import Link from "next/link";
import { STORES } from "@/lib/site";

function StoreButton({ href, live, small, big, children }: { href: string; live: boolean; small: string; big: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      aria-disabled={!live}
      className="inline-flex items-center gap-3 rounded-md border border-white/35 bg-night/70 px-5 py-[11px] text-white transition hover:-translate-y-0.5 hover:border-neon hover:shadow-[0_0_0_4px_rgba(1,255,7,.16),0_14px_30px_rgba(6,19,12,.4)] active:scale-[.98]"
    >
      {children}
      <span className="leading-[1.15]">
        <span className="block text-[10.5px] opacity-75">{small}</span>
        <span className="block text-[15.5px] font-bold">{big}</span>
      </span>
    </a>
  );
}

const PERKS = ["See your fare before you go", "Follow your driver live", "Pay cash or from your wallet", "Help in a tap"];

export function AppDownload() {
  return (
    <section id="app" className="relative overflow-hidden bg-night py-[88px] text-white lg:py-[104px]">
      {/* the car across the whole width, darkened so the centred words stay easy to read */}
      <div className="absolute inset-0">
        <Image src="/images/car-parked.jpg" alt="A green 9jaRide Pro car parked on a city street lined with palm trees" fill sizes="100vw" className="object-cover" style={{ objectPosition: "50% 56%" }} />
        <div className="absolute inset-0" style={{ background: "linear-gradient(180deg,rgba(6,19,12,.9) 0%,rgba(6,19,12,.66) 45%,rgba(6,19,12,.92) 100%)" }} />
      </div>
      <div className="pointer-events-none absolute left-1/2 top-0 h-[420px] w-[820px] max-w-full -translate-x-1/2" style={{ background: "radial-gradient(closest-side,rgba(1,255,7,.16),rgba(1,255,7,0) 72%)" }} />

      <div className="relative mx-auto max-w-(--wrap) px-5 text-center sm:px-7 lg:px-[38px]">
        <Reveal delay={0} className="mx-auto max-w-[900px]">
          <div className="eyebrow text-neon-soft">GET THE APP</div>
          <h2 className="display mt-3 text-balance text-[38px] leading-[1.02] text-white sm:text-[56px]" style={{ letterSpacing: "-.03em" }}>
            Your next ride is only a tap away.
          </h2>
          <p className="mx-auto mt-5 max-w-[520px] text-base leading-[1.6] text-[#d2ebdc]">
            Download 9jaRide to book in a few taps, see your fare first and follow your driver live.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <StoreButton href={STORES.ios.href} live={STORES.ios.live} small={STORES.ios.live ? "Download on the" : "Coming soon"} big="App Store">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="#fff" aria-hidden="true">
                <path d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9-.7 0-1.9-.8-3.1-.8-1.6 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.7 2.4 2.9 2.3 1.2 0 1.6-.7 3-.7s1.8.7 3 .7c1.3 0 2.1-1.1 2.8-2.3.9-1.3 1.2-2.5 1.3-2.6-.1 0-2.4-.9-2.4-3.8zM14.2 5.8c.6-.8 1.1-1.9 1-3-.9 0-2.1.6-2.7 1.4-.6.7-1.1 1.8-1 2.9 1.1.1 2.1-.5 2.7-1.3z" />
              </svg>
            </StoreButton>
            <StoreButton href={STORES.android.href} live={STORES.android.live} small={STORES.android.live ? "Get it on" : "Coming soon"} big="Google Play">
              <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 3.2v17.6c0 .5.5.8.9.6L20 12 4.9 2.6C4.5 2.4 4 2.7 4 3.2z" fill="#01ff07" />
                <path d="M4 3.2l10.4 8.8L4 20.8" fill="none" stroke="#fff" strokeWidth="1.4" />
              </svg>
            </StoreButton>
          </div>
        </Reveal>

        <Reveal delay={120} className="mx-auto mt-10 flex max-w-[860px] flex-wrap justify-center gap-2.5">
          {PERKS.map((p) => (
            <span key={p} className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-night/60 px-4 py-2 text-[13.5px] font-medium text-[#eaf5ee] backdrop-blur-sm">
              <span className="h-1.5 w-1.5 rounded-full bg-neon" />
              {p}
            </span>
          ))}
        </Reveal>

        <Reveal delay={200} className="mt-10 text-[14px] font-semibold text-[#d2ebdc]">
          Want to drive instead?{" "}
          <Link href="/drive/" className="text-white underline">
            Get the Driver app
          </Link>
        </Reveal>
      </div>
    </section>
  );
}
