"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, arrangements as loadArrangements, existingApplication, me, sessionStore, submitApplication } from "@/lib/driverApi";
import type { Arrangement, ExistingApplication } from "@/lib/driverApi";
import { AccountFlow } from "./AccountFlow";
import { DocumentsStep } from "./DocumentsStep";
import { Done, Status, WrongKind } from "./Finish";
import { AboutStep, ArrangementStep, KinStep, VehicleStep } from "./Steps";
import { VERIFY_MESSAGES } from "@/lib/messages";
import { Btn, Buttons, Card, CardHead, Notice, StepList } from "./ui";
import { clearDraft, EMPTY_DRAFT, loadDraft, saveDraft, TakenContext } from "./draft";
import type { Draft } from "./draft";
import { buildApplication } from "./payload";
import { usePictures } from "./usePictures";
import { aboutProblems, arrangementProblems, documentProblems, kinProblems, stepOfField, vehicleProblems } from "./validate";
import type { Problems } from "./validate";

type Stage = "loading" | "account" | "wrong" | "steps" | "done" | "status";

/** The steps after the account, by their position: how you will drive, about you, next of kin, your vehicle, documents. */
const STEP_LABELS = ["How you'll drive", "About you", "Next of kin", "Your vehicle", "Documents"];
/** A business vehicle has no vehicle step: the driver enters nothing about it, an administrator assigns the vehicle and sets the plan. */
const stepsFor = (arrangement: string | undefined) => (arrangement === "business_vehicle" ? [0, 1, 2, 4] : [0, 1, 2, 3, 4]);
const TITLES = [
  { title: "How will you drive with us?", intro: "Pick the one that fits you." },
  { title: "About you", intro: "Your personal information. Everything here must match your documents." },
  { title: "Next of kin", intro: "Someone we can reach in an emergency." },
  { title: "Your vehicle", intro: "" },
  { title: "Upload your documents", intro: "Upload a clear photo of each document. Make sure the details can be read." },
];

/** The whole driver sign-up: account, then five short steps, then the thank-you. Saves into the same database as the driver app. */
export function ApplyFlow() {
  const [stage, setStage] = useState<Stage>("loading");
  const [accountMode, setAccountMode] = useState<"create" | "signin">("create");
  const [liveMode, setLiveMode] = useState<"create" | "signin">("create"); // what the account form is showing right now (it can switch by itself)
  const [step, setStep] = useState(0);
  const [d, setD] = useState<Draft>(EMPTY_DRAFT);
  const [options, setOptions] = useState<Arrangement[] | null>(null);
  const [app, setApp] = useState<ExistingApplication | null>(null);
  const [tried, setTried] = useState(false);
  const [server, setServer] = useState<Problems>({});
  const [taken, setTaken] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const cardTop = useRef<HTMLDivElement>(null);
  const sending = useRef(false);

  const clearServer = useCallback(() => setServer({}), []);
  const set = useCallback((p: Partial<Draft>) => { setD((x) => ({ ...x, ...p })); setServer({}); setNotice(null); }, []);
  const { busyKind, preview, upload } = usePictures(setD, setNotice, clearServer);
  const arr = useMemo(() => options?.find((o) => o.code === d.arrangement) ?? null, [options, d.arrangement]);
  const flow = useMemo(() => stepsFor(d.arrangement), [d.arrangement]);
  const position = flow.indexOf(step); // where this step is in the steps that apply to the chosen way of driving
  const reportTaken = useCallback((field: string, t: boolean) => setTaken((x) => (x[field] === t ? x : { ...x, [field]: t })), []);

  // keep what was typed in this tab
  useEffect(() => { if (stage === "steps") saveDraft(d); }, [d, stage]);

  /** A driver is signed in: find out whether they have already applied, and load the options. */
  const enter = useCallback(async () => {
    try {
      const who = await me();
      if (who.role !== "driver") { sessionStore.clear(); setStage("wrong"); return; }
      const [opts, existing] = await Promise.all([loadArrangements(), existingApplication()]);
      setOptions(opts);
      if (existing) { setApp(existing); setStage("status"); return; }
      setD(loadDraft());
      setStep(0); setTried(false);
      setStage("steps");
    } catch (e) {
      if (e instanceof ApiError && e.code === "session_ended") { setAccountMode("signin"); setStage("account"); return; }
      setNotice((e as Error).message); setStage("account");
    }
  }, []);

  // already signed in on this device: carry on from where they were; otherwise start at the account step
  useEffect(() => {
    void (async () => {
      await Promise.resolve(); // a microtask later, so state is not set while the effect itself is still running
      if (sessionStore.get()) await enter(); else setStage("account");
    })();
  }, [enter]);

  const problems: Problems = useMemo(() => {
    const p = step === 0 ? arrangementProblems(d) : step === 1 ? aboutProblems(d) : step === 2 ? kinProblems(d) : step === 3 ? vehicleProblems(d, arr) : documentProblems(d, arr);
    return { ...p, ...server };
  }, [step, d, arr, server]);
  const shown: Problems = tried ? problems : server;

  const blockedByTaken = step === 1 ? taken.nin || taken.lassdri : step === 4 ? taken.drivers_licence : false;

  function goTo(n: number) { setStep(n); setTried(false); setNotice(null); setTimeout(() => cardTop.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0); }

  function next() {
    setTried(true);
    if (Object.keys(problems).length || blockedByTaken) {
      setNotice(VERIFY_MESSAGES.correct);
      return;
    }
    setNotice(null);
    const nextStep = flow[position + 1];
    if (nextStep !== undefined) goTo(nextStep); else void send();
  }

  // ---- sending
  async function send() {
    if (sending.current) return;
    sending.current = true; setSubmitting(true); setNotice(null);
    try {
      await submitApplication(buildApplication(d, arr));
      clearDraft();
      setStage("done");
      setTimeout(() => cardTop.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
    } catch (e) {
      const err = e as ApiError;
      if (err.code === "session_ended") { setAccountMode("signin"); setStage("account"); setNotice("Your session ended. Sign in to carry on; what you typed is kept."); return; }
      const field = typeof err.body?.field === "string" ? (err.body.field as string) : err.code === "nin_failed" ? "nin" : undefined;
      if (field) { setServer({ [field]: err.message }); goTo(stepOfField(field)); setTried(true); }
      setNotice(err.message || "We could not send your application. Please try again.");
    } finally { sending.current = false; setSubmitting(false); }
  }

  function signOut() { sessionStore.clear(); clearDraft(); setD(EMPTY_DRAFT); setApp(null); setAccountMode("signin"); setStage("account"); }

  // ---- the page
  // A progress bar belongs to a multi-step form and only to it: creating the account and the steps after it. Signing in, the thank-you, the
  // application's status and the other screens show none.
  const labels = ["Your number", ...flow.map((i) => STEP_LABELS[i])];
  const showProgress = stage === "steps" || (stage === "account" && liveMode === "create");
  const current = stage === "steps" ? 1 + position : 0;
  const body = (() => {
    switch (stage) {
      case "loading": return <Card><p className="text-[14px] text-muted" role="status">Loading...</p></Card>;
      case "wrong": return <WrongKind onBack={() => { setAccountMode("create"); setStage("account"); }} />;
      case "status": return app ? <Status app={app} onSignOut={signOut} /> : null;
      case "done": return <Done email={d.email} />;
      case "account": return <>{notice ? <div className="mb-3"><Notice tone="info">{notice}</Notice></div> : null}<AccountFlow key={accountMode} initialMode={accountMode} onModeChange={setLiveMode} onSignedIn={() => void enter()} onWrongKind={() => setStage("wrong")} /></>;
      default: {
        const t = TITLES[step];
        return (
          <Card>
            <CardHead step={position + 2} total={flow.length + 1} title={t.title} intro={step === 3 ? (arr?.asksForOwner ? "Who you are paying for the vehicle." : arr?.asksForVehicle ? "The vehicle is yours." : "") : t.intro} />
            {step === 0 ? <ArrangementStep d={d} set={set} problems={shown} options={options} /> : null}
            {step === 1 ? <AboutStep d={d} set={set} problems={shown} photo={{ preview, busy: busyKind === "selfie", pick: (f) => void upload("selfie", f) }} /> : null}
            {step === 2 ? <KinStep d={d} set={set} problems={shown} /> : null}
            {step === 3 ? <VehicleStep d={d} set={set} problems={shown} arr={arr} /> : null}
            {step === 4 ? <DocumentsStep d={d} set={set} problems={shown} arr={arr} busyKind={busyKind} onUpload={(k, f) => void upload(k, f)} /> : null}
            {notice ? <Notice tone={tried ? "bad" : "info"}>{notice}</Notice> : null}
            <Buttons>
              <Btn kind="ghost" onClick={() => (position <= 0 ? signOut() : goTo(flow[position - 1]))} disabled={submitting}>{position <= 0 ? "Sign out" : "Back"}</Btn>
              <Btn onClick={next} disabled={submitting || !!busyKind || (step === 0 && !options?.length)}>{position < flow.length - 1 ? "Continue" : submitting ? "Sending..." : "Send application"}</Btn>
            </Buttons>
          </Card>
        );
      }
    }
  })();

  return (
    <TakenContext.Provider value={reportTaken}>
      <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-8 px-5 py-8 lg:flex-row lg:gap-14 lg:px-8 lg:py-12">
        <aside className="flex shrink-0 flex-col gap-6 lg:w-[270px]">
          <div className="flex flex-col gap-2.5">
            <h1 className="display text-[30px] leading-[1.1] lg:text-[34px]">Drive with 9jaRide</h1>
            <p className="text-[14px] leading-[1.6] text-muted">
              {stage === "account" ? (liveMode === "signin" ? "Sign in to carry on with your application." : "Apply in about ten minutes. Have your driver's licence, LASDRI card and a clear photo of your face ready.") : "Your progress is saved. You can close this page and come back by signing in."}
            </p>
          </div>
          {showProgress ? (
            <>
              <div className="hidden lg:block"><StepList steps={labels} current={current} /></div>
              <div className="flex gap-1.5 lg:hidden" role="progressbar" aria-label="Your progress" aria-valuemin={1} aria-valuemax={labels.length} aria-valuenow={Math.min(current + 1, labels.length)}>
                {labels.map((l, i) => <span key={l} className={`h-1 flex-1 rounded-full ${i <= current ? "bg-neon" : "bg-line"}`} />)}
              </div>
            </>
          ) : null}
        </aside>
        <div ref={cardTop} className="min-w-0 flex-1 scroll-mt-6 lg:max-w-[640px]">{body}</div>
      </div>
    </TakenContext.Provider>
  );
}

export function ApplyHeader() {
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex h-[60px] w-full max-w-[1040px] items-center justify-between px-5 lg:px-8">
        <Link href="/" aria-label="9jaRide Pro home" className="block">
          <Image src="/images/logo.png" alt="9jaRide Pro" width={800} height={321} priority className="h-8 w-auto" />
        </Link>
        <Link href="/drive/" className="text-[13.5px] text-muted hover:text-white">Back to Drive</Link>
      </div>
    </header>
  );
}
