"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { NAV } from "@/lib/site";
import { CarIcon } from "@/components/ui/icons";

/** Sits over the hero, becomes a compact solid bar once you scroll, and opens a full-screen menu on phones. */
export function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <>
      <header
        className={`fixed inset-x-0 top-0 z-50 transition-all duration-300 ${
          scrolled ? "border-b border-white/10 bg-night/90 py-2 backdrop-blur-md lg:py-3" : "bg-transparent py-4 lg:py-5"
        }`}
      >
        <div className="mx-auto flex max-w-(--wrap) items-center gap-7 px-5 sm:px-7 lg:px-[38px]">
          <Link href="/" aria-label="9jaRide Pro home" className="block shrink-0">
            <Image src="/images/logo.png" alt="9jaRide Pro" width={800} height={321} priority className={`w-auto transition-all duration-300 ${scrolled ? "h-9 lg:h-14" : "h-11 lg:h-[72px]"}`} />
          </Link>
          <nav aria-label="Main" className="ml-2 hidden flex-1 gap-[26px] text-sm font-medium lg:ml-6 lg:flex lg:gap-9 lg:text-[16px]">
            {NAV.map((n) => (
              <Link key={n.label} href={n.href} className="text-[#c4d4c9] transition-colors hover:text-white">
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2.5 lg:ml-0">
            <Link href="/#app" className="btn btn-line hidden px-4 py-[9px] text-[13.5px] sm:inline-flex lg:px-6 lg:py-3 lg:text-[15.5px]">
              Download App
            </Link>
            <Link href="/#app" className="btn btn-neon px-[18px] py-2.5 text-[13.5px] lg:px-7 lg:py-3.5 lg:text-[15.5px]">
              <CarIcon size={17} />
              Book a Ride
            </Link>
            <button
              type="button"
              aria-label="Open menu"
              aria-expanded={open}
              onClick={() => setOpen(true)}
              className="flex h-11 w-11 items-center justify-center rounded-md border border-white/20 lg:hidden"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#eaf5ee" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      {open && (
        <div role="dialog" aria-modal="true" aria-label="Menu" className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-night px-4 pb-6 pt-3 text-[#eaf5ee] lg:hidden">
          <div className="pointer-events-none absolute -bottom-32 -right-32 h-[400px] w-[400px] rounded-full" style={{ background: "radial-gradient(closest-side,rgba(1,255,7,.16),rgba(1,255,7,0) 70%)" }} />
          <div className="relative flex items-center justify-between">
            <Image src="/images/logo.png" alt="9jaRide Pro" width={800} height={321} className="h-9 w-auto" />
            <button type="button" aria-label="Close menu" onClick={() => setOpen(false)} className="flex h-12 w-12 items-center justify-center rounded-md border border-white/20">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#eaf5ee" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <nav className="relative flex flex-1 flex-col justify-center">
            {NAV.map((n, i) => (
              <Link
                key={n.label}
                href={n.href}
                onClick={() => setOpen(false)}
                className="display anim-rise flex items-center justify-between border-b border-white/10 px-0.5 py-[15px] text-[28px] last:border-b-0"
                style={{ animationDelay: `${0.05 + i * 0.05}s` }}
              >
                {n.label}
                <span className="text-xl text-neon">&rarr;</span>
              </Link>
            ))}
          </nav>
          <div className="relative flex flex-col gap-2">
            <Link href="/drive/" onClick={() => setOpen(false)} className="btn btn-neon min-h-[50px] text-[15px]">
              Become a Driver
            </Link>
            <Link href="/#app" onClick={() => setOpen(false)} className="btn btn-line min-h-[50px] text-[15px]">
              Download App
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
