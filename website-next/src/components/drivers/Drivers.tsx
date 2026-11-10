"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Reveal } from "@/components/ui/Reveal";
import { Arrow } from "@/components/ui/icons";

const DAYS: [string, number][] = [["M", 4200], ["T", 7800], ["W", 5600], ["T", 9400], ["F", 6900], ["S", 12100], ["S", 3500]];
const TOP = 12100;

const POINTS = [
  ["Work on your own time.", "Online when you want, offline when you don't."],
  ["See your earnings clearly.", "Every trip, every day, in one place."],
  ["Sign up from your phone.", "Send your documents in the app and start once approved."],
  ["Backed by safety tools.", "SOS, trip monitoring and a support team behind you."],
];

export function Drivers() {
  const [online, setOnline] = useState(true);
  const [earned, setEarned] = useState(18400);
  const [pick, setPick] = useState(5);

  useEffect(() => {
    if (!online) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setEarned((e) => (e >= 21050 ? 18400 : e + 2650)), 7000);
    return () => clearInterval(t);
  }, [online]);

  const box = "flex-1 rounded-[11px] bg-[#12301f] px-2.5 py-2";

  return (
    <section id="drive" className="relative overflow-hidden bg-brand py-[76px] text-white">
      <div className="pointer-events-none absolute -left-[180px] -top-[180px] h-[620px] w-[620px] rounded-full" style={{ background: "radial-gradient(closest-side,rgba(1,255,7,.24),rgba(1,255,7,0) 70%)" }} />
      <div className="relative mx-auto flex max-w-(--wrap) flex-wrap items-center gap-12 px-5 sm:px-7 lg:px-[38px]">
        <Reveal className="min-w-0 flex-[1_1_440px]">
          <div className="eyebrow text-neon-soft">FOR DRIVERS</div>
          <h2 className="display mt-3 text-[34px] leading-[1.05] sm:text-[40px]">Turn your car into opportunity.</h2>
          <p className="mt-4 max-w-[460px] text-[15.5px] leading-[1.6] text-[#d2ebdc]">
            Become a 9jaRide Driver and connect with riders who need to get somewhere. Go online when you are ready, accept the trips you want, and see exactly what each trip pays.
          </p>
          <ul className="mt-6 flex max-w-[470px] list-none flex-col gap-[11px] p-0 text-[14.5px] leading-[1.5]">
            {POINTS.map(([b, t]) => (
              <li key={b} className="flex items-start gap-3">
                <span className="flex h-[22px] w-[22px] flex-none items-center justify-center rounded-full bg-neon">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#06130c" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 12l5 5 9-10" />
                  </svg>
                </span>
                <span>
                  <b>{b}</b> {t}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-[30px] flex flex-wrap gap-2.5">
            <Link href="/drive/" className="btn btn-neon px-6 py-[13px] text-[14.5px]">
              Become a Driver <Arrow />
            </Link>
            <Link href="/drive/#requirements" className="btn border border-white/40 px-5 py-3 text-[14.5px] hover:border-neon hover:bg-neon/10">
              Driver requirements
            </Link>
          </div>
        </Reveal>

        <Reveal delay={140} className="flex min-w-0 flex-[1_1_460px] justify-center">
          <div className="relative h-[560px] w-[470px] max-w-full flex-none">
            <div className="absolute right-0 top-0 h-[560px] w-[350px] overflow-hidden rounded-[20px] shadow-[0_30px_70px_rgba(0,0,0,.35)] max-sm:w-[78%]">
              <Image src="/images/car-driving.jpg" alt="A 9jaRide Pro driver at the wheel of a green car in the city" fill sizes="350px" className="object-cover" style={{ objectPosition: "62% 50%" }} />
              <div className="absolute inset-x-0 bottom-0 h-[150px]" style={{ background: "linear-gradient(180deg,rgba(6,19,12,0),rgba(6,19,12,.7))" }} />
            </div>
            <div className="absolute left-0 top-0 box-border h-[560px] w-[290px] rounded-[42px] border border-white/20 bg-[#0b1812] p-2.5 shadow-[0_44px_100px_rgba(0,0,0,.5)]">
              <div className="relative box-border h-full w-full overflow-hidden rounded-[33px] bg-[#0b1f15] px-3.5 pb-3.5 pt-10 text-[#eaf5ee]">
                <div className="absolute left-1/2 top-[9px] -ml-[38px] h-[21px] w-[76px] rounded-[11px] bg-black" />
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[11px] font-medium text-quiet">Today</div>
                    <div className="display text-[27px]">&#8358;{earned.toLocaleString("en-NG")}</div>
                  </div>
                  <button type="button" aria-pressed={online} aria-label="Go online or offline" onClick={() => setOnline(!online)} className="flex cursor-pointer items-center gap-[7px] py-1.5 pl-1.5">
                    <span className={`text-[11px] font-bold ${online ? "text-neon" : "text-quiet"}`}>{online ? "Online" : "Offline"}</span>
                    <span className={`relative h-[18px] w-8 rounded-[9px] transition-colors ${online ? "bg-neon" : "bg-[#3a4a41]"}`}>
                      <span className={`absolute top-[3px] h-3 w-3 rounded-full transition-all ${online ? "left-[17px] bg-night" : "left-[3px] bg-[#93aa9c]"}`} />
                    </span>
                  </button>
                </div>
                <div className="mt-3 flex gap-1.5">
                  {[["Trips", "7"], ["Online", "5.2 h"], ["Rating", "4.9"]].map(([l, v]) => (
                    <div key={l} className={box}>
                      <div className="text-[10.5px] font-medium text-quiet">{l}</div>
                      <div className="text-base font-bold">{v}</div>
                    </div>
                  ))}
                </div>

                <div className="mt-3 rounded-[13px] bg-[#12301f] px-3 pb-[9px] pt-[11px]">
                  <div className="flex items-end justify-between">
                    <div>
                      <div className="text-[10px] font-bold tracking-[.1em] text-quiet">THIS WEEK</div>
                      <div className="display mt-px text-[17px]">&#8358;49,500</div>
                    </div>
                    <span className="rounded-[5px] bg-neon/[.14] px-[7px] py-[3px] text-[10px] font-bold text-neon">&uarr; 12% on last week</span>
                  </div>
                  <div className="relative mt-2.5 h-[84px]">
                    {[18, 40, 62].map((t) => (
                      <div key={t} className="absolute inset-x-0 border-t border-dashed border-white/10" style={{ top: t }} />
                    ))}
                    <div
                      className="absolute z-[2] w-14 rounded-md bg-[#eaf5ee] py-[3px] text-center text-[10px] font-extrabold text-night transition-all duration-200"
                      style={{ top: -4, left: `calc(${(((pick + 0.5) / 7) * 100).toFixed(2)}% - 28px)` }}
                    >
                      &#8358;{DAYS[pick][1].toLocaleString("en-NG")}
                    </div>
                    <div className="absolute inset-x-0 bottom-4 top-0 flex items-end gap-[7px]">
                      {DAYS.map(([d, v], i) => (
                        <button
                          key={i}
                          type="button"
                          aria-label={`${d}: ${v} naira`}
                          onMouseEnter={() => setPick(i)}
                          onClick={() => setPick(i)}
                          className="flex h-full flex-1 cursor-pointer items-end"
                        >
                          <span
                            className="bar-col block w-full rounded-t-[4px] rounded-b-sm transition-colors"
                            style={{
                              height: `${Math.max(8, Math.round((v / TOP) * 100))}%`,
                              background: i === pick ? "linear-gradient(180deg,#01ff07,#0bb02a)" : "linear-gradient(180deg,#3b8559,#25573d)",
                              animationDelay: `${i * 0.07}s`,
                            }}
                          />
                        </button>
                      ))}
                    </div>
                    <div className="absolute inset-x-0 bottom-0 flex gap-[7px]">
                      {DAYS.map(([d], i) => (
                        <div key={i} className={`flex-1 text-center text-[9.5px] ${i === pick ? "font-bold text-[#eaf5ee]" : "font-medium text-quiet"}`}>
                          {d}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-3 rounded-[15px] border border-neon bg-[#0f3a24] p-3 shadow-[0_12px_30px_rgba(0,0,0,.4)]" style={{ animation: "sheet 0.6s ease-out both" }}>
                  <div className="flex items-center justify-between">
                    <span className="text-[10.5px] font-bold tracking-[.1em] text-neon">NEW TRIP REQUEST</span>
                    <span className="text-[11px] font-medium text-quiet">1.2 km away</span>
                  </div>
                  <div className="mt-[9px] flex items-center gap-[9px]">
                    <div className="flex flex-col items-center gap-[3px]">
                      <span className="h-[7px] w-[7px] rounded-full bg-neon" />
                      <span className="h-3.5 w-0.5 bg-white/25" />
                      <span className="h-[7px] w-[7px] rounded-sm bg-dest" />
                    </div>
                    <div className="flex-1 text-xs font-medium leading-[1.7]">
                      Ikeja City Mall
                      <br />
                      Yaba, Herbert Macaulay Way
                    </div>
                    <div className="text-right">
                      <div className="text-base font-bold">&#8358;2,650</div>
                      <div className="text-[10px] text-quiet">est. fare</div>
                    </div>
                  </div>
                  <div className="mt-2.5 h-[3px] overflow-hidden rounded-sm bg-white/10">
                    <div className="h-full origin-left bg-neon" style={{ animation: "countdown 7s linear infinite" }} />
                  </div>
                  <div className="mt-2.5 flex gap-[7px]">
                    <div className="flex-1 rounded-[10px] border border-white/20 p-[9px] text-center text-xs font-semibold">Decline</div>
                    <div className="flex-[2] rounded-[10px] bg-neon p-[9px] text-center text-[12.5px] font-bold text-night">Accept</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="anim-float absolute right-4 top-[70px] hidden rounded-[14px] border border-white/15 bg-night/95 px-3.5 py-[11px] shadow-[0_18px_44px_rgba(0,0,0,.4)] sm:block">
              <div className="text-[10.5px] font-bold tracking-[.1em] text-quiet">NAVIGATION</div>
              <div className="mt-0.5 text-[13.5px] font-bold">To pickup &middot; 3 min</div>
            </div>
            <div className="anim-float-b absolute bottom-[34px] right-4 hidden rounded-[14px] border border-neon/40 bg-night/95 px-3.5 py-[11px] shadow-[0_18px_44px_rgba(0,0,0,.4)] sm:block">
              <div className="text-[10.5px] font-bold tracking-[.1em] text-quiet">ACCEPTANCE</div>
              <div className="mt-0.5 text-[17px] font-bold text-neon">Great pace</div>
            </div>
          </div>
        </Reveal>
      </div>
      <style>{`@keyframes countdown{from{transform:scaleX(1)}to{transform:scaleX(0)}}`}</style>
    </section>
  );
}
