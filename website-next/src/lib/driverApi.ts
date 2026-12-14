/**
 * The driver sign-up form talks to the SAME backend as the driver app, so a driver who applies here is in the same database and the same review
 * queue as one who applies in the app. The website keeps no password or long-lived token: the short sign-in token lives in this tab only (sessionStorage),
 * and what keeps a driver signed in is an HttpOnly cookie that scripts cannot read (see "Sign-in on this site" below).
 */
const API_BASE = (process.env.NEXT_PUBLIC_API_BASE ?? "https://api.9jaridepro.com").replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly body?: Record<string, unknown>,
  ) {
    super(message);
  }
  get isNetwork() { return this.status === 0; }
}

interface Tokens { accessToken: string; role?: string }

/**
 * Sign-in on this site. The refresh token (what keeps a driver signed in for days) is an HttpOnly cookie set by our API: scripts on the page cannot read it,
 * and it survives closing the browser. What the page holds is only the short-lived access token (this tab only), plus a plain "this browser has signed in"
 * flag so the page knows to look for the cookie's session instead of showing a sign-up form. The flag is not a credential.
 */
const HINT = "9jaride.apply.signedin";
export const signedInBefore = () => { try { return localStorage.getItem(HINT) === "1"; } catch { return false; } };
const setHint = (on: boolean) => { try { if (on) localStorage.setItem(HINT, "1"); else localStorage.removeItem(HINT); } catch { /* private mode: the tab still works */ } };

const KEY = "9jaride.apply.session";
export const sessionStore = {
  get(): Tokens | null {
    try { return JSON.parse(sessionStorage.getItem(KEY) ?? "null"); } catch { return null; }
  },
  set(t: Tokens) { setHint(true); try { sessionStorage.setItem(KEY, JSON.stringify(t)); } catch { /* private mode: the form still works until the tab closes */ } },
  clear() { try { sessionStorage.removeItem(KEY); } catch { /* nothing to clear */ } },
};

/** What the server said, in words for the person. Server faults are never shown raw. */
function wordsFor(status: number, body: Record<string, unknown> | null, fallback: string): string {
  // a code that could not be sent says why (the address is wrong, or email is not available right now), instead of a vague "something went wrong"
  const named = typeof body?.code === "string" && body.code.startsWith("email_code") && typeof body?.message === "string";
  if (status >= 500 && !named) return "Something went wrong on our side. Please try again in a moment.";
  // the server's own "file too large" is a bare English phrase, and a proxy in front of it may answer 413 with no words at all
  if (status === 413) return "That file is too big (8 MB at most).";
  const m = body?.message;
  const text = Array.isArray(m) ? String(m[0] ?? "") : typeof m === "string" ? m : "";
  if (!text) return status === 429 ? "Too many tries. Please wait a moment and try again." : fallback;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** `signal` lets the caller take a request back (the person moved on); that is reported as code "aborted", never as a lost connection. */
async function send(path: string, init: RequestInit, token: string | null, timeoutMs = 30_000, signal?: AbortSignal): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  const taken = () => abort.abort();
  if (signal) { if (signal.aborted) abort.abort(); else signal.addEventListener("abort", taken, { once: true }); }
  try {
    const res = await fetch(API_BASE + path, { ...init, credentials: "include", signal: abort.signal, headers: { ...(init.headers as Record<string, string> | undefined), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    let body: Record<string, unknown> | null = null;
    try { body = await res.json(); } catch { /* an empty answer */ }
    return { status: res.status, body };
  } catch {
    if (signal?.aborted) throw new ApiError(0, "Cancelled.", "aborted");
    throw new ApiError(0, "No connection. Check your network and try again.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", taken);
  }
}

type Refreshed = "ok" | "ended" | "unreachable";
let refreshing: Promise<Refreshed> | null = null;
/**
 * Asks for a new access token using the sign-in cookie (nothing readable is sent). One at a time, so two requests that expire together do not both spend it.
 * "ended" means the server no longer accepts the sign-in (expired, signed out elsewhere): only then is the person asked to sign in again. "unreachable" is a
 * bad connection or a server hiccup, which must never be taken for a sign-out.
 */
function refresh(): Promise<Refreshed> {
  refreshing ??= (async () => {
    const { status, body } = await send("/auth/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }, null, 15_000).catch(() => ({ status: 0, body: null }));
    if (status === 200 && body?.accessToken) { sessionStore.set({ accessToken: String(body.accessToken), role: sessionStore.get()?.role ?? "driver" }); return "ok" as const; }
    if (status === 401 || status === 403) { sessionStore.clear(); setHint(false); return "ended" as const; }
    return "unreachable" as const;
  })().finally(() => { refreshing = null; });
  return refreshing;
}

/** Ends this browser's sign-in for good: the server forgets it and the cookie is removed. */
export async function endSession(): Promise<void> {
  await send("/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }, null, 8_000).catch(() => undefined);
  sessionStore.clear(); setHint(false); forgetEmailStatus();
}

/** Runs a read again when it failed for a reason that passes (no connection, a server hiccup, a database waking up). A refusal is not retried. */
export async function withRetry<T>(run: () => Promise<T>, delays: number[] = [700, 1800]): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await run(); } catch (e) {
      const transient = e instanceof ApiError && (e.status === 0 || e.status >= 500) && e.code !== "session_ended";
      if (!transient || i >= delays.length) throw e;
      await new Promise((r) => setTimeout(r, delays[i]));
    }
  }
}

async function call<T = Record<string, unknown>>(path: string, opts: { method?: string; json?: unknown; form?: FormData; auth?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  const init = (): RequestInit => opts.form
    ? { method: opts.method ?? "POST", body: opts.form }
    : { method: opts.method ?? (opts.json === undefined ? "GET" : "POST"), ...(opts.json === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(opts.json) }) };
  const first = sessionStore.get();
  const timeout = opts.form ? 120_000 : opts.json === undefined && !opts.method ? 15_000 : 30_000; // a read that has not answered in 15 s is retried, not waited for
  let r = await send(path, init(), opts.auth ? first?.accessToken ?? null : null, timeout, opts.signal);
  if (r.status === 401 && opts.auth) {
    // no token (the tab was closed and reopened) or an expired one: the sign-in cookie can still bring the session back
    const again = await refresh();
    if (again === "unreachable") throw new ApiError(0, "No connection. Check your network and try again.");
    if (again === "ok") r = await send(path, init(), sessionStore.get()?.accessToken ?? null, timeout, opts.signal);
  }
  if (r.status === 401 && opts.auth) { sessionStore.clear(); throw new ApiError(401, "Your sign-in expired. Please sign in again.", "session_ended"); }
  if (r.status < 200 || r.status > 299) throw new ApiError(r.status, wordsFor(r.status, r.body, "That did not work. Please check what you entered."), typeof r.body?.code === "string" ? r.body.code : undefined, r.body ?? undefined);
  return (r.body ?? {}) as T;
}

// ------------------------------------------------------------------ signing in

export type CodeChannel = "sms" | "email";
export interface CodeSent { codeLength: number; expiresInSeconds: number; resendAfterSeconds: number; sentTo: CodeChannel; maskedEmail: string | null; testMode: boolean }

/** The server wants +234 numbers. The form takes the 11 digits people actually write (0803 000 0010). */
const intlPhone = (digits: string) => "+234" + digits.slice(1);

export async function requestCode(digits: string, channel: CodeChannel, purpose: "signin" | "signup"): Promise<CodeSent> {
  const o = await call("/auth/otp/request", { json: { phone: intlPhone(digits), channel, purpose } });
  return {
    codeLength: Number(o.codeLength ?? 6), expiresInSeconds: Number(o.expiresInSeconds ?? 300), resendAfterSeconds: Number(o.resendAfterSeconds ?? 60), sentTo: o.sentTo === "email" ? "email" : "sms",
    maskedEmail: typeof o.maskedEmail === "string" ? o.maskedEmail : null, testMode: o.testMode === true,
  };
}

export type Verified = { kind: "signedIn"; role: string } | { kind: "register"; ticket: string };

/** A new number comes back as "registration_required" with a ticket; an existing one is signed in. */
export async function verifyCode(digits: string, code: string): Promise<Verified> {
  try {
    const o = await call("/auth/otp/verify", { json: { phone: intlPhone(digits), code } });
    sessionStore.set({ accessToken: String(o.accessToken), role: String(o.role ?? "") });
    return { kind: "signedIn", role: String(o.role ?? "") };
  } catch (e) {
    if (e instanceof ApiError && e.code === "registration_required" && typeof e.body?.registrationTicket === "string") return { kind: "register", ticket: e.body.registrationTicket };
    throw e;
  }
}

export async function registerDriver(ticket: string, fullName: string, email?: string): Promise<void> {
  const o = await call("/auth/register", { json: { registrationTicket: ticket, role: "driver", fullName, ...(email ? { email } : {}) } });
  sessionStore.set({ accessToken: String(o.accessToken), role: String(o.role ?? "driver") });
}

export async function me(): Promise<{ id: string; name: string; phone: string; role: string }> {
  const o = await call("/me", { auth: true });
  return { id: String(o.id ?? ""), name: String(o.name ?? ""), phone: String(o.phone ?? ""), role: String(o.role ?? "") };
}

// ------------------------------------------------------------------ the application

export interface Arrangement { code: string; name: string; description: string; asksForVehicle: boolean; asksForOwner: boolean; hasPaymentPlan: boolean; asksForPaymentDetails: boolean }

export interface RideType { code: string; label: string }

/** What the sign-up form offers: the ways to get a vehicle, and the ride types on offer now (empty from a server that does not say). */
export async function signupOptions(): Promise<{ arrangements: Arrangement[]; categories: RideType[] }> {
  const o = await call<{ items?: Record<string, unknown>[]; categories?: Record<string, unknown>[] }>("/driver/application/arrangements", { auth: true });
  return {
    arrangements: (o.items ?? []).map((a) => ({
      code: String(a.code), name: String(a.name), description: String(a.description ?? ""),
      asksForVehicle: a.asksForVehicle === true, asksForOwner: a.asksForOwner === true, hasPaymentPlan: a.hasPaymentPlan === true, asksForPaymentDetails: a.asksForPaymentDetails === true,
    })),
    categories: (o.categories ?? []).map((c) => ({ code: String(c.code), label: String(c.label) })),
  };
}

/** What the server holds of an application, as much as an edit needs: the form is filled from it when staff ask for changes. */
export interface ExistingApplication {
  status: string; reviewNote: string | null;
  /** What staff asked to be fixed: about_you, next_of_kin, vehicle, or a document kind (selfie is the driver photo). Empty when nothing specific was named. */
  changeItems: string[];
  arrangement: string;
  vehicle: { category: string; make: string; colour: string; plate: string };
  owner: { name: string; phone: string } | null;
  deductionBps: number | null;
  owedKobo: number | null;
  personal: { email: string; dateOfBirth: string; nin: string; lassdri: string; address: string; kin: { name: string; phone: string; relationship: string; address: string } };
  documents: { kind: string; number: string | null; fileId: string | null; expiresOn: string | null }[];
}

const text = (v: unknown) => (typeof v === "string" ? v : "");

/** Null when this driver has not applied yet. */
export async function existingApplication(): Promise<ExistingApplication | null> {
  const o = await call("/driver/application", { auth: true });
  if (typeof o.status !== "string") return null;
  const p = (o.personal ?? {}) as Record<string, unknown>;
  const kin = (p.nextOfKin ?? {}) as Record<string, unknown>;
  const v = (o.vehicle ?? {}) as Record<string, unknown>;
  const owner = o.owner as Record<string, unknown> | null | undefined;
  const pay = o.payment as Record<string, unknown> | null | undefined;
  return {
    status: o.status, reviewNote: typeof o.reviewNote === "string" ? o.reviewNote : null,
    changeItems: Array.isArray(o.changeItems) ? (o.changeItems as unknown[]).filter((x): x is string => typeof x === "string") : [],
    arrangement: text(o.arrangement),
    vehicle: { category: text(v.category) || "regular", make: text(v.make), colour: text(v.colour), plate: text(v.plate) },
    owner: owner ? { name: text(owner.name), phone: text(owner.phone) } : null,
    deductionBps: typeof o.deductionBps === "number" ? o.deductionBps : null,
    owedKobo: pay && typeof pay.outstandingKobo === "number" ? pay.outstandingKobo : null,
    personal: { email: text(p.email), dateOfBirth: text(p.dateOfBirth), nin: text(p.nin), lassdri: text(p.lassdri), address: text(p.address),
      kin: { name: text(kin.name), phone: text(kin.phone), relationship: text(kin.relationship), address: text(kin.address) } },
    documents: (Array.isArray(o.documents) ? (o.documents as Record<string, unknown>[]) : []).map((d) => ({
      kind: text(d.kind), number: typeof d.number === "string" ? d.number : null, fileId: typeof d.fileId === "string" ? d.fileId : null, expiresOn: typeof d.expiresOn === "string" ? d.expiresOn : null,
    })),
  };
}

/** Asks about this driver's licence number. The server asks the official record only if it never has, for this driver and number, and remembers the answer. */
export async function checkLicence(number: string): Promise<{ status: string; last4: string | null }> {
  const o = await call<{ status?: string; last4?: string | null }>("/driver/application/checks/licence", { json: { number }, auth: true });
  return { status: String(o.status ?? "off"), last4: o.last4 ?? null };
}

/** Whether a NIN, LASDRI number or licence number is free for this driver. Yes or no only; it never says who has it. Use lib/availability.ts, which does not ask twice. */
export async function identifierAvailable(kind: "nin" | "lassdri" | "drivers_licence", value: string, signal?: AbortSignal): Promise<boolean> {
  const o = await call(`/driver/application/identifier?kind=${kind}&value=${encodeURIComponent(value)}`, { auth: true, signal });
  return o.available !== false;
}

interface UploadedFile { id: string }

export async function uploadFile(blob: Blob, filename: string): Promise<UploadedFile> {
  const form = new FormData();
  form.append("file", blob, filename);
  const o = await call("/files", { form, auth: true });
  if (typeof o.id !== "string") throw new ApiError(500, "The upload did not work. Please try again.");
  return { id: o.id };
}

interface ApplicationPayload {
  arrangement: string;
  vehicle: { category: string; make?: string; colour?: string; plate?: string };
  owner?: { name: string; phone: string };
  /** My Car, Payment in Progress: what is still owed on the car, in kobo. The share asked for is deductionBps. */
  payment?: { outstandingKobo: number };
  deductionBps?: number;
  /** What the driver accepted about the vehicle (see components/apply/agreementRules.ts). */
  agreement?: {
    accepted: boolean; fullyPaid?: boolean;
  };
  personal: {
    email: string; contactPreference: "email"; dateOfBirth: string; nin: string; lassdri: string; address: string;
    nextOfKin: { name: string; phone: string; relationship?: string; address: string };
  };
  documents: { kind: string; number?: string; fileId: string; expiresOn?: string }[];
}

// ------------------------------------------------------------------ the email address

/**
 * The address this driver has already proved, if any. Remembered for a minute and shared between callers, because the step that asks for it can
 * appear many times as the person goes back and forth; sending a code or verifying one makes the next call ask the server again.
 */
let emailMemo: { at: number; value: { verifiedEmail: string | null } } | null = null;
let emailAsking: Promise<{ verifiedEmail: string | null }> | null = null;
const forgetEmailStatus = () => { emailMemo = null; };
export async function emailStatus(): Promise<{ verifiedEmail: string | null }> {
  if (emailMemo && Date.now() - emailMemo.at < 60_000) return emailMemo.value;
  emailAsking ??= (async () => {
    const o = await call("/driver/email", { auth: true });
    const value = { verifiedEmail: typeof o.verifiedEmail === "string" ? o.verifiedEmail : null };
    emailMemo = { at: Date.now(), value };
    return value;
  })().finally(() => { emailAsking = null; });
  return emailAsking;
}

export interface EmailCodeSent { alreadyVerified: boolean; expiresInSeconds: number; resendAfterSeconds: number; codeLength: number }

/** Sends a code to the address. The code itself is never in the answer. */
export async function sendEmailCode(email: string): Promise<EmailCodeSent> {
  const o = await call("/driver/email/code", { json: { email }, auth: true });
  return { alreadyVerified: o.alreadyVerified === true, expiresInSeconds: Number(o.expiresInSeconds ?? 300), resendAfterSeconds: Number(o.resendAfterSeconds ?? 60), codeLength: Number(o.codeLength ?? 6) };
}

export async function verifyEmailCode(email: string, code: string): Promise<{ email: string }> {
  const o = await call("/driver/email/verify", { json: { email, code }, auth: true });
  forgetEmailStatus(); // what the server knows has changed
  return { email: String(o.email ?? email) };
}

export async function submitApplication(p: ApplicationPayload): Promise<void> {
  await call("/driver/application", { json: p, auth: true });
}

/** The saved copy of the form kept on our server, so progress follows the driver to another tab or device. The version only goes up. */
export interface ServerDraft { data: Record<string, unknown>; step: number; version: number; updatedAt: string }
export async function getDraft(): Promise<ServerDraft | null> {
  const o = await call<{ draft: ServerDraft | null }>("/driver/application/draft", { auth: true });
  return o.draft ?? null;
}
/** Saves a new version. baseVersion is the version this copy was made from (0 if none); if the server has a newer one, this throws code "draft_conflict" carrying it in body.current. */
export async function putDraft(p: { data: Record<string, unknown>; step: number; baseVersion: number; saveId: string }): Promise<ServerDraft> {
  const o = await call<{ draft: ServerDraft }>("/driver/application/draft", { method: "PUT", json: p, auth: true });
  return o.draft;
}
export async function deleteDraft(): Promise<void> {
  await call("/driver/application/draft", { method: "DELETE", auth: true });
}
