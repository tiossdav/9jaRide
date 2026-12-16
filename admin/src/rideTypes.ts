import { title, useLoad } from './ui';

export interface RideType { code: string; label: string; active: boolean }

/** The ride types as the Asset Type page has them. Every category list in the panel comes from here, so a new type appears everywhere. */
export function useRideTypes() {
  const { data } = useLoad<RideType[]>('/admin/asset-types/names');
  const all = Array.isArray(data) ? data : [];
  return {
    all,
    on: all.filter((t) => t.active),
    label: (code?: string | null) => all.find((t) => t.code === code)?.label ?? (code ? title(code) : '-'),
  };
}

/** What a category picker shows: the wanted type while it is switched on, otherwise the first passenger type that is. */
export const usable = (on: RideType[], wanted: string) =>
  !on.length || on.some((t) => t.code === wanted) ? wanted : (on.find((t) => t.code !== 'package') ?? on[0]).code;
