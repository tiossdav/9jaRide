"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { buttonClass } from "./ui";

type Facing = "user" | "environment";
/** The guide drawn over the live picture: a card (licence, LASDRI), a sheet of paper (insurance), a face, or the whole car. The photo is the whole picture; the frame only shows where to aim. */
export type Frame = "card" | "page" | "face" | "car";

const FRAME_SHAPE: Record<Frame, { box: string; caption: string }> = {
  card: { box: "aspect-[1.586/1] w-[82%] rounded-xl", caption: "Fit the card inside the frame" },
  page: { box: "aspect-[0.72/1] h-[88%] rounded-lg", caption: "Fit the page inside the frame" },
  face: { box: "aspect-[3/4] h-[84%] rounded-[50%]", caption: "Keep your face inside the oval" },
  car: { box: "aspect-[16/9] w-[90%] rounded-xl", caption: "Fit the car and its plate in the frame" },
};

/** The dimmed surround and the bright outline. It does not take clicks, so the picture can still be tapped through it. */
function FrameGuide({ frame }: { frame: Frame }) {
  const f = FRAME_SHAPE[frame];
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
      <div className={`${f.box} border-2 border-neon shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]`} />
      <span className="absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-3 py-1 text-[12px] font-semibold text-white">{f.caption}</span>
    </div>
  );
}

/** Why the camera did not open, in words a driver can act on. */
function cameraProblem(e: unknown): string {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return "This browser cannot open the camera. Open this page in Chrome or Safari, on a phone or a computer with a camera.";
  }
  switch ((e as DOMException)?.name) {
    case "NotAllowedError":
    case "SecurityError": return "The camera is blocked. Allow the camera for this website in your browser settings, then try again.";
    case "NotFoundError":
    case "OverconstrainedError": return "No camera was found on this device.";
    case "NotReadableError": return "The camera is being used by another app. Close it, then try again.";
    default: return "The camera could not be opened. Try again.";
  }
}

/**
 * A live camera in a window. The picture is taken from the camera only: there is no way to choose a file here, which is the point for the driver's own
 * face and for the car. Takes a still, shows it, and hands it back as a JPEG when the person says "Use this photo".
 */
function CameraWindow({ facing, frame, title, hint, name, onPhoto, onClose }: { facing: Facing; frame?: Frame; title: string; hint: string; name: string; onPhoto: (f: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [still, setStill] = useState<{ blob: Blob; url: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [canTorch, setCanTorch] = useState(false);
  const [torch, setTorch] = useState(false);

  const stop = useCallback(() => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
        if (cancelled) { s.getTracks().forEach((t) => t.stop()); return; }
        stream.current = s;
        // the light (torch) is offered only where the phone and the browser allow it (Chrome on Android does; iPhone Safari does not)
        const caps = (s.getVideoTracks()[0]?.getCapabilities?.() ?? {}) as { torch?: boolean };
        setCanTorch(!!caps.torch); setTorch(false);
        if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => undefined); }
        setProblem(null); setLive(true);
      } catch (e) { if (!cancelled) { setProblem(cameraProblem(e)); setLive(false); } }
    })();
    return () => { cancelled = true; stop(); setLive(false); setCanTorch(false); setTorch(false); };
  }, [facing, attempt, stop]);

  useEffect(() => () => { if (still) URL.revokeObjectURL(still.url); }, [still]);

  // Esc closes; the page behind does not scroll while the window is open
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = overflow; };
  }, [onClose]);

  function snap() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth; canvas.height = v.videoHeight;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    canvas.toBlob((blob) => { if (blob) { setStill({ blob, url: URL.createObjectURL(blob) }); stop(); setLive(false); } }, "image/jpeg", 0.92);
  }

  function toggleTorch() {
    const track = stream.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torch;
    track.applyConstraints({ advanced: [{ torch: next } as unknown as MediaTrackConstraintSet] }).then(() => setTorch(next)).catch(() => setCanTorch(false));
  }

  const retake = () => { setStill(null); setAttempt((n) => n + 1); };
  const use = () => { if (still) onPhoto(new File([still.blob], name, { type: "image/jpeg" })); };
  const mirror = facing === "user" ? "-scale-x-100" : "";

  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 sm:items-center sm:p-6">
      <div className="flex max-h-full w-full max-w-[520px] flex-col gap-4 overflow-auto rounded-t-2xl border border-line bg-panel p-5 sm:rounded-2xl">
        <div className="flex flex-col gap-1">
          <h2 className="display text-[20px]">{title}</h2>
          <p className="text-[13px] leading-[1.5] text-muted">{hint}</p>
        </div>
        <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl bg-black">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {still ? <img src={still.url} alt="The photo you took" className={`h-full w-full object-cover ${mirror}`} /> : null}
          <video ref={video} playsInline muted autoPlay className={`h-full w-full object-cover ${mirror} ${still || problem ? "hidden" : ""}`} aria-label="Camera view" />
          {problem ? <p role="alert" className="px-5 text-center text-[13.5px] leading-[1.5] text-[#ffb0b0]">{problem}</p> : null}
          {!still && !problem && !live ? <p role="status" className="absolute text-[13px] text-quiet">Opening the camera...</p> : null}
          {frame && live && !still ? <FrameGuide frame={frame} /> : null}
          {canTorch && live && !still ? (
            <button type="button" onClick={toggleTorch} aria-pressed={torch} aria-label={torch ? "Turn the light off" : "Turn the light on"}
              className={`absolute right-2.5 top-2.5 flex h-10 w-10 items-center justify-center rounded-full border text-[18px] ${torch ? "border-neon bg-neon text-night" : "border-white/40 bg-black/60 text-white"}`}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z" /></svg>
            </button>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={onClose} className={buttonClass("ghost")}>Cancel</button>
          {problem ? <button type="button" onClick={() => setAttempt((n) => n + 1)} className={buttonClass("primary")}>Try again</button>
            : still ? <div className="flex gap-2.5"><button type="button" onClick={retake} className={buttonClass("ghost")}>Retake</button><button type="button" onClick={use} className={buttonClass("primary")}>Use this photo</button></div>
            : <button type="button" onClick={snap} disabled={!live} className={buttonClass("primary")}>Take photo</button>}
        </div>
      </div>
    </div>
  );
}

/** A button that opens the camera. Gives the finished picture to `onPhoto`. */
export function CameraButton({ label, facing, frame, title, hint, name, onPhoto, busy, kind = "primary" }: {
  label: string; facing: Facing; frame?: Frame; title: string; hint: string; name: string; onPhoto: (f: File) => void; busy?: boolean; kind?: "primary" | "ghost";
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" disabled={busy} onClick={() => setOpen(true)} className={`${buttonClass(kind, "small")} gap-2`}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.2l1.3-2h6l1.3 2h1.2A2.5 2.5 0 0 1 20 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z" /><circle cx="12" cy="13" r="3.5" /></svg>
        {busy ? "Uploading..." : label}
      </button>
      {open ? <CameraWindow facing={facing} frame={frame} title={title} hint={hint} name={name} onPhoto={(f) => { setOpen(false); onPhoto(f); }} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
