"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, endSession, existingApplication, me, sessionStore, signedInBefore, signupOptions, submitApplication, withRetry } from "@/lib/driverApi";
import type { Arrangement, ExistingApplication, RideType } from "@/lib/driverApi";
import { AccountFlow } from "./AccountFlow";
import { DocumentsStep } from "./DocumentsStep";
import { Done, Status, WrongKind } from "./Finish";
import { CATEGORIES } from "@/lib/applyRules";
import { AboutStep, ArrangementStep, KinStep, VehicleStep } from "./Steps";
import { VERIFY_MESSAGES } from "@/lib/messages";
import { SkeletonForm } from "./Skeleton";
import { AutofillForm, Btn, Buttons, Card, CardHead, Notice, StepList } from "./ui";
import { clearLegacyDraft, EMPTY_DRAFT, fromStored, KEPT_OFF_DEVICE, TakenContext } from "./draft";
import type { Draft } from "./draft";
import { forgetAvailability } from "@/lib/availability";
import { DraftSync } from "@/lib/draftSync";
import type { LoadResult, Versions } from "@/lib/draftSync";
import { purgeExpired } from "@/lib/localDrafts";
import { createStatusStore, ResumeChoice, SaveStatus } from "./SaveStatus";
import { buildApplication } from "./payload";
import { documentsToFix, draftFromApplication, stepsToFix } from "./update";
import { usePictures } from "./usePictures";
import { aboutProblems, arrangementProblems, documentProblems, kinProblems, stepOfField, vehicleProblems } from "./validate";
import type { Problems } from "./validate";

/** A skeleton of the form while it loads, with a line that says more when it is taking long, so a slow connection or a waking database is never a
 *  silent wait. It keeps its own clock so the page around it is not redrawn every second. */
function Waiting() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 6000); return () => clearTimeout(t); }, []);
  return (
    <>
      <SkeletonForm />
      {slow ? <p className="text-[14px] text-soft" role="status">Still loading. Your connection looks slow; we keep trying by ourselves.</p> : null}
    </>
  );
}

const s2c = (s: DraftSync | null) => s?.pendingConflict() ?? null;

type Stage = "loading" | "problem" | "account" | "wrong" | "steps" | "done" | "status";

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
  // "account" first: the page is built ahead of time, so what is shown before the script runs is what a new visitor needs. Someone already signed in
  // gets "loading" the moment the script runs (and the account card is hidden until then, see data-signed-in in app/drive/apply/page.tsx).
  const [stage, setStage] = useState<Stage>("account");
  const [accountMode, setAccountMode] = useState<"create" | "signin">("create");
  const [liveMode, setLiveMode] = useState<"create" | "signin">("create"); // what the account form is showing right now (it can switch by itself)
  const [step, setStep] = useState(0);
  const [d, setD] = useState<Draft>(EMPTY_DRAFT);
  const [options, setOptions] = useState<Arrangement[] | null>(null);
  const [types, setTypes] = useState<readonly RideType[]>(CATEGORIES);
  const [app, setApp] = useState<ExistingApplication | null>(null);
  // set while a driver fixes what staff asked for (the items staff named; empty = nothing specific, so every step after "how you'll drive")
  const [updating, setUpdating] = useState<string[] | null>(null);
  const [tried, setTried] = useState(false);
  const [server, setServer] = useState<Problems>({});
  const [taken, setTaken] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const cardTop = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  // Saved progress: the copy on this device and the copy on our server (see lib/draftSync.ts). The form is only written to them once what was
  // saved before has been loaded, otherwise an empty form would overwrite it.
  const sync = useRef<DraftSync | null>(null);
  const [status] = useState(createStatusStore);
  const entering = useRef(false);
  /** A load that failed because the connection or the server was away is tried again by itself, a little later each time (never more than 15 s apart). */
  const retryWait = useRef(1500);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enterRef = useRef<() => Promise<void>>(async () => {});
  const [syncReady, setSyncReady] = useState(false);
  const [conflict, setConflict] = useState<Versions | null>(null);

  const clearServer = useCallback(() => setServer((s) => (Object.keys(s).length ? {} : s)), []);
  const set = useCallback((p: Partial<Draft>) => { setD((x) => ({ ...x, ...p })); setServer((s) => (Object.keys(s).length ? {} : s)); setNotice(null); }, []);
  const { busyKind, preview, problem: uploadProblem, clearProblem, upload } = usePictures(d.uploads, setD, clearServer);
  // a saved form may hold a type that is no longer offered: the first one offered is shown and sent instead
  const category = types.some((t) => t.code === d.category) ? d.category : types[0].code;
  const arr = useMemo(() => options?.find((o) => o.code === d.arrangement) ?? null, [options, d.arrangement]);
  const flow = useMemo(() => (updating ? stepsToFix(updating, d.arrangement) : stepsFor(d.arrangement)), [d.arrangement, updating]);
  const position = flow.indexOf(step); // where this step is in the steps that apply to the chosen way of driving
  const reportTaken = useCallback((field: string, t: boolean) => setTaken((x) => (x[field] === t ? x : { ...x, [field]: t })), []);

  // keep what was typed: on this device a moment later, and on our server a little after that
  // (a blank form on its first step is not progress: nothing is saved until something changes)
  useEffect(() => { if (stage === "steps" && syncReady && !(d === EMPTY_DRAFT && step === 0)) sync.current?.update(d as unknown as Record<string, unknown>, step); }, [d, step, stage, syncReady]);
  // leaving the page: write what is pending to the device now
  useEffect(() => () => { sync.current?.flush(); sync.current?.stop(); }, []);

  /** Puts a loaded or chosen copy on screen. A step that does not exist for the chosen way of driving falls back to the first. */
  const show = useCallback((data: Record<string, unknown>, at: number) => {
    const draft = fromStored(data);
    const where = stepsFor(draft.arrangement).includes(at) ? at : 0;
    sync.current?.shown(draft as unknown as Record<string, unknown>, where);
    setD(draft);
    setStep(where);
  }, []);
  const applyLoad = useCallback((r: LoadResult) => {
    if (r.kind === "restore") {
      show(r.data, r.step);
      if (Object.values(r.data).some((v) => (typeof v === "string" ? v !== "" : v && typeof v === "object" && Object.keys(v).length))) setNotice("We restored your saved progress. Carry on where you left off.");
    } else if (r.kind === "conflict") setConflict({ device: r.device, online: r.online });
    else setD(EMPTY_DRAFT);
    if (r.kind !== "conflict") setSyncReady(true);
  }, [show]);

  /** A driver is signed in: find out whether they have already applied, and load the options. */
  const enter = useCallback(async () => {
    if (entering.current) return; // one at a time: a second call while the first is still loading would start a second set of requests
    entering.current = true;
    setStage("loading");
    try {
      // all three at once (a driver who is signed in waits for the slowest, not the sum), and each is tried again by itself if the connection or the
      // database was only briefly away: one request that hiccups is not a reason to send the other two again
      const [who, opts, existing] = await Promise.all([withRetry(() => me()), withRetry(() => signupOptions()), withRetry(() => existingApplication())]);
      retryWait.current = 1500;
      if (who.role !== "driver") { await endSession(); setStage("wrong"); return; }
      setOptions(opts.arrangements);
      if (opts.categories.length) setTypes(opts.categories);
      if (existing) { sync.current?.stop(); sync.current = null; setApp(existing); setStage("status"); return; }
      if (sync.current && sync.current.owner === who.id) {
        // the same driver signed back in (the sign-in had expired while they were filling the form): keep the form exactly as it is, including what was typed since the last save
        sync.current.retryNow(); setSyncReady(true); setStage("steps"); return;
      }
      clearLegacyDraft(); void purgeExpired();
      forgetAvailability(); // what was found out about numbers belongs to the driver who was here before
      sync.current?.stop();
      setSyncReady(false); setConflict(null); setStep(0); setTried(false);
      const s = new DraftSync({ owner: who.id, form: "driver_application", offDevice: KEPT_OFF_DEVICE,
        onChange: (s) => {
          status.set(s);
          // a save found that another tab or device saved a different version: stop and ask which to carry on with
          if (s.phase === "conflict") setConflict(s2c(sync.current));
        },
        // the server does not know a picture the form says was uploaded: take it off the form, so the person adds it again, instead of every save failing
        onMissingFiles: (kinds) => {
          setD((x) => { const uploads = { ...x.uploads }; for (const k of kinds) delete uploads[k]; return { ...x, uploads }; });
          setNotice("One of the pictures you added could not be found on our side. Please add it again.");
        } });
      sync.current = s;
      applyLoad(await s.load());
      setStage("steps");
    } catch (e) {
      if (e instanceof ApiError && e.code === "session_ended") { setAccountMode("signin"); setNotice("Your sign-in expired. Sign in again to carry on; your progress is kept."); setStage("account"); return; }
      // the connection or the server was away: keep the skeleton on screen and ask again by itself (while the page is being looked at)
      if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) {
        const wait = retryWait.current; retryWait.current = Math.min(wait * 2, 15_000);
        const again = () => {
          if (document.visibilityState === "visible") void enterRef.current();
          else document.addEventListener("visibilitychange", again, { once: true });
        };
        retryTimer.current = setTimeout(again, wait);
        return;
      }
      // anything else is a real answer from us, not a lost connection: say so; nothing entered is lost
      setProblem((e as Error).message || "Something went wrong while loading your application."); setStage("problem");
    } finally { entering.current = false; }
  }, [applyLoad, status]);
  useEffect(() => { enterRef.current = enter; }, [enter]);
  useEffect(() => () => { if (retryTimer.current) clearTimeout(retryTimer.current); }, []);

  // already signed in on this device: carry on from where they were; otherwise start at the account step
  useEffect(() => {
    void (async () => {
      await Promise.resolve(); // a microtask later, so state is not set while the effect itself is still running
      if (sessionStore.get() || signedInBefore()) await enter();
    })();
  }, [enter]);
  // the account card was hidden for a signed-in visitor until the script took over; whatever is on screen now is right to show
  useEffect(() => { if (stage !== "account") document.documentElement.removeAttribute("data-signed-in"); }, [stage]);

  const problems: Problems = useMemo(() => {
    const p = step === 0 ? arrangementProblems(d) : step === 1 ? aboutProblems(d) : step === 2 ? kinProblems(d) : step === 3 ? vehicleProblems(d, arr) : documentProblems(d, arr);
    return { ...p, ...server };
  }, [step, d, arr, server]);
  const shown: Problems = tried ? problems : server;

  const blockedByTaken = step === 1 ? taken.nin || taken.lassdri : step === 4 ? taken.drivers_licence : false;

  function goTo(n: number) { if (updating && !flow.includes(n)) n = flow[0]; setStep(n); setTried(false); setNotice(null); clearProblem(); setTimeout(() => cardTop.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0); }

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
      await submitApplication(buildApplication({ ...d, category }, arr));
      await sync.current?.finish(); sync.current = null;
      setStage("done");
      setTimeout(() => cardTop.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
    } catch (e) {
      const err = e as ApiError;
      if (err.code === "session_ended") { setAccountMode("signin"); setStage("account"); setNotice("Your session ended. Sign in to carry on; what you typed is kept."); return; }
      // The first send got through but its answer never came back, and this was the second: the application is with us, so show where it stands, not an error.
      if (err.code === "application_pending") {
        const existing = await existingApplication().catch(() => null);
        if (existing) { await sync.current?.finish(); sync.current = null; setApp(existing); setStage("status"); return; }
      }
      const field = typeof err.body?.field === "string" ? (err.body.field as string) : err.code === "nin_failed" ? "nin" : undefined;
      if (field) { setServer({ [field]: err.message }); goTo(stepOfField(field)); setTried(true); }
      setNotice(err.message || "We could not send your application. Please try again.");
    } finally { sending.current = false; setSubmitting(false); }
  }

  /** The driver chose to fix what staff asked for: fill the form from what they sent, and show only the parts that were named. */
  function startUpdate() {
    if (!app) return;
    const items = app.changeItems;
    setD(draftFromApplication(app, items)); setUpdating(items); setServer({}); setTaken({}); setTried(false); setNotice(null); clearProblem();
    setStep(stepsToFix(items, app.arrangement)[0]); setStage("steps");
    setTimeout(() => cardTop.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  }

  /** The online copy stays for next time; the device copy is removed unless it holds changes the server never received. */
  async function signOut() {
    await sync.current?.signOut(); sync.current = null; setSyncReady(false); setConflict(null);
    await endSession(); forgetAvailability(); setD(EMPTY_DRAFT); setApp(null); setUpdating(null); setAccountMode("signin"); setStage("account");
  }

  async function startOver() {
    if (!window.confirm("Clear everything you have entered and start again? This also removes the copy saved online.")) return;
    try { await sync.current?.discard(); } catch { setNotice("We could not clear the online copy. Check your connection and try again."); return; }
    sync.current = null;
    await enter();
  }

  /** The sign-in expired while the form was open: go to sign-in without losing the form (see the same-driver case in enter()). */
  function signInAgain() { setAccountMode("signin"); setNotice("Your sign-in expired. Sign in again to carry on; your progress is kept."); setStage("account"); }

  function choose(c: "device" | "online") {
    const snap = sync.current?.resolve(c);
    if (!snap) return;
    show(snap.data, snap.step); setConflict(null); setSyncReady(true);
  }

  function swapSaved() {
    const snap = sync.current?.swapPrevious();
    if (snap) show(snap.data, snap.step);
  }

  // ---- the page
  // A progress bar belongs to a multi-step form and only to it: creating the account and the steps after it. Signing in, the thank-you, the
  // application's status and the other screens show none.
  const labels = updating ? flow.map((i) => STEP_LABELS[i]) : ["Your number", ...flow.map((i) => STEP_LABELS[i])];
  const showProgress = stage === "steps" || (stage === "account" && liveMode === "create");
  const current = stage === "steps" ? (updating ? position : 1 + position) : 0;
  const body = (() => {
    switch (stage) {
      case "loading": return <Card><Waiting /></Card>;
      case "problem": return (
        <Card>
          <CardHead title="We could not load your application" intro={<>{problem} Nothing you entered is lost.</>} />
          <Buttons>
            <Btn onClick={signInAgain}>Sign in again</Btn>
          </Buttons>
        </Card>
      );
      case "wrong": return <WrongKind onBack={() => { setAccountMode("create"); setStage("account"); }} />;
      case "status": return app ? <Status app={app} onSignOut={() => void signOut()} onUpdate={startUpdate} /> : null;
      case "done": return <Done email={d.email} updated={!!updating} />;
      case "account": return <>{notice ? <div className="mb-3"><Notice tone="info">{notice}</Notice></div> : null}<AccountFlow key={accountMode} initialMode={accountMode} onModeChange={setLiveMode} onSignedIn={() => void enter()} onWrongKind={() => setStage("wrong")} /></>;
      default: {
        if (conflict) return <ResumeChoice versions={conflict} onChoose={choose} />;
        const t = TITLES[step];
        return (
          <Card>
            <AutofillForm onSubmit={next} label={t.title}>
            <CardHead step={updating ? position + 1 : position + 2} total={updating ? flow.length : flow.length + 1} title={t.title} intro={step === 3 ? (arr?.asksForOwner ? "Who you are paying for the vehicle." : arr?.asksForVehicle ? "The vehicle is yours." : "") : t.intro} />
            {updating && app?.reviewNote ? <Notice tone="info">What we need: {app.reviewNote}</Notice> : null}
            {step === 0 ? <ArrangementStep d={d} set={set} problems={shown} options={options} /> : null}
            {step === 1 ? <AboutStep d={d} set={set} problems={shown} photo={{ preview, busy: busyKind === "selfie", pick: (f) => void upload("selfie", f), problem: uploadProblem?.kind === "selfie" ? uploadProblem.message : null }} /> : null}
            {step === 2 ? <KinStep d={d} set={set} problems={shown} /> : null}
            {step === 3 ? <VehicleStep d={{ ...d, category }} set={set} problems={shown} arr={arr} types={types} /> : null}
            {step === 4 ? <DocumentsStep d={d} set={set} problems={shown} arr={arr} busyKind={busyKind} uploadProblem={uploadProblem} onUpload={(k, f) => void upload(k, f)} only={updating ? documentsToFix(updating) : undefined} /> : null}
            {notice ? <Notice tone={tried ? "bad" : "info"}>{notice}</Notice> : null}
            <Buttons>
              <Btn kind="ghost" onClick={() => (position <= 0 ? (updating ? (setUpdating(null), setStage("status")) : void signOut()) : goTo(flow[position - 1]))} disabled={submitting}>{position <= 0 ? (updating ? "Cancel" : "Sign out") : "Back"}</Btn>
              <Btn type="submit" disabled={submitting || !!busyKind || (step === 0 && !options?.length)}>{position < flow.length - 1 ? "Continue" : submitting ? "Sending..." : "Send application"}</Btn>
            </Buttons>
            <SaveStatus store={status} onRetry={() => sync.current?.retryNow()} onSignIn={signInAgain} onStartOver={() => void startOver()} onSwap={swapSaved} />
            </AutofillForm>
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
            <p className="text-[14px] leading-[1.6] text-soft">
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
        <div ref={cardTop} data-apply-body className="min-w-0 flex-1 scroll-mt-6 lg:max-w-[640px]">{body}</div>
      </div>
    </TakenContext.Provider>
  );
}

export function ApplyHeader() {
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex h-[72px] w-full max-w-[1040px] items-center justify-between px-5 lg:px-8">
        <Link href="/" aria-label="9jaRide Pro home" className="block">
          <Image src="/images/logo.png" alt="9jaRide Pro" width={800} height={321} priority className="h-10 w-auto" />
        </Link>
        <Link href="/drive/" className="text-[13.5px] text-soft hover:text-white">Back to Drive</Link>
      </div>
    </header>
  );
}
