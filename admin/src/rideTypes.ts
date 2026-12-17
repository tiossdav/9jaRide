import { title, useLoad } from './ui';

export interface RideType { code: string; label: string; active: boolean; system?: boolean }

/** The ride types as the Asset Type page has them. Every category list in the panel comes from here, so a new type appears everywhere. */
export function useRideTypes() {
  const { data } = useLoad<RideType[]>('/admin/asset-types/names');
  const every = Array.isArray(data) ? data : [];
  // While categories are paused the one built-in "Ride" is the only type; otherwise it is kept out of every list (Trip Fees aside, see `every`)
  const paused = every.some((t) => t.system && t.active);
  const all = every.filter((t) => (paused ? t.system : !t.system));
  return {
    all,
    /** Every type including the built-in ride: Trip Fees uses it so Ride can be given fees before categories are paused. */
    every,
    on: all.filter((t) => t.active),
    paused,
    /** False while categories are paused: nothing about categories is shown or asked. */
    showCategories: !paused,
    label: (code?: string | null) => every.find((t) => t.code === code)?.label ?? (code ? title(code) : '-'),
  };
}

/** What a category picker shows: the wanted type while it is switched on, otherwise the first passenger type that is. */
export const usable = (on: RideType[], wanted: string) =>
  !on.length || on.some((t) => t.code === wanted) ? wanted : (on.find((t) => t.code !== 'package') ?? on[0]).code;
