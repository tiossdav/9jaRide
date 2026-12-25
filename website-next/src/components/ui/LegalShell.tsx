import { Navbar } from "@/components/navbar/Navbar";
import { Footer } from "@/components/footer/Footer";

/** A plain, readable page for the legal text. */
export function LegalShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <Navbar />
      <main id="main" className="bg-night pb-20 pt-32">
        <div className="mx-auto max-w-[760px] px-5 sm:px-7">
          <div className="eyebrow text-neon">LEGAL</div>
          <h1 className="display mt-3 text-[40px] leading-[1.05] sm:text-[52px]">{title}</h1>
          <div className="mt-8 text-[15.5px] leading-[1.7] text-[#c4d4c9] [&_a]:text-neon [&_a]:underline [&_b]:text-white [&_h2]:display [&_h2]:mb-2 [&_h2]:mt-9 [&_h2]:text-[22px] [&_h2]:text-white [&_li]:mt-2 [&_p]:mt-3 [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:pl-5">
            {children}
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}

/** A detail the company still has to fill in. Highlighted so it cannot be missed. */
export function Todo({ children }: { children: React.ReactNode }) {
  return <mark className="rounded bg-[#f2c14e] px-1 text-night">{children}</mark>;
}

export function Draft({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-[#f2c14e]/50 bg-[#f2c14e]/10 p-4 text-sm text-[#f2e3b0]">{children}</p>;
}

/** A simple table for the legal text: a header row, then the rows. */
export function LegalTable({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="mt-3 overflow-x-auto rounded-lg border border-white/10">
      <table className="w-full min-w-[520px] text-left text-[14px] leading-[1.5]">
        <thead className="bg-white/5 text-soft">
          <tr>{head.map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-white/10 align-top">{r.map((c, j) => <td key={j} className="px-3 py-2">{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
