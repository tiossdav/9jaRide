import Image from "next/image";
import { Reveal } from "@/components/ui/Reveal";
import Link from "next/link";
import { SITE } from "@/lib/site";

const COLS: { head: string; links: [string, string][] }[] = [
  { head: "COMPANY", links: [["About", "/#about"], ["Contact", `mailto:${SITE.email}`]] },
  { head: "RIDE", links: [["Safety", "/#safety"], ["How a ride works", "/#ride"], ["Download app", "/#app"]] },
  { head: "DRIVE", links: [["Become a Driver", "/drive/"], ["Driver requirements", "/drive/#requirements"], ["Driver support", `mailto:${SITE.email}?subject=Driver%20support`]] },
  { head: "SUPPORT", links: [["Help center", "/#help"], ["Contact support", `mailto:${SITE.email}`], ["Safety support", `mailto:${SITE.email}?subject=Safety`]] },
];

const link = "block py-[5px] text-[13.5px] text-soft transition hover:translate-x-0.5 hover:text-neon";

export function Footer() {
  return (
    <footer id="help" className="border-t border-white/10 bg-night pb-7 pt-16 text-[#eaf5ee]">
      <div className="mx-auto max-w-(--wrap) px-5 sm:px-7 lg:px-[38px]">
        <Reveal delay={0} className="grid grid-cols-2 gap-7 md:grid-cols-[1.6fr_repeat(4,1fr)]">
          <div className="col-span-2 md:col-span-1">
            <Link href="/" aria-label="9jaRide Pro home" className="block">
              <Image src="/images/logo.png" alt="9jaRide Pro" width={800} height={321} className="h-11 w-auto" />
            </Link>
            <p className="mt-3.5 max-w-[240px] text-[13.5px] leading-[1.6] text-quiet">Modern mobility, built in Nigeria. Safe, reliable rides, wherever the journey goes.</p>
          </div>
          {COLS.map((c) => (
            <div key={c.head}>
              <div className="mb-2.5 text-[11px] font-bold tracking-[.12em] text-neon">{c.head}</div>
              {c.links.map(([label, href]) =>
                href.startsWith("mailto:") ? (
                  <a key={label} href={href} className={link}>
                    {label}
                  </a>
                ) : (
                  <Link key={label} href={href} className={link}>
                    {label}
                  </Link>
                ),
              )}
            </div>
          ))}
        </Reveal>

        <div className="mt-[52px] flex flex-wrap items-center justify-between gap-[18px] border-t border-white/10 pt-[22px] text-[12.5px] text-[#6f8878]">
          <span>&copy; {new Date().getFullYear()} 9jaRide. All rights reserved. Made in Nigeria.</span>
          <span className="flex flex-wrap gap-[22px]">
            <Link href="/privacy/" className="text-soft hover:text-white">Privacy</Link>
            <Link href="/terms/" className="text-soft hover:text-white">Terms</Link>
          </span>
        </div>
      </div>
    </footer>
  );
}
