import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Check, Copy, ExternalLink, Layers, LocateFixed, MapPin, Radar } from 'lucide-react';
import type { Branch } from '../types/dtr.ts';

export interface DraftBranchPreview {
  id: string;
  name: string;
  code: string;
  address: string;
  latitude: number;
  longitude: number;
  geofenceRadiusMeters: number;
  mode: 'edit' | 'add';
}

interface BranchGeofenceMapProps {
  branches: Branch[];
  selectedBranchId?: string | 'all';
  draftPreview?: DraftBranchPreview | null;
  pickModeLabel?: string | null;
  onPickCoordinates?: (lat: number, lng: number) => void;
  title?: string;
  subtitle?: string;
  heightClassName?: string;
  headerAction?: React.ReactNode;
}

interface NormalizedBranch {
  id: string;
  code: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  isDraft: boolean;
  isHeadquarter: boolean;
}

const DEFAULT_CENTER = { lat: 14.5873, lng: 121.0615 };
const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

function isValidCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function formatRadius(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2).replace(/\.?0+$/, '')} km (${Math.round(meters)} m)`;
  }
  return `${Math.round(meters)} m`;
}

function getBranchRadius(b: any): number {
  const raw = Number(b.geofence_radius_meters ?? b.geofenceRadiusMeters ?? 180);
  return Number.isFinite(raw) && raw > 0 ? raw : 180;
}

interface GeofenceCircleProps {
  lat: number;
  lng: number;
  radiusMeters: number;
  isActive: boolean;
  isDraft: boolean;
  onCircleClick: () => void;
}

const GeofenceCircle: React.FC<GeofenceCircleProps> = ({
  lat,
  lng,
  radiusMeters,
  isActive,
  isDraft,
  onCircleClick,
}) => {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const circleRef = useRef<google.maps.Circle | null>(null);
  const onClickRef = useRef(onCircleClick);
  onClickRef.current = onCircleClick;

  useEffect(() => {
    if (!map || !mapsLib) return;

    const circle = new mapsLib.Circle({
      map,
      center: { lat, lng },
      radius: radiusMeters,
      clickable: true,
      fillColor: isDraft ? '#d97706' : isActive ? '#059669' : '#0f766e',
      fillOpacity: isDraft ? 0.18 : isActive ? 0.16 : 0.1,
      strokeColor: isDraft ? '#b45309' : isActive ? '#064e3b' : '#0f766e',
      strokeOpacity: isActive || isDraft ? 0.9 : 0.65,
      strokeWeight: isActive || isDraft ? 2.5 : 1.5,
      zIndex: isDraft ? 3 : isActive ? 2 : 1,
    });

    const listener = circle.addListener('click', () => {
      onClickRef.current();
    });

    circleRef.current = circle;

    return () => {
      listener.remove();
      circle.setMap(null);
      circleRef.current = null;
    };
  }, [map, mapsLib, lat, lng, radiusMeters, isActive, isDraft]);

  return null;
};

interface MapViewportControllerProps {
  focusKey: string;
  items: NormalizedBranch[];
  focusedBranchId: string | null;
}

const MapViewportController: React.FC<MapViewportControllerProps> = ({
  focusKey,
  items,
  focusedBranchId,
}) => {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const coreLib = useMapsLibrary('core');
  const lastFittedKeyRef = useRef<string>('');

  useEffect(() => {
    if (!map || !mapsLib || !coreLib || items.length === 0) return;
    if (lastFittedKeyRef.current === focusKey) return;

    const targetItems = focusedBranchId
      ? items.filter((b) => b.id === focusedBranchId)
      : items;
    const effective = targetItems.length > 0 ? targetItems : items;

    if (effective.length === 1) {
      const b = effective[0];
      const tempCircle = new mapsLib.Circle({
        center: { lat: b.lat, lng: b.lng },
        radius: Math.max(b.radiusMeters, 60),
      });
      const bounds = tempCircle.getBounds();
      if (bounds) {
        map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
      } else {
        map.setCenter({ lat: b.lat, lng: b.lng });
        map.setZoom(17);
      }
      lastFittedKeyRef.current = focusKey;
      return;
    }

    const bounds = new coreLib.LatLngBounds();
    for (const b of effective) {
      const tempCircle = new mapsLib.Circle({
        center: { lat: b.lat, lng: b.lng },
        radius: Math.max(b.radiusMeters, 60),
      });
      const cb = tempCircle.getBounds();
      if (cb) {
        bounds.union(cb);
      } else {
        bounds.extend({ lat: b.lat, lng: b.lng });
      }
    }
    map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
    lastFittedKeyRef.current = focusKey;
  }, [map, mapsLib, coreLib, focusKey, items, focusedBranchId]);

  return null;
};

interface BranchMarkerProps {
  branch: NormalizedBranch;
  isSelected: boolean;
  isInfoOpen: boolean;
  onSelect: () => void;
  onCloseInfo: () => void;
  onCopyCoords: (key: string, lat: number, lng: number) => void;
  copiedKey: string | null;
}

const BranchMarker: React.FC<BranchMarkerProps> = ({
  branch,
  isSelected,
  isInfoOpen,
  onSelect,
  onCloseInfo,
  onCopyCoords,
  copiedKey,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const coordText = `${branch.lat.toFixed(6)}, ${branch.lng.toFixed(6)}`;
  const copyId = `info-${branch.id}`;

  const pinBg = branch.isDraft
    ? '#d97706'
    : isSelected || branch.isHeadquarter
      ? '#064e3b'
      : '#0f766e';
  const pinBorder = branch.isDraft
    ? '#92400e'
    : isSelected || branch.isHeadquarter
      ? '#022c22'
      : '#115e59';

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: branch.lat, lng: branch.lng }}
        title={`${branch.name} (${branch.code}) — ${Math.round(branch.radiusMeters)}m geofence`}
        zIndex={branch.isDraft ? 30 : isSelected ? 20 : 10}
        onClick={onSelect}
      >
        <Pin
          background={pinBg}
          borderColor={pinBorder}
          glyphColor="#ffffff"
          scale={isSelected || branch.isDraft ? 1.2 : 1.05}
        />
      </AdvancedMarker>

      {isInfoOpen && marker && (
        <InfoWindow
          anchor={marker}
          onCloseClick={onCloseInfo}
          maxWidth={270}
          headerDisabled={false}
          headerContent={
            <div className="pr-2">
              <div className="text-xs font-bold text-slate-900 leading-tight">
                {branch.name}
                {branch.isDraft ? ' (Preview)' : ''}
              </div>
              <div className="text-[11px] text-slate-500 font-mono">
                {branch.code}
                {branch.isHeadquarter && !branch.isDraft ? ' · Headquarter' : ''}
              </div>
            </div>
          }
        >
          <div className="text-xs text-slate-700 space-y-2 pt-0.5">
            {branch.address && (
              <p className="text-[11px] text-slate-600 leading-snug">{branch.address}</p>
            )}
            <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                  Coordinates
                </span>
                <button
                  type="button"
                  onClick={() => onCopyCoords(copyId, branch.lat, branch.lng)}
                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 hover:text-emerald-900 cursor-pointer"
                >
                  {copiedKey === copyId ? (
                    <>
                      <Check className="w-3 h-3" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" /> Copy
                    </>
                  )}
                </button>
              </div>
              <div className="font-mono text-[11px] text-slate-900 tabular-nums">{coordText}</div>
              <div className="flex items-center justify-between pt-1 border-t border-slate-200/80 text-[11px]">
                <span className="text-slate-500">Geofence range</span>
                <span className="font-mono font-semibold text-emerald-800">
                  {formatRadius(branch.radiusMeters)}
                </span>
              </div>
            </div>
            <a
              href={`https://www.google.com/maps?q=${branch.lat},${branch.lng}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline"
            >
              Open in Google Maps <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export const BranchGeofenceMap: React.FC<BranchGeofenceMapProps> = ({
  branches,
  selectedBranchId = 'all',
  draftPreview = null,
  pickModeLabel = null,
  onPickCoordinates,
  title = 'Headquarter & Geofence Map',
  subtitle = 'Live branch coordinates and allowed clock-in radius',
  heightClassName = 'h-[300px] sm:h-[360px]',
  headerAction,
}) => {
  const [mapTypeId, setMapTypeId] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [focusedId, setFocusedId] = useState<string | null>(
    selectedBranchId !== 'all' ? selectedBranchId : null
  );
  const [openInfoId, setOpenInfoId] = useState<string | null>(null);
  const [fitNonce, setFitNonce] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    setFocusedId(selectedBranchId !== 'all' ? selectedBranchId : null);
    setOpenInfoId(null);
    setFitNonce((n) => n + 1);
  }, [selectedBranchId]);

  const normalizedBranches = useMemo<NormalizedBranch[]>(() => {
    const base: NormalizedBranch[] = branches
      .map((b, idx) => {
        const lat = Number(b.latitude);
        const lng = Number(b.longitude);
        if (!isValidCoord(lat, lng)) return null;
        const isHq =
          idx === 0 || /headquarter|hq|main/i.test(`${b.name} ${b.code}`);
        return {
          id: b.id,
          code: b.code,
          name: b.name,
          address: b.address || '',
          lat,
          lng,
          radiusMeters: getBranchRadius(b),
          isDraft: false,
          isHeadquarter: isHq,
        };
      })
      .filter((x): x is NormalizedBranch => x !== null);

    let list =
      selectedBranchId !== 'all'
        ? base.filter((b) => b.id === selectedBranchId)
        : base;

    if (draftPreview && isValidCoord(draftPreview.latitude, draftPreview.longitude)) {
      const draftItem: NormalizedBranch = {
        id: draftPreview.id,
        code: draftPreview.code || (draftPreview.mode === 'add' ? 'NEW' : 'EDIT'),
        name:
          draftPreview.name ||
          (draftPreview.mode === 'add' ? 'New Branch' : 'Editing Branch'),
        address: draftPreview.address || '',
        lat: draftPreview.latitude,
        lng: draftPreview.longitude,
        radiusMeters:
          Number.isFinite(draftPreview.geofenceRadiusMeters) &&
          draftPreview.geofenceRadiusMeters > 0
            ? draftPreview.geofenceRadiusMeters
            : 180,
        isDraft: true,
        isHeadquarter: false,
      };
      if (draftPreview.mode === 'edit') {
        list = list.map((b) => (b.id === draftPreview.id ? draftItem : b));
        if (!list.some((b) => b.id === draftPreview.id)) list = [...list, draftItem];
      } else {
        list = [...list, draftItem];
      }
    }

    return list;
  }, [branches, selectedBranchId, draftPreview]);

  const activeFocusId = draftPreview
    ? draftPreview.id
    : focusedId && normalizedBranches.some((b) => b.id === focusedId)
      ? focusedId
      : null;

  const focusKey = useMemo(() => {
    const coordsSig = normalizedBranches
      .map((b) => `${b.id}:${b.lat.toFixed(5)}:${b.lng.toFixed(5)}:${Math.round(b.radiusMeters)}`)
      .join('|');
    return `${fitNonce}::${activeFocusId ?? 'all'}::${coordsSig}`;
  }, [fitNonce, activeFocusId, normalizedBranches]);

  const initialCenter = normalizedBranches[0]
    ? { lat: normalizedBranches[0].lat, lng: normalizedBranches[0].lng }
    : DEFAULT_CENTER;

  const handleCopyCoords = (key: string, lat: number, lng: number) => {
    const text = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleFocusBranch = (id: string | null) => {
    setFocusedId(id);
    setOpenInfoId(id);
    setFitNonce((n) => n + 1);
  };

  const activeBranch =
    normalizedBranches.find((b) => b.id === (openInfoId || activeFocusId)) ||
    normalizedBranches[0] ||
    null;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden w-full min-w-0">
      {/* Header */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
            <Radar className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="truncate">{title}</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 break-words">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {headerAction}
          {normalizedBranches.length > 1 && (
            <button
              type="button"
              onClick={() => handleFocusBranch(null)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
              title="Zoom to fit all branches and geofences"
            >
              <LocateFixed className="w-3.5 h-3.5 text-emerald-700" />
              Fit all
            </button>
          )}
          <button
            type="button"
            onClick={() => setMapTypeId((prev) => (prev === 'roadmap' ? 'hybrid' : 'roadmap'))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-slate-600" />
            {mapTypeId === 'roadmap' ? 'Satellite' : 'Map'}
          </button>
        </div>
      </div>

      {pickModeLabel && (
        <div className="px-4 sm:px-5 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-900 flex items-center gap-2">
          <MapPin className="w-3.5 h-3.5 text-amber-700 shrink-0" />
          <span>{pickModeLabel}</span>
        </div>
      )}

      {/* Map Body */}
      <div className="grid grid-cols-1 xl:grid-cols-12 min-w-0">
        <div className="xl:col-span-8 min-w-0 relative bg-slate-100">
          {!MAPS_API_KEY ? (
            <div className={`${heightClassName} w-full flex flex-col items-center justify-center p-6 text-center bg-slate-50`}>
              <MapPin className="w-7 h-7 text-slate-400 mb-2" />
              <div className="text-sm font-semibold text-slate-800">
                Google Maps API key not configured
              </div>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Add <span className="font-mono">VITE_GOOGLE_MAPS_API_KEY</span> to preview branch coordinates and geofencing circles interactively.
              </p>
            </div>
          ) : normalizedBranches.length === 0 ? (
            <div className={`${heightClassName} w-full flex flex-col items-center justify-center p-6 text-center bg-slate-50`}>
              <MapPin className="w-7 h-7 text-slate-400 mb-2" />
              <div className="text-sm font-semibold text-slate-800">No branch coordinates yet</div>
              <p className="text-xs text-slate-500 mt-1">
                Add a headquarter or branch location with latitude, longitude, and geofence radius.
              </p>
            </div>
          ) : (
            <APIProvider apiKey={MAPS_API_KEY} libraries={['marker', 'maps', 'core']} language="en" region="PH">
              <div className={`${heightClassName} w-full`}>
                <GoogleMap
                  mapId="DEMO_MAP_ID"
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  defaultCenter={initialCenter}
                  defaultZoom={16}
                  mapTypeId={mapTypeId}
                  gestureHandling="cooperative"
                  streetViewControl={false}
                  fullscreenControl={true}
                  mapTypeControl={false}
                  onClick={(ev) => {
                    if (!onPickCoordinates || !ev.detail.latLng) return;
                    onPickCoordinates(ev.detail.latLng.lat, ev.detail.latLng.lng);
                  }}
                >
                  <MapViewportController
                    focusKey={focusKey}
                    items={normalizedBranches}
                    focusedBranchId={activeFocusId}
                  />

                  {normalizedBranches.map((b) => {
                    const isSelected = activeBranch?.id === b.id;
                    return (
                      <React.Fragment key={b.id}>
                        <GeofenceCircle
                          lat={b.lat}
                          lng={b.lng}
                          radiusMeters={b.radiusMeters}
                          isActive={isSelected}
                          isDraft={b.isDraft}
                          onCircleClick={() => {
                            setFocusedId(b.id);
                            setOpenInfoId(b.id);
                          }}
                        />
                        <BranchMarker
                          branch={b}
                          isSelected={isSelected}
                          isInfoOpen={openInfoId === b.id}
                          onSelect={() => {
                            setFocusedId(b.id);
                            setOpenInfoId(b.id);
                          }}
                          onCloseInfo={() => setOpenInfoId(null)}
                          onCopyCoords={handleCopyCoords}
                          copiedKey={copiedKey}
                        />
                      </React.Fragment>
                    );
                  })}
                </GoogleMap>
              </div>
            </APIProvider>
          )}
        </div>

        {/* Side Summary Panel: Branch Coordinates & Geofence Range */}
        <div className="xl:col-span-4 min-w-0 border-t xl:border-t-0 xl:border-l border-slate-200 flex flex-col max-h-[360px] bg-white">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">
              Locations ({normalizedBranches.length})
            </span>
            <span className="text-[11px] text-slate-500">Click to zoom</span>
          </div>

          <div className="divide-y divide-slate-100 overflow-y-auto flex-1">
            {normalizedBranches.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 text-center">
                No valid GPS locations found.
              </div>
            ) : (
              normalizedBranches.map((b) => {
                const isSelected = activeBranch?.id === b.id;
                const copyId = `list-${b.id}`;
                return (
                  <div
                    key={b.id}
                    onClick={() => handleFocusBranch(b.id)}
                    className={`px-4 py-3 text-xs cursor-pointer transition-colors ${
                      b.isDraft
                        ? 'bg-amber-50/70 hover:bg-amber-50'
                        : isSelected
                          ? 'bg-emerald-50/70 hover:bg-emerald-50'
                          : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 break-words">
                          {b.name}
                          {b.isDraft && (
                            <span className="ml-1.5 text-[10px] font-bold uppercase text-amber-700">
                              Preview
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {b.code}
                          {b.isHeadquarter && !b.isDraft ? ' · HQ' : ''}
                          {b.address ? ` · ${b.address}` : ''}
                        </div>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-bold shrink-0 px-2 py-0.5 rounded-md ${
                          b.isDraft
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-emerald-100 text-emerald-900'
                        }`}
                      >
                        {Math.round(b.radiusMeters)}m
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-slate-600 tabular-nums">
                        {b.lat.toFixed(6)}, {b.lng.toFixed(6)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCopyCoords(copyId, b.lat, b.lng);
                        }}
                        className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:text-emerald-900 cursor-pointer"
                      >
                        {copiedKey === copyId ? (
                          <>
                            <Check className="w-3 h-3" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" /> Copy GPS
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="px-4 py-2 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600/30 border border-emerald-900 inline-block" />
              Active geofence
            </span>
            {draftPreview && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500/30 border border-amber-700 inline-block" />
                Draft preview
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
