import { Link as RouterLink, LinkProps, useOutletContext } from 'react-router-dom';

/** Whether the signed-in person may open a person's own page or a driver application (a look-only partner may not: those pages show private details). */
export function useCanOpenPeople(): boolean {
  return useOutletContext<{ me: { role?: string } | null } | null>()?.me?.role !== 'partner';
}

/** The trips list is for operations staff and administrators; a finance team member is refused it, so links into it are plain text for them. */
export function useCanOpenTrips(): boolean {
  return useOutletContext<{ me: { role?: string } | null } | null>()?.me?.role !== 'finance';
}

/**
 * The portal's link. For a look-only partner, a link to a person's page or a driver application is plain text instead, so they are never taken to a page
 * that refuses them. Everyone else gets an ordinary link.
 */
export function Link(props: LinkProps) {
  const canOpen = useCanOpenPeople();
  const canTrips = useCanOpenTrips();
  const to = typeof props.to === 'string' ? props.to : props.to.pathname ?? '';
  if (!canOpen && /^\/(people|onboarding)\//.test(to)) return <span style={{ fontWeight: props.style?.fontWeight }}>{props.children}</span>;
  if (!canTrips && /^\/trips(\/|\?|$)/.test(to)) return <span style={{ fontWeight: props.style?.fontWeight }}>{props.children}</span>;
  return <RouterLink {...props} />;
}
