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

export function AppDownload() {
  return (
    <section id="app" className="relative overflow-hidden bg-white pt-[72px] text-night">
      {/* the car on the left, fading to the right so the words stay easy to read */}
      <div
        className="absolute inset-y-0 left-0 w-full lg:w-[64%]"
        style={{ WebkitMaskImage: "linear-gradient(90deg,#000 56%,rgba(0,0,0,0) 100%)", maskImage: "linear-gradient(90deg,#000 56%,rgba(0,0,0,0) 100%)" }}
      >
        <Image src="/images/car-parked.jpg" alt="A green 9jaRide Pro car parked on a city street lined with palm trees" fill sizes="(min-width:1024px) 64vw, 100vw" className="object-cover" style={{ objectPosition: "38% 56%" }} />
        <div className="absolute inset-0" style={{ background: "linear-gradient(90deg,rgba(6,19,12,.92) 0%,rgba(6,19,12,.78) 42%,rgba(6,19,12,.3) 100%)" }} />
      </div>
      <div className="absolute -right-[140px] -top-[140px] h-[620px] w-[620px] rounded-full bg-neon/[.08]" />
      <div className="relative mx-auto flex max-w-(--wrap) flex-wrap items-end gap-8 px-5 sm:px-7 lg:px-[38px]">
        <Reveal delay={0} className="min-w-0 flex-[1_1_440px] pb-[76px]">
          <div className="eyebrow text-neon-soft">GET THE APP</div>
          <h2 className="display mt-3 text-[34px] leading-[1.02] text-white sm:text-[44px]" style={{ letterSpacing: "-.03em" }}>
            Your next ride is only a tap away.
          </h2>
          <p className="mt-4 max-w-[440px] text-[15.5px] leading-[1.6] text-[#d2ebdc]">
            Download 9jaRide to book in a few taps, see your fare first and follow your driver live. Driving? The Driver app has its own download.
          </p>
          <div className="mt-[26px] flex flex-wrap gap-2.5">
            <StoreButton href={STORES.ios.href} live={STORES.ios.live} small={STORES.ios.live ? "Download on the" : "Coming soon"} big="App Store">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="#fff" aria-hidden="true">
                <path d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9-.7 0-1.9-.8-3.1-.8-1.6 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.7 2.4 2.9 2.3 1.2 0 1.6-.7 3-.7s1.8.7 3 .7c1.3 0 2.1-1.1 2.8-2.3.9-1.3 1.2-2.5 1.3-2.6-.1 0-2.4-.9-2.4-3.8zM14.2 5.8c.6-.8 1.1-1.9 1-3-.9 0-2.1.6-2.7 1.4-.6.7-1.1 1.8-1 2.9 1.1.1 2.1-.5 2.7-1.3z" />
              </svg>
            </StoreButton>
            <StoreButton href={STORES.android.href} live={STORES.android.live} small={STORES.android.live ? "Get it on" : "Coming soon"} big="Google Play">
              <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 3.2v17.6c0 .5.5.8.9.6L20 12 4.9 2.6C4.5 2.4 4 2.7 4 3.2z" fill="#01ff07" />
                <path d="M4 3.2l10.4 8.8L4 20.8" fill="none" stroke="#fff" strokeWidth="1.4" />
              </svg>
            </StoreButton>
          </div>
          <div className="mt-[22px] text-[13.5px] font-semibold text-[#d2ebdc]">
            Want to drive instead?{" "}
            <Link href="/drive/" className="text-white underline">
              Get the Driver app
            </Link>
          </div>
        </Reveal>

        <Reveal delay={140} className="flex min-w-0 flex-[1_1_480px] justify-center max-sm:hidden">
          <div className="relative h-[480px] w-[470px] flex-none">
            <div className="anim-float absolute left-2 top-11 box-border h-[436px] w-[226px] rounded-[36px] bg-[#0b1812] p-2 shadow-[0_30px_60px_rgba(6,19,12,.22)]" style={{ transform: "rotate(-5deg)" }}>
              <div className="relative h-full w-full overflow-hidden rounded-[29px] bg-[#0b1f15] text-[#eaf5ee]">
                <svg viewBox="0 0 210 240" preserveAspectRatio="xMidYMid slice" className="absolute left-0 top-0 h-[240px] w-full" aria-hidden="true">
                  <defs>
                    <pattern id="ab" width="52" height="44" patternUnits="userSpaceOnUse">
                      <rect x="5" y="5" width="42" height="34" rx="4" fill="#0f2d1e" />
                    </pattern>
                  </defs>
                  <rect width="210" height="240" fill="#0a2016" />
                  <rect width="210" height="240" fill="url(#ab)" />
                  <circle cx="105" cy="120" r="8" fill="#01ff07" stroke="#0a2016" strokeWidth="3" />
                  <circle cx="105" cy="120" r="20" fill="#01ff07" fillOpacity=".2" />
                </svg>
                <div className="absolute left-2.5 top-7 rounded-full bg-night/90 px-2.5 py-[5px] text-[10.5px] font-semibold">Hi, Ada</div>
                <div className="absolute inset-x-0 bottom-0 rounded-t-[18px] border-t border-white/10 bg-[#0b1f15] p-3">
                  <div className="display text-base">Where are you going?</div>
                  <div className="mt-2 flex items-center justify-between rounded-[11px] border border-neon bg-[#12301f] p-2.5 text-[11.5px] text-quiet">
                    Search destination
                    <span className="rounded-full bg-neon px-2 py-0.5 text-[10px] font-bold text-night">Now</span>
                  </div>
                  <div className="mt-2 flex gap-[5px]">
                    {["Regular", "Comfort", "Send"].map((x) => (
                      <div key={x} className="flex-1 rounded-[10px] bg-[#12301f] px-0.5 py-2 text-center text-[10.5px] font-semibold">
                        {x}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
            <div className="anim-float-b absolute right-2 top-0 box-border h-[436px] w-[226px] rounded-[36px] bg-[#0b1812] p-2 shadow-[0_30px_60px_rgba(6,19,12,.22)]" style={{ transform: "rotate(4deg)" }}>
              <div className="relative box-border h-full w-full overflow-hidden rounded-[29px] bg-[#0b1f15] px-3 pb-3 pt-[34px] text-[#eaf5ee]">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[10px] font-medium text-quiet">Today</div>
                    <div className="display text-[22px]">&#8358;18,400</div>
                  </div>
                  <span className="rounded-full bg-neon px-[11px] py-[5px] text-[10.5px] font-bold text-night">Online</span>
                </div>
                <div className="mt-3 rounded-[13px] bg-[#12301f] p-2.5">
                  <div className="text-[9.5px] font-bold tracking-[.08em] text-quiet">THIS WEEK</div>
                  <div className="mt-1.5 flex h-[50px] items-end gap-[5px]">
                    {[40, 65, 50, 82, 100, 34].map((h, i) => (
                      <div key={i} className="flex-1 rounded-[3px]" style={{ height: `${h}%`, background: h === 100 ? "#01ff07" : "#2b6b47" }} />
                    ))}
                  </div>
                </div>
                <div className="mt-3 rounded-[13px] border border-neon bg-[#0f3a24] p-2.5">
                  <div className="text-[9.5px] font-bold tracking-[.1em] text-neon">NEW TRIP REQUEST</div>
                  <div className="mt-[5px] text-[11.5px] font-medium">Ikeja City Mall to Yaba</div>
                  <div className="mt-2 flex gap-[5px]">
                    <div className="flex-1 rounded-[9px] border border-white/20 p-[7px] text-center text-[10.5px] font-semibold">Decline</div>
                    <div className="flex-[2] rounded-[9px] bg-neon p-[7px] text-center text-[11px] font-bold text-night">Accept</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
