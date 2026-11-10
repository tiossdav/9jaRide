"use client";

import Image from "next/image";
import { useState } from "react";
import { Reveal } from "@/components/ui/Reveal";

const ROUTE =
  "M170.3 62.5 L169.2 60.0 L167.7 57.7 L170.7 55.0 L173.4 53.1 L175.4 51.6 L169.6 55.2 L167.5 56.6 L165.2 58.2 L162.8 60.3 L160.3 62.5 L158.1 64.8 L155.2 68.6 L153.2 71.6 L150.0 77.0 L148.3 80.0 L146.2 83.6 L145.0 85.9 L143.3 88.2 L140.6 91.3 L137.4 94.3 L133.7 96.9 L130.6 98.8 L128.2 100.3 L125.1 102.1 L122.6 104.0 L120.6 105.6 L118.6 107.3 L116.2 109.3 L112.4 113.2 L110.3 115.4 L104.4 121.3 L99.1 127.1 L96.9 129.5 L95.3 131.6 L93.6 134.7 L92.0 138.6 L90.8 141.3 L88.2 148.0 L87.0 151.2 L84.9 155.1 L83.0 157.6 L81.0 159.3 L78.5 160.8 L75.7 162.1 L78.7 161.3 L82.8 164.4 L85.2 166.7";

// where each feature sits on the phone: ax and ay are the spot the line points to, in the 620 x 620 stage
const FEATURES = [
  { t: "Driver verification", s: "Every Driver is checked before they can take a trip.", side: "L", top: 300, ax: 298, ay: 347 },
  { t: "Trip monitoring", s: "The trip is followed on the server, start to finish.", side: "R", top: 120, ax: 421, ay: 287 },
  { t: "SOS support", s: "One tap sends your live location to our safety team.", side: "R", top: 30, ax: 427, ay: 55 },
  { t: "Live trip tracking", s: "Follow the car, distance and time to go.", side: "L", top: 70, ax: 323, ay: 122 },
  { t: "Driver and rider identification", s: "Name, rating, car and plate shown before pickup.", side: "R", top: 450, ax: 420, ay: 481 },
  { t: "Support system", s: "Chat in the app, with our support team behind every trip.", side: "R", top: 300, ax: 400, ay: 397 },
] as const;

const W = 160;

function RiderPhone() {
  return (
    <div className="h-[580px] w-[270px] rounded-[40px] border border-white/15 bg-[#050806] p-2.5 shadow-[0_34px_90px_rgba(0,0,0,.55)]">
      <div className="relative h-full w-full overflow-hidden rounded-[31px] bg-[#0a100c] font-app text-[#f2f5f1]">
        <Image src="/images/ikeja-map.jpg" alt="A street map of Ikeja, Lagos, with the trip route" width={250} height={200} className="absolute left-0 top-0 block h-[200px] w-[250px]" />
        <svg viewBox="0 0 250 200" className="absolute left-0 top-0 h-[200px] w-[250px]" aria-hidden="true">
          <path d={ROUTE} fill="none" stroke="#0a100c" strokeOpacity=".85" strokeWidth="7.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d={ROUTE} fill="none" stroke="#7ad46a" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="170.3" cy="62.5" r="6" fill="#7ad46a" stroke="#0a100c" strokeWidth="3" />
          <rect x="77.2" y="158.7" width="16" height="16" rx="4" fill="#d9631a" stroke="#0a100c" strokeWidth="3" />
          <g className="moving">
            <circle r="9" fill="#0a100c" stroke="#7ad46a" strokeWidth="2.6" />
            <rect x="-4.5" y="-3" width="9" height="6" rx="2" fill="#7ad46a" />
            <animateMotion dur="14s" repeatCount="indefinite" path={ROUTE} />
          </g>
        </svg>

        <div className="anim-sos absolute right-3 top-4 flex items-center gap-[5px] rounded-full border border-[#5a2a2a] bg-[#3a1a1a] px-[11px] py-1.5">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#ff6b6b" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3l10 18H2z" />
            <path d="M12 10v5M12 18.2v.01" />
          </svg>
          <span className="text-[11px] font-extrabold text-[#ff6b6b]">SOS</span>
        </div>

        <div className="absolute inset-x-0 bottom-0 box-border h-[374px] rounded-t-[18px] border-t border-[#243229] bg-[#131b15] p-3">
          <div className="text-sm font-extrabold leading-[1.2]">In transit</div>
          <div className="mt-px text-[10.5px] font-medium text-[#98a99d]">About 9 min to go</div>
          <div className="mt-2 flex gap-2.5 rounded-[10px] bg-[#1c3a21] px-2.5 py-[7px]">
            <div className="flex-1">
              <div className="text-xs font-extrabold text-[#7ad46a]">2.1 km</div>
              <div className="text-[9px] font-medium text-[#98a99d]">Travelled</div>
            </div>
            <div className="flex-1">
              <div className="text-xs font-extrabold text-[#7ad46a]">4.2 km</div>
              <div className="text-[9px] font-medium text-[#98a99d]">Remaining</div>
            </div>
          </div>
          <div className="mt-1.5 flex items-center gap-[5px]">
            <span className="anim-blink h-1.5 w-1.5 rounded-full bg-[#7ad46a]" />
            <span className="text-[9.5px] font-medium text-[#98a99d]">Live location</span>
          </div>
          <div className="mt-[9px] flex items-center gap-[9px]">
            <div className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-[#1c3a21] text-sm font-extrabold text-[#7ad46a]">T</div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-[5px] text-[12.5px] font-extrabold">
                Tunde A.
                <svg width="12" height="12" viewBox="0 0 24 24" aria-label="Verified Driver">
                  <circle cx="12" cy="12" r="11" fill="#7ad46a" />
                  <path d="M7 12l4 4 6-8" fill="none" stroke="#0a100c" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <div className="mt-px flex items-center gap-[3px]">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="#e8762b" aria-hidden="true">
                  <path d="M12 2l3 7 7 .6-5.3 4.7 1.6 7.2L12 17.8 5.7 21.5l1.6-7.2L2 9.6 9 9z" />
                </svg>
                <span className="text-[10.5px] font-semibold text-[#98a99d]">4.9</span>
              </div>
            </div>
          </div>
          <div className="mt-2 flex gap-[7px]">
            {["Call", "Chat"].map((x) => (
              <div key={x} className="flex flex-1 items-center justify-center rounded-[11px] bg-[#1c3a21] py-2">
                <span className="text-[11px] font-bold text-[#7ad46a]">{x}</span>
              </div>
            ))}
          </div>
          <div className="mt-[7px] rounded-[11px] border border-[#243229] py-2 text-center text-[11px] font-bold">Edit destination</div>
          <div className="mt-2 flex items-center rounded-[11px] bg-[#1a251d] px-2.5 py-2">
            <div className="flex-1">
              <div className="text-[11px] font-bold">Black Toyota Camry</div>
              <div className="mt-px text-[9.5px] font-medium text-[#98a99d]">Regular</div>
            </div>
            <div className="rounded-md border-[1.5px] border-[#f2f5f1] px-[7px] py-[3px] text-[11px] font-extrabold tracking-[.06em]">KJA-482AB</div>
          </div>
          <div className="mt-[9px] flex gap-[9px]">
            <div className="flex flex-col items-center py-[3px]">
              <span className="h-2 w-2 rounded-full bg-[#2e8b2e]" />
              <span className="my-[3px] w-0.5 flex-1 bg-[#243229]" />
              <span className="h-2 w-2 rounded-sm bg-[#d9631a]" />
            </div>
            <div className="flex flex-col gap-[9px]">
              <div>
                <div className="text-[8.5px] font-medium tracking-[.1em] text-[#98a99d]">PICKUP</div>
                <div className="text-[10.5px] font-semibold">Ikeja City Mall, Ikeja</div>
              </div>
              <div>
                <div className="text-[8.5px] font-medium tracking-[.1em] text-[#98a99d]">DROP-OFF</div>
                <div className="text-[10.5px] font-semibold">Computer Village, Ikeja</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Safety() {
  const [on, setOn] = useState(0);

  return (
    <section id="safety" className="relative overflow-hidden bg-night py-[76px] text-[#eaf5ee]">
      <div className="mx-auto flex max-w-(--wrap) flex-wrap items-center gap-10 px-5 sm:px-7 lg:px-[38px]">
        <Reveal className="min-w-0 flex-[1_1_400px]">
          <div className="eyebrow text-neon">SAFETY</div>
          <h2 className="display mt-3 max-w-[420px] text-[34px] leading-[1.1]">Your safety matters every kilometre.</h2>
          <p className="mt-3.5 max-w-[420px] text-[15px] leading-[1.6] text-soft">
            Safety is built into every part of a trip, from who picks you up to what happens if something feels wrong. Pick a feature to see where it lives in the app.
          </p>
          <div className="mt-6 flex max-w-[420px] flex-col gap-1.5">
            {FEATURES.map((f, i) => (
              <button
                key={f.t}
                type="button"
                aria-pressed={i === on}
                onClick={() => setOn(i)}
                onMouseEnter={() => setOn(i)}
                className={`flex w-full items-center gap-3 rounded-xl px-[13px] py-[9px] text-left transition hover:translate-x-[3px] ${
                  i === on ? "bg-neon/10 outline outline-1 -outline-offset-1 outline-neon" : "outline outline-1 -outline-offset-1 outline-white/10"
                }`}
              >
                <span className={`h-2 w-2 flex-none rounded-full ${i === on ? "bg-neon" : "bg-white/25"}`} />
                <span className="flex-1">
                  <span className="block text-sm font-semibold">{f.t}</span>
                  <span className="mt-px block text-[12.5px] text-quiet">{f.s}</span>
                </span>
              </button>
            ))}
          </div>
        </Reveal>

        <Reveal delay={140} className="flex min-w-0 flex-[1_1_620px] justify-center">
          {/* small screens: the phone, with the chosen feature shown under it */}
          <div className="flex flex-col items-center gap-5 lg:hidden">
            <RiderPhone />
            <div className="w-full max-w-[320px] rounded-xl border border-neon bg-neon/[.12] px-3 py-2.5" aria-live="polite">
              <div className="text-[13px] font-bold">{FEATURES[on].t}</div>
              <div className="mt-0.5 text-[11.5px] leading-[1.4] text-soft">{FEATURES[on].s}</div>
            </div>
            <div className="text-[10px] text-[#6f8878]">Map data &copy; OpenStreetMap contributors</div>
          </div>

          {/* large screens: the phone with each feature pointing at where it lives */}
          <div className="relative hidden h-[620px] w-[620px] flex-none lg:block">
            <svg viewBox="0 0 620 620" className="pointer-events-none absolute inset-0 h-[620px] w-[620px]" aria-hidden="true">
              {FEATURES.map((f, i) => {
                const x1 = f.side === "L" ? W : 460;
                const color = i === on ? "#01ff07" : "rgba(255,255,255,.28)";
                return (
                  <g key={f.t}>
                    <line x1={x1} y1={f.top + 28} x2={f.ax} y2={f.ay} stroke={color} strokeWidth="1.6" strokeDasharray="3 5" strokeLinecap="round" />
                    <circle cx={f.ax} cy={f.ay} r="4" fill={color} />
                    {i === on && (
                      <circle cx={f.ax} cy={f.ay} r="4" fill="none" stroke="#01ff07" strokeWidth="1.6">
                        <animate attributeName="r" values="4;16;4" dur="1.8s" repeatCount="indefinite" />
                        <animate attributeName="opacity" values=".9;0;.9" dur="1.8s" repeatCount="indefinite" />
                      </circle>
                    )}
                  </g>
                );
              })}
            </svg>
            <div className="absolute left-[175px] top-5">
              <RiderPhone />
            </div>
            <div className="absolute inset-x-0 -bottom-0.5 text-center text-[10px] text-[#6f8878]">Map data &copy; OpenStreetMap contributors</div>
            {FEATURES.map((f, i) => (
              <div
                key={f.t}
                className="absolute box-border rounded-xl border px-3 py-2.5 transition-all duration-300"
                style={{
                  width: W,
                  top: f.top,
                  left: f.side === "L" ? 0 : 460,
                  background: i === on ? "rgba(1,255,7,.12)" : "rgba(9,29,20,.92)",
                  borderColor: i === on ? "#01ff07" : "rgba(255,255,255,.12)",
                  opacity: i === on ? 1 : 0.55,
                  transform: i === on ? "scale(1.03)" : "none",
                }}
              >
                <div className="text-[13px] font-bold">{f.t}</div>
                <div className="mt-0.5 text-[11.5px] leading-[1.4] text-soft">{f.s}</div>
              </div>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}
