import { importLibrary, setOptions } from '@googlemaps/js-api-loader';
import { useEffect, useRef, useState } from 'react';

export interface MapDot {
  lat: number; lng: number; color: string; label?: string;
  /** Pressing the dot. */
  onClick?: () => void;
  /** The dot being looked at: drawn larger with a heavier ring. */
  selected?: boolean;
  /** A reading that cannot be trusted (old): drawn faded. */
  faded?: boolean;
  /** A place rather than a moving thing (a pickup or a destination): a small square ring. */
  place?: boolean;
}
/** A path on the map, for example the way a trip has travelled. */
/** An area drawn on the map, for example where surge applies. */
export interface MapCircle { lat: number; lng: number; radiusM: number; color: string }
/** A zone drawn as a shape. When `editable`, its corners can be dragged and new ones added, and `onEdit` is told the new corners as [lat, lng]. */
export interface MapShape { corners: [number, number][]; color: string; label?: string; editable?: boolean; onEdit?: (corners: [number, number][]) => void }
export interface MapLine { points: [number, number][]; color: string; dashed?: boolean; weight?: number }

/** Where the map looks before there is anything to show: Lagos, where 9jaRide operates. */
const LAGOS_CENTRE = { lat: 6.5244, lng: 3.3792 };

/**
 * The key for Google Maps, a browser key restricted in Google Cloud to this portal's address and to the Maps JavaScript API. It is public by design (it is in
 * the page), so the restriction is what protects it. VITE_GOOGLE_MAP_ID is optional: a Map ID made in Google Cloud for this portal (the dots are Advanced
 * Markers, which need one); without it Google's demo id is used, which is fine for testing.
 */
const KEY = (import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined)?.trim() || '';
const MAP_ID = (import.meta.env.VITE_GOOGLE_MAP_ID as string | undefined)?.trim() || 'DEMO_MAP_ID';

let libraries: Promise<void> | null = null;
/** Loads Google's map code once for the whole portal. */
function loadGoogle(): Promise<void> {
  if (!libraries) {
    setOptions({ key: KEY, v: 'weekly' });
    libraries = Promise.all([importLibrary('maps'), importLibrary('marker')]).then(() => undefined);
    libraries.catch(() => { libraries = null; }); // a failed load can be tried again the next time a map is shown
  }
  return libraries;
}

/** The round (or square, for a place) dot drawn for one reading. */
function dotElement(d: MapDot): HTMLElement {
  const el = document.createElement('div');
  const size = d.place ? 14 : d.selected ? 22 : 16;
  el.style.cssText = `width:${size}px;height:${size}px;box-sizing:border-box;cursor:${d.onClick ? 'pointer' : 'default'};`;
  if (d.place) {
    el.style.border = `3px solid ${d.color}`; el.style.background = '#fff'; el.style.borderRadius = '3px';
  } else {
    el.style.background = d.color; el.style.borderRadius = '50%';
    el.style.border = `${d.selected ? 3 : 2}px solid ${d.selected ? '#111' : '#fff'}`;
    el.style.boxShadow = '0 1px 3px rgba(0,0,0,.35)';
    el.style.opacity = d.faded ? '0.45' : '1';
  }
  return el;
}

/**
 * The live map, drawn by Google Maps. It frames whatever it is given the first time dots appear (and shows Lagos, the operating area, until then), then
 * leaves the camera alone so staff can pan and zoom while the dots move. Without a key it says so, instead of showing an empty grey box.
 */
export function LiveMap({ dots, lines = [], height = 340, focus = null, circles = [], shapes = [], onPick }: { dots: MapDot[]; lines?: MapLine[]; height?: number; focus?: [number, number][] | null; circles?: MapCircle[]; shapes?: MapShape[]; onPick?: (lat: number, lng: number) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<google.maps.Map | null>(null);
  const [failed, setFailed] = useState(!KEY);
  const markers = useRef<google.maps.marker.AdvancedMarkerElement[]>([]);
  const paths = useRef<google.maps.Polyline[]>([]);
  const fitted = useRef(false);

  useEffect(() => {
    if (!KEY || !el.current) return;
    let live = true;
    loadGoogle().then(() => {
      if (!live || !el.current) return;
      setMap(new google.maps.Map(el.current, {
        center: LAGOS_CENTRE, zoom: 11, mapId: MAP_ID,
        streetViewControl: false, mapTypeControl: false, fullscreenControl: false, clickableIcons: false, gestureHandling: 'cooperative',
      }));
    }).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, []);

  /** Frames these points, never closer than maxZoom (one point alone would otherwise zoom right in). */
  const frame = (points: [number, number][], maxZoom: number, padding: number) => {
    if (!map || !points.length) return;
    const bounds = new google.maps.LatLngBounds();
    points.forEach(([lat, lng]) => bounds.extend({ lat, lng }));
    map.fitBounds(bounds, padding);
    google.maps.event.addListenerOnce(map, 'idle', () => { if ((map.getZoom() ?? 0) > maxZoom) map.setZoom(maxZoom); });
  };

  useEffect(() => {
    if (!map) return;
    markers.current.forEach((m) => { m.map = null; });
    paths.current.forEach((p) => p.setMap(null));
    paths.current = lines.filter((l) => l.points.length > 1).map((l) => new google.maps.Polyline({
      map, path: l.points.map(([lat, lng]) => ({ lat, lng })), strokeColor: l.color, strokeWeight: l.weight ?? 4,
      ...(l.dashed
        ? { strokeOpacity: 0, icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.85, strokeColor: l.color, scale: 2 }, offset: '0', repeat: '14px' }] }
        : { strokeOpacity: 0.85 }),
    }));
    markers.current = dots.map((d) => {
      const m = new google.maps.marker.AdvancedMarkerElement({ map, position: { lat: d.lat, lng: d.lng }, content: dotElement(d), title: d.label, zIndex: d.selected ? 10 : d.place ? 1 : 5 });
      if (d.onClick) m.addListener('click', d.onClick);
      return m;
    });
    if (dots.length && !fitted.current) {
      frame(dots.map((d) => [d.lat, d.lng]), 15, 48);
      fitted.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- frame only reads the map this effect already depends on
  }, [map, dots, lines]);

  const rings = useRef<google.maps.Circle[]>([]);
  useEffect(() => {
    if (!map) return;
    rings.current.forEach((c) => c.setMap(null));
    rings.current = circles.map((c) => new google.maps.Circle({ map, center: { lat: c.lat, lng: c.lng }, radius: c.radiusM, strokeColor: c.color, strokeWeight: 2, fillColor: c.color, fillOpacity: 0.15, clickable: false }));
  }, [map, circles]);

  const polygons = useRef<google.maps.Polygon[]>([]);
  const shapeKey = JSON.stringify(shapes.map((x) => [x.corners, x.color, !!x.editable]));
  const edit = useRef(shapes);
  edit.current = shapes;
  useEffect(() => {
    if (!map) return;
    polygons.current.forEach((p) => p.setMap(null));
    polygons.current = edit.current.map((sh, i) => {
      const poly = new google.maps.Polygon({
        map, paths: sh.corners.map(([lat, lng]) => ({ lat, lng })), strokeColor: sh.color, strokeWeight: 2, fillColor: sh.color, fillOpacity: sh.editable ? 0.25 : 0.15,
        editable: !!sh.editable, clickable: !!sh.editable, zIndex: sh.editable ? 5 : 1,
      });
      if (sh.editable) {
        const path = poly.getPath();
        const report = () => edit.current[i]?.onEdit?.(path.getArray().map((p) => [p.lat(), p.lng()] as [number, number]));
        (['set_at', 'insert_at', 'remove_at'] as const).forEach((ev) => path.addListener(ev, report));
      }
      return poly;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- redrawn only when a shape's corners, colour or editability really change (shapeKey), not on every render
  }, [map, shapeKey]);

  // pressing the map picks that point
  useEffect(() => {
    if (!map || !onPick) return;
    const listener = map.addListener('click', (e: google.maps.MapMouseEvent) => { if (e.latLng) onPick(e.latLng.lat(), e.latLng.lng()); });
    return () => listener.remove();
  }, [map, onPick]);

  // asked to look at one place (a chosen trip): frame its points, once each time the choice changes
  const focusKey = focus && focus.length ? focus.map((p) => p.join(',')).join(';') : '';
  useEffect(() => {
    if (!map || !focusKey) return;
    frame(focus!, 16, 48);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the points to frame are a different set
  }, [map, focusKey]);

  if (failed) {
    return (
      <div className="map" style={{ height, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 16, color: 'var(--muted)', fontSize: 13 }}>
        {KEY ? 'The map could not be loaded. Check the connection and that the Google Maps key allows this address.' : 'The map is not set up: VITE_GOOGLE_MAPS_KEY is missing from this build.'}
      </div>
    );
  }
  return <div className="map" ref={el} style={{ height }} />;
}
