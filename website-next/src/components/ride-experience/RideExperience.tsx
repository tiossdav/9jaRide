"use client";

import { useEffect, useState } from "react";
import { Reveal } from "@/components/ui/Reveal";

const STEPS = [
  ["Choose destination", "Pick a place and see the fare first"],
  ["Finding a driver", "We look for the nearest driver"],
  ["Driver found", "Name, rating, car and plate number"],
  ["Driver arriving", "Watch them come to you"],
  ["In Transit", "Live distance and time to go"],
  ["Trip completed", "Rate your trip, receipt in the app"],
];
const PILLS = ["Plan your ride", "Searching", "Driver found", "Driver arriving", "In Transit", "Completed"];
const CARS = [[300, 360], [300, 360], [250, 300], [70, 246], [180, 150], [240, 100]];

export function RideExperience() {
  const [step, setStep] = useState(0);
  const [auto, setAuto] = useState(true);

  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => setStep((s) => (s + 1) % 6), 3200);
    return () => clearInterval(t);
  }, [auto]);

  const pos = CARS[step];
  const chip = "rounded-xl bg-[#12301f] px-[9px] py-[7px]";

  return (
    <section id="ride" className="relative overflow-hidden bg-night py-[76px] text-[#eaf5ee]">
      <div className="pointer-events-none absolute right-[120px] top-20 h-[760px] w-[760px] rounded-full" style={{ background: "radial-gradient(closest-side,rgba(1,255,7,.11),rgba(1,255,7,0) 70%)" }} />
      <div className="relative mx-auto flex max-w-(--wrap) flex-wrap items-center gap-14 px-5 sm:px-7 lg:px-[38px]">
        <Reveal className="min-w-0 flex-[1_1_440px]">
          <div className="eyebrow text-neon">THE RIDE EXPERIENCE</div>
          <h2 className="display mt-3 max-w-[460px] text-[34px] leading-[1.1]">Watch a ride happen, start to finish.</h2>
          <p className="mt-3.5 max-w-[440px] text-[15px] leading-[1.6] text-soft">This is the real flow inside the 9jaRide app. Pick a moment, or let it play.</p>
          <div className="mt-[26px] flex max-w-[440px] flex-col gap-[7px]">
            {STEPS.map(([t, s], i) => (
              <button
                key={t}
                type="button"
                aria-pressed={i === step}
                onClick={() => {
                  setStep(i);
                  setAuto(false);
                }}
                className={`flex w-full items-center gap-3 rounded-xl px-[13px] py-[9px] text-left transition hover:translate-x-[3px] ${
                  i === step ? "bg-neon/[.12] outline outline-1 -outline-offset-1 outline-neon" : "outline outline-1 -outline-offset-1 outline-white/10"
                }`}
              >
                <span className={`flex h-7 w-7 flex-none items-center justify-center rounded-full text-[11.5px] font-bold ${i === step ? "bg-neon text-night" : "bg-white/[.07] text-soft"}`}>0{i + 1}</span>
                <span className="flex-1">
                  <span className="block text-[14.5px] font-semibold">{t}</span>
                  <span className="mt-px block text-[12.5px] text-quiet">{s}</span>
                </span>
              </button>
            ))}
          </div>
        </Reveal>

        <Reveal delay={140} className="flex min-w-0 flex-[1_1_380px] justify-center">
          <div className="relative h-[590px] w-[310px] rounded-[44px] border border-white/15 bg-[#0b1812] p-2.5 shadow-[0_40px_100px_rgba(0,0,0,.55)]">
            <div className="relative h-full w-full overflow-hidden rounded-[35px] bg-[#0b1f15]">
              <div className="absolute left-1/2 top-[9px] z-[5] -ml-[39px] h-[22px] w-[78px] rounded-xl bg-black" />
              <svg viewBox="0 0 300 330" preserveAspectRatio="xMidYMid slice" className="absolute left-0 top-0 h-[56%] w-full" role="img" aria-label="Trip map">
                <defs>
                  <pattern id="rb" width="60" height="50" patternUnits="userSpaceOnUse">
                    <rect x="6" y="6" width="48" height="38" rx="4" fill="#0f2d1e" />
                  </pattern>
                </defs>
                <rect width="300" height="330" fill="#0a2016" />
                <rect width="300" height="330" fill="url(#rb)" />
                {step >= 2 && <path d="M60 250 L60 200 L180 200 L180 100 L240 100" fill="none" stroke="#01ff07" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />}
                {step === 1 && (
                  <>
                    <circle className="moving" cx="60" cy="250" r="8" fill="none" stroke="#01ff07" strokeWidth="2">
                      <animate attributeName="r" values="8;80" dur="2s" repeatCount="indefinite" />
                      <animate attributeName="opacity" values=".7;0" dur="2s" repeatCount="indefinite" />
                    </circle>
                    <circle className="moving" cx="60" cy="250" r="8" fill="none" stroke="#01ff07" strokeWidth="2">
                      <animate attributeName="r" values="8;80" dur="2s" begin=".9s" repeatCount="indefinite" />
                      <animate attributeName="opacity" values=".7;0" dur="2s" begin=".9s" repeatCount="indefinite" />
                    </circle>
                  </>
                )}
                <circle cx="60" cy="250" r="7" fill="#01ff07" stroke="#0a2016" strokeWidth="3" />
                <rect x="231" y="91" width="18" height="18" rx="5" fill="#ff7a2f" stroke="#0a2016" strokeWidth="3" />
                <g style={{ transform: `translate(${pos[0]}px,${pos[1]}px)`, transition: "transform 2.2s ease", opacity: step < 2 ? 0 : 1 }}>
                  <circle r="10" fill="#06130c" stroke="#01ff07" strokeWidth="3" />
                  <rect x="-5" y="-3" width="10" height="7" rx="2" fill="#01ff07" />
                </g>
              </svg>

              <div className="absolute inset-x-3 top-10 z-[4] flex items-center justify-between">
                <span className="rounded-full bg-night/85 px-[11px] py-1.5 text-[11.5px] font-semibold">{PILLS[step]}</span>
                {step === 4 && <span className="rounded-full bg-[#e5484d] px-3 py-1.5 text-[11.5px] font-extrabold tracking-[.04em]">SOS</span>}
              </div>

              <div className="absolute inset-x-0 bottom-0 h-[46%] rounded-t-[22px] border-t border-white/10 bg-[#0b1f15] px-4 py-3">
                <div className="mx-auto mb-2.5 h-[3px] w-[34px] rounded-sm bg-white/20" />
                <div key={step} className="anim-sheet">
                  {step === 0 && (
                    <>
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center gap-[9px] rounded-[11px] bg-[#12301f] px-[11px] py-2">
                          <span className="h-[7px] w-[7px] rounded-full bg-neon" />
                          <span className="text-[12.5px] font-medium">Current location</span>
                        </div>
                        <div className="flex items-center gap-[9px] rounded-[11px] border border-neon bg-[#12301f] px-[11px] py-2">
                          <span className="h-[7px] w-[7px] rounded-sm bg-dest" />
                          <span className="text-[12.5px] font-semibold">Computer Village, Ikeja</span>
                        </div>
                      </div>
                      <div className="mt-2 flex gap-1.5">
                        {[["Regular", "2,400", true], ["Comfort", "3,300", false], ["Send", "1,900", false]].map(([n, p, on]) => (
                          <div key={n as string} className={`flex-1 rounded-[10px] bg-[#12301f] px-[9px] py-[7px] ${on ? "border border-neon" : ""}`}>
                            <div className="text-[11px] font-semibold text-quiet">{n}</div>
                            <div className="text-[13.5px] font-bold">&#8358;{p}</div>
                          </div>
                        ))}
                      </div>
                      <div className="mt-[9px] rounded-xl bg-neon p-[11px] text-center text-[13.5px] font-bold text-night">Confirm Regular</div>
                    </>
                  )}
                  {step === 1 && (
                    <div className="pt-1.5 text-center">
                      <div className="display text-lg">Finding a driver&hellip;</div>
                      <div className="mt-1 text-xs text-quiet">Looking for the nearest driver</div>
                      <div className="mx-1.5 mt-[18px] h-1 overflow-hidden rounded-sm bg-white/10">
                        <div className="h-full origin-left bg-neon" style={{ animation: "bar 3.2s linear both" }} />
                      </div>
                      <div className="mt-4 rounded-xl border border-white/20 p-2.5 text-[13px] font-semibold">Cancel</div>
                    </div>
                  )}
                  {step === 2 && (
                    <>
                      <div className="text-[11px] font-bold tracking-[.1em] text-neon">DRIVER FOUND</div>
                      <div className="mt-2 flex items-center gap-2.5">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-neon text-base font-extrabold text-night">T</div>
                        <div className="flex-1">
                          <div className="text-[14.5px] font-bold">
                            Tunde A. <span className="text-xs text-[#f2c14e]">&#9733; 4.9</span>
                          </div>
                          <div className="text-xs text-quiet">Black Toyota Camry</div>
                        </div>
                        <div className="rounded-[7px] bg-[#12301f] px-2 py-[5px] text-[11.5px] font-bold tracking-[.04em]">KJA-482AB</div>
                      </div>
                      <div className="mt-3 rounded-xl bg-[#12301f] px-3 py-2.5 text-[13px] font-medium">
                        Arriving in about <b className="text-neon">4 min</b>
                      </div>
                    </>
                  )}
                  {step === 3 && (
                    <>
                      <div className="text-[11px] font-bold tracking-[.1em] text-neon">DRIVER ARRIVING</div>
                      <div className="display mt-1 text-[22px]">2 min away</div>
                      <div className="mt-2.5 h-1 overflow-hidden rounded-sm bg-white/10">
                        <div className="h-full w-[78%] bg-neon" />
                      </div>
                      <div className="mt-3 flex gap-[7px]">
                        <div className={`${chip} flex-1 p-2.5 text-center text-[13px] font-semibold`}>Call</div>
                        <div className={`${chip} flex-1 p-2.5 text-center text-[13px] font-semibold`}>Chat</div>
                      </div>
                    </>
                  )}
                  {step === 4 && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold tracking-[.1em] text-neon">IN TRANSIT</span>
                        <span className="text-[11.5px] text-quiet">to Computer Village</span>
                      </div>
                      <div className="display mt-1 text-[22px]">4.2 km &middot; about 9 min</div>
                      <div className="mt-3 flex gap-[7px]">
                        <div className="flex-1 rounded-xl border border-white/20 p-2.5 text-center text-[12.5px] font-semibold">Edit destination</div>
                        <div className={`${chip} flex-1 p-2.5 text-center text-[12.5px] font-semibold`}>Share trip</div>
                      </div>
                    </>
                  )}
                  {step === 5 && (
                    <div className="text-center">
                      <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-neon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#06130c" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M5 12l5 5 9-10" />
                        </svg>
                      </div>
                      <div className="display mt-1.5 text-start text-[19px]" style={{ textAlign: "center" }}>Trip completed</div>
                      <div className="mt-0.5 text-xs text-quiet">
                        Fare <b className="text-[#eaf5ee]">&#8358;2,650</b> &middot; paid in cash
                      </div>
                      <div className="mt-2 text-[21px] tracking-[5px] text-[#f2c14e]" aria-label="Five stars">
                        &#9733;&#9733;&#9733;&#9733;&#9733;
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
