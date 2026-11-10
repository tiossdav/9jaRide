"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { Reveal } from "@/components/ui/Reveal";
import routes from "@/lib/routes.json";

type Route = { d: string; start: number[]; end: number[] };
const ROUTES = routes as Route[];

const TAGS = ["SAFETY FIRST", "LIVE TRACKING", "TRANSPARENT PRICING", "RELIABLE MOBILITY", "LOCAL UNDERSTANDING"];
const DOT = ["#7cff80", "#01ff07", "#f2c14e", "#8fd1ff", "#ffa66b"];
const COPY = [
  ["Safety first", "Verified Drivers, plate checks and SOS in one tap."],
  ["Live tracking", "Follow the car, distance and time to go."],
  ["Transparent pricing", "See the fare before you ride, a receipt after."],
  ["Reliable mobility", "Now or scheduled, one-off or every week."],
  ["Local understanding", "Landmarks, naira, cash or wallet."],
];
const POOL: [string, string, number][] = [
  ["Driver verified", "Tunde A. cleared for trips", 0],
  ["Trip started", "Maryland to Ikeja, in transit", 1],
  ["Fare shown first", "₦2,400 – 2,900 before booking", 2],
  ["Ride scheduled", "Every weekday, 7:30 am", 3],
  ["Landmark found", "Computer Village, near you", 4],
  ["Driver arriving", "Amaka O. is 2 min away", 1],
  ["Plate matched", "KJA-482AB checked at pickup", 0],
  ["Receipt sent", "Trip to Yaba, ₦1,950", 2],
  ["Trip completed", "Surulere to Airport Road", 3],
  ["Cash or wallet", "Paid in cash, receipt saved", 4],
];

type Ev = { id: number; title: string; text: string; tagIndex: number; at: number };
type S = {
  tick: number; trips: number; drivers: number; pickup: number; safety: number; arriving: number;
  tripsHist: number[]; capHist: number[]; pickHist: number[]; safeHist: number[];
  events: Ev[]; nextId: number; tag: number; clock: string;
};

const INITIAL: S = {
  tick: 0, trips: 34, drivers: 96, pickup: 3.8, safety: 1284, arriving: 7,
  tripsHist: [30, 31, 33, 32, 34, 35, 33, 34, 36, 35, 34, 33, 35, 34, 34],
  capHist: [92, 93, 95, 94, 96, 97, 96, 95, 96, 98, 97, 96, 95, 96, 96],
  pickHist: [4.1, 4.0, 3.9, 4.0, 3.8, 3.8, 3.9, 3.7, 3.8, 3.8, 3.7, 3.8, 3.9, 3.8, 3.8],
  safeHist: [1250, 1256, 1259, 1262, 1266, 1270, 1272, 1275, 1277, 1279, 1280, 1281, 1282, 1283, 1284],
  events: [], nextId: 1, tag: 1, clock: "",
};

function spark(a: number[]) {
  const lo = Math.min(...a), hi = Math.max(...a), span = Math.max(1e-6, hi - lo);
  return a.map((v, i) => `${((i * 90) / (a.length - 1)).toFixed(1)},${(27 - ((v - lo) / span) * 24).toFixed(1)}`).join(" ");
}

function step(s: S): S {
  const tick = s.tick + 1;
  const walk = (v: number, d: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(hi, v + Math.round((Math.sin(tick * 1.7 + d) + Math.cos(tick * 0.9 + d * 2)) * 1.2)));
  const trips = walk(s.trips, 1, 22, 46);
  const drivers = walk(s.drivers, 5, 84, 118);
  const pickup = Math.round((3.8 + Math.sin(tick / 4) * 0.5 + Math.cos(tick / 7) * 0.2) * 10) / 10;
  const safety = s.safety + 1 + (tick % 3 === 0 ? 1 : 0);
  const push = (a: number[], v: number) => a.slice(-14).concat([v]);
  const next: S = {
    ...s, tick, trips, drivers, pickup, safety, arriving: 5 + ((tick * 3) % 5),
    clock: new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    tripsHist: push(s.tripsHist, trips), capHist: push(s.capHist, drivers), pickHist: push(s.pickHist, pickup), safeHist: push(s.safeHist, safety),
  };
  if (tick % 2 === 0) {
    const p = POOL[(tick * 7 + Math.floor(tick / 5)) % POOL.length];
    next.events = [{ id: s.nextId, title: p[0], text: p[1], tagIndex: p[2], at: tick }, ...s.events].slice(0, 6);
    next.nextId = s.nextId + 1;
    next.tag = p[2];
  }
  return next;
}

/** A simulated live view of a connected city, labelled as a simulation, with the five reasons lit as they happen. */
export function WhyDashboard() {
  const [s, setS] = useState<S>(() => {
    // a few events to start with so the panel is never empty, also in the static page
    let x = INITIAL;
    for (let i = 0; i < 8; i++) x = step(x);
    return { ...x, clock: "" };
  });
  const [pin, setPin] = useState<number | null>(null);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // the clock is left empty in the pre-built page; it is filled in just after the page comes alive (a timer, so the update is not made while the effect runs)
    const first = setTimeout(() => setS((x) => ({ ...x, clock: new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Lagos" }) })), 0);
    if (reduce) return () => clearTimeout(first);
    const t = setInterval(() => setS(step), 1200);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);

  const lit = pin !== null ? pin : s.tag;
  const kpis = [
    ["TRIPS IN PROGRESS", String(s.trips), s.tripsHist],
    ["DRIVERS ONLINE", String(s.drivers), s.capHist],
    ["AVERAGE PICKUP", `${s.pickup.toFixed(1)} min`, s.pickHist],
    ["SAFETY CHECKS TODAY", s.safety.toLocaleString("en-NG"), s.safeHist],
  ] as const;

  return (
    <section id="why" className="bg-paper py-[76px] text-ink">
      <div className="mx-auto max-w-(--wrap) px-5 sm:px-7 lg:px-[38px]">
        <Reveal className="flex flex-wrap items-end justify-between gap-[30px]">
          <div className="max-w-[560px]">
            <div className="eyebrow text-brand">WHY 9JARIDE</div>
            <h2 className="display mt-3 text-[34px] leading-[1.1]">A better way to get around, made for here.</h2>
          </div>
          <p className="m-0 max-w-[380px] text-[15px] leading-[1.6] text-[#4a6153]">
            Here is the idea in motion: a simulated live view of a connected city, and the five reasons riders and drivers stay.
          </p>
        </Reveal>

        <Reveal className="mt-[34px] overflow-hidden rounded-2xl border border-line bg-night text-[#eaf5ee] shadow-[0_30px_70px_rgba(8,50,28,.18)]">
          <div className="flex flex-wrap items-center gap-3 border-b border-line px-[18px] py-[13px]">
            <span className="anim-blink h-2 w-2 rounded-full bg-neon" />
            <span className="text-[13px] font-bold">Live</span>
            <span className="text-[13px] text-quiet">9jaRide city view</span>
            <span className="rounded-[5px] bg-white/[.07] px-2 py-[3px] text-[10.5px] font-bold tracking-[.08em] text-soft">SIMULATED</span>
            <span className="flex-1" />
            <span className="text-[12.5px] font-semibold tabular-nums text-soft">{s.clock} WAT</span>
          </div>

          <div className="grid grid-cols-2 border-b border-line lg:grid-cols-4">
            {kpis.map(([label, value, hist]) => (
              <div key={label} className="flex items-center justify-between gap-2.5 border-r border-line px-[18px] py-4 last:border-r-0 max-lg:odd:border-r max-lg:[&:nth-child(-n+2)]:border-b">
                <div>
                  <div className="text-[11px] font-semibold tracking-[.04em] text-quiet">{label}</div>
                  <div className="display mt-0.5 text-[24px] tabular-nums sm:text-[27px]">{value}</div>
                </div>
                <svg viewBox="0 0 90 30" className="hidden h-[30px] w-[90px] flex-none sm:block" aria-hidden="true">
                  <polyline points={spark(hist as number[])} fill="none" stroke="#01ff07" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                </svg>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap">
            <div className="relative h-[300px] min-w-0 flex-[1.7_1_560px] overflow-hidden bg-[#09140e] sm:h-[410px]">
              <Image src="/images/lagos-map.jpg" alt="A map of Lagos with trips under way" fill sizes="(min-width:1024px) 700px, 100vw" className="object-cover" />
              <svg viewBox="0 0 1100 700" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden="true">
                {ROUTES.map((r, i) => (
                  <g key={i}>
                    <path d={r.d} fill="none" stroke="#021006" strokeOpacity=".7" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
                    <path d={r.d} fill="none" stroke="#01ff07" strokeOpacity=".7" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
                    <circle cx={r.start[0]} cy={r.start[1]} r="8" fill="#01ff07">
                      <animate attributeName="r" values="8;26;8" dur="3s" begin={`-${i * 4}s`} repeatCount="indefinite" />
                      <animate attributeName="fill-opacity" values=".5;0;.5" dur="3s" begin={`-${i * 4}s`} repeatCount="indefinite" />
                    </circle>
                    <circle cx={r.start[0]} cy={r.start[1]} r="8" fill="#01ff07" stroke="#021006" strokeWidth="3.5" />
                    <rect x={r.end[0]} y={r.end[1]} width="16" height="16" rx="4" fill="#ff7a2f" stroke="#021006" strokeWidth="3.5" transform="translate(-8 -8)" />
                    <g className="moving">
                      <circle r="9" fill="#021006" stroke="#fff" strokeWidth="3" />
                      <circle r="3" fill="#01ff07" />
                      <animateMotion dur={`${22 + i * 5}s`} begin={`-${i * 4}s`} repeatCount="indefinite" path={r.d} />
                    </g>
                  </g>
                ))}
              </svg>
              <div className="absolute left-3 top-3 flex gap-2">
                <span className="rounded-lg border border-white/10 bg-night/90 px-2.5 py-1.5 text-[11.5px] font-semibold">6 trips on the map</span>
                <span className="rounded-lg border border-neon/35 bg-night/90 px-2.5 py-1.5 text-[11.5px] font-semibold text-neon">{s.arriving} Drivers arriving</span>
              </div>
              <div className="absolute bottom-2 left-3 text-[10px] text-[#eaf5ee]/70">Map data &copy; OpenStreetMap contributors</div>
            </div>

            <div className="flex h-[300px] min-w-0 flex-[1_1_340px] flex-col overflow-hidden border-line max-sm:border-t sm:h-[410px] lg:border-l">
              <div className="border-b border-line px-4 py-3 text-[11px] font-bold tracking-[.1em] text-quiet">LIVE ACTIVITY</div>
              <ul className="m-0 flex-1 list-none overflow-hidden p-0 py-1" aria-live="off">
                {s.events.map((e) => (
                  <li key={e.id} className="anim-enter flex gap-[11px] border-b border-[#0f2418] px-4 py-2.5">
                    <span className="mt-[5px] h-2 w-2 flex-none rounded-full" style={{ background: DOT[e.tagIndex] }} />
                    <div className="min-w-0 flex-1">
                      <div className="flex justify-between gap-2">
                        <span className="text-[13px] font-bold">{e.title}</span>
                        <span className="whitespace-nowrap text-[11px] text-[#6f8878]">{(s.tick - e.at) * 1.2 < 2 ? "just now" : `${Math.round((s.tick - e.at) * 1.2)}s ago`}</span>
                      </div>
                      <div className="mt-px text-[12.5px] text-soft">{e.text}</div>
                      <div className="mt-[5px] text-[10.5px] font-bold tracking-[.06em] text-neon">{TAGS[e.tagIndex]}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-3 lg:grid-cols-5">
            {COPY.map(([t, x], i) => (
              <div
                key={t}
                onMouseEnter={() => setPin(i)}
                onMouseLeave={() => setPin(null)}
                className="px-4 py-3.5 transition hover:-translate-y-0.5"
                style={{ background: i === lit ? "#0d2a18" : "#06130c", boxShadow: `inset 0 -2px 0 ${i === lit ? "#01ff07" : "transparent"}` }}
              >
                <div className="text-[13.5px] font-bold" style={{ color: i === lit ? "#01ff07" : "#eaf5ee" }}>{t}</div>
                <div className="mt-1 text-xs leading-[1.5] text-soft">{x}</div>
              </div>
            ))}
          </div>
        </Reveal>
        <p className="mt-3.5 text-xs text-[#6b7f72]">Everything in this panel is a simulation to show how 9jaRide works. The numbers, names and trips are examples, not real data.</p>
      </div>
    </section>
  );
}
