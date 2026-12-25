/*
 * Skeletons: dim shapes where the content will be, gently pulsing, shown while a page loads. They take the place of "Loading..."
 * text, so the card keeps its shape and the content drops into place when it arrives. The pulse stops for people who ask for less motion.
 */

export function SkeletonLine({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`block rounded-md bg-line motion-safe:animate-pulse ${className}`} />;
}

/** Choice cards that are loading (the ways to drive with us). */
export function SkeletonChoices({ count = 3 }: { count?: number }) {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-2.5">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col gap-2 rounded-xl border border-line p-4">
          <SkeletonLine className="h-4 w-1/2" />
          <SkeletonLine className="h-3 w-5/6" />
        </div>
      ))}
    </div>
  );
}

/** A form card that is loading: a heading, a line of introduction, and a few fields. */
export function SkeletonForm({ fields = 3 }: { fields?: number }) {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-[18px]">
      <div className="flex flex-col gap-2">
        <SkeletonLine className="h-6 w-2/3" />
        <SkeletonLine className="h-3.5 w-5/6" />
      </div>
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <SkeletonLine className="h-3 w-1/4" />
          <SkeletonLine className="h-11 w-full rounded-xl" />
        </div>
      ))}
      <SkeletonLine className="h-12 w-full rounded-full" />
    </div>
  );
}
