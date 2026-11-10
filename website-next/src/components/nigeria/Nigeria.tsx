"use client";

import Image from "next/image";
import { useState } from "react";
import { Reveal } from "@/components/ui/Reveal";

type City = { name: string; x: number; y: number; a: "start" | "middle" | "end"; dx: number; dy: number; tag: string; text: string };

// positions are where each city really is on the map image (1100 x 906); dx and dy place the name
const CITIES: City[] = [
  { name: "Lagos", x: 114.2, y: 663.5, a: "middle", dx: 0, dy: 44, tag: "Where many journeys begin", text: "Bridges, mainland to island, markets to malls. A city that never stops moving." },
  { name: "Ibadan", x: 161.1, y: 592.4, a: "end", dx: -20, dy: 8, tag: "The big inland city", text: "Campuses, markets and long hilltop roads, a city that rewards a driver who knows the way." },
  { name: "Ilorin", x: 211.0, y: 499.4, a: "start", dx: 20, dy: 8, tag: "A gateway between north and south", text: "A crossroads city where journeys from many regions meet." },
  { name: "Abuja", x: 446.8, y: 450.3, a: "end", dx: -20, dy: -14, tag: "The capital", text: "Planned roads, government offices and airport runs, a city that needs dependable rides." },
  { name: "Kaduna", x: 450.0, y: 329.9, a: "start", dx: 20, dy: 8, tag: "A hub in the north", text: "Connecting commuters and travellers across the north." },
  { name: "Kano", x: 545.5, y: 204.0, a: "start", dx: 20, dy: 8, tag: "A commercial heart", text: "One of Nigeria's great trading cities, busy from the first light of morning." },
  { name: "Benin City", x: 298.2, y: 679.3, a: "middle", dx: 0, dy: -24, tag: "The gateway of the south-south", text: "A historic city with a lively everyday rhythm." },
  { name: "Enugu", x: 455.2, y: 669.0, a: "start", dx: 20, dy: 8, tag: "The coal city", text: "Hills, universities and a growing urban centre in the south-east." },
  { name: "Port Harcourt", x: 414.9, y: 805.6, a: "end", dx: -20, dy: 8, tag: "The garden city", text: "Business, energy and a busy waterfront, with people always on the move." },
];

const LINKS = [["Lagos", "Ibadan"], ["Ibadan", "Ilorin"], ["Ilorin", "Abuja"], ["Abuja", "Kaduna"], ["Kaduna", "Kano"], ["Lagos", "Benin City"], ["Benin City", "Enugu"], ["Enugu", "Abuja"], ["Enugu", "Port Harcourt"]];
const at = (n: string) => CITIES.find((c) => c.name === n)!;

// each route bows a little to one side, like a flight path, so it reads as a line between two places
const ARCS = LINKS.map(([from, to], i) => {
  const a = at(from), b = at(to);
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  const bow = Math.min(34, len * 0.16) * (i % 2 ? 1 : -1);
  const cx = mx + (-dy / len) * bow, cy = my + (dx / len) * bow;
  return { d: `M${a.x} ${a.y} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x} ${b.y}`, dur: `${5 + (i % 4)}s`, delay: `${i * 0.25}s` };
});

export function Nigeria() {
  const [on, setOn] = useState(0);
  const cur = CITIES[on];

  return (
    <section id="about" className="relative overflow-hidden bg-night py-[76px] text-[#eaf5ee]">
      <div className="relative mx-auto max-w-(--wrap) px-5 sm:px-7 lg:px-[38px]">
        <Reveal className="flex flex-wrap items-end justify-between gap-9">
          <div className="max-w-[560px]">
            <div className="eyebrow text-neon">ACROSS NIGERIA</div>
            <h2 className="display mt-3 text-[34px] leading-[1.1]">Built for how Nigeria moves.</h2>
          </div>
          <p className="m-0 max-w-[380px] text-[15px] leading-[1.6] text-soft">
            People move between cities, markets, campuses and neighbourhoods every day. 9jaRide is being built to connect all of it, one city at a time.
          </p>
        </Reveal>

        <Reveal delay={100} className="mt-[34px] flex flex-wrap items-center gap-9">
          <div className="flex min-w-0 flex-[1_1_600px] justify-center">
            <div className="relative w-full max-w-[660px] overflow-hidden rounded-[14px] border border-white/10 leading-[0]">
              <Image src="/images/nigeria-map.jpg" alt="A map of Nigeria and its neighbours, with the main cities joined by routes" width={1100} height={906} className="block h-auto w-full" />
              <svg viewBox="0 0 1100 906" className="absolute inset-0 h-full w-full" aria-hidden="true">
                {ARCS.map((a, i) => (
                  <g key={i}>
                    <path d={a.d} fill="none" stroke="#021006" strokeOpacity=".75" strokeWidth="10" strokeLinecap="round" />
                    <path className="draw-line" pathLength={1} style={{ animationDelay: a.delay }} d={a.d} fill="none" stroke="#01ff07" strokeWidth="4.6" strokeLinecap="round" />
                    <g className="moving">
                      <circle r="9" fill="#021006" stroke="#fff" strokeWidth="3" />
                      <animateMotion dur={a.dur} repeatCount="indefinite" path={a.d} />
                    </g>
                  </g>
                ))}
                {CITIES.map((c, i) => (
                  <g key={c.name}>
                    {i === on && (
                      <circle cx={c.x} cy={c.y} r="14" fill="#01ff07" fillOpacity=".5">
                        <animate attributeName="r" values="14;46;14" dur="2.2s" repeatCount="indefinite" />
                        <animate attributeName="fill-opacity" values=".5;0;.5" dur="2.2s" repeatCount="indefinite" />
                      </circle>
                    )}
                    <circle cx={c.x} cy={c.y} r={i === on ? 15 : 10} fill={i === on ? "#01ff07" : "#ffffff"} stroke="#021006" strokeWidth="5" />
                    <text
                      x={c.x + c.dx}
                      y={c.y + c.dy}
                      textAnchor={c.a}
                      fontFamily="Figtree,sans-serif"
                      fontSize={i === on ? 29 : 25}
                      fontWeight="700"
                      fill={i === on ? "#01ff07" : "#ffffff"}
                      paintOrder="stroke"
                      stroke="#021006"
                      strokeWidth="7"
                      strokeLinejoin="round"
                    >
                      {c.name}
                    </text>
                  </g>
                ))}
              </svg>
              <div className="absolute bottom-1.5 left-2 text-[10px] leading-[1.2] text-[#eaf5ee]/70">&copy; OpenStreetMap contributors</div>
            </div>
          </div>

          <div className="min-w-0 flex-[1_1_340px]">
            <div className="text-[11px] font-bold tracking-[.12em] text-quiet">EXPLORE THE NETWORK</div>
            <div className="mt-3.5 flex flex-wrap gap-2">
              {CITIES.map((c, i) => (
                <button
                  key={c.name}
                  type="button"
                  aria-pressed={i === on}
                  onClick={() => setOn(i)}
                  onMouseEnter={() => setOn(i)}
                  className={`cursor-pointer rounded-md border px-3.5 py-2 text-[13px] font-semibold transition hover:-translate-y-px ${
                    i === on ? "border-neon bg-neon text-[#021006]" : "border-white/20 bg-transparent text-[#eaf5ee]"
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>
            <div className="mt-[22px] min-h-[128px] rounded-[14px] border border-neon/25 bg-panel px-[22px] py-5" aria-live="polite">
              <div className="display text-2xl">{cur.name}</div>
              <div className="mt-0.5 text-[13px] font-semibold text-neon">{cur.tag}</div>
              <p className="mt-2.5 text-sm leading-[1.55] text-soft">{cur.text}</p>
            </div>
            <p className="mt-4 text-xs leading-[1.5] text-[#6f8878]">
              The routes show the connections we are building toward, not where rides run today. Availability depends on where drivers have joined; the app always shows you what is available near you.
            </p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
