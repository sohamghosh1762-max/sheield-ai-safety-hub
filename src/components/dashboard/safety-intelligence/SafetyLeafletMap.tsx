import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  Circle,
  Rectangle,
  useMap,
  useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import {
  ShieldCheck,
  Navigation,
  AlertTriangle,
  RefreshCw,
  ExternalLink,
  Shield,
  Search,
} from "lucide-react";
import type {
  RouteOption,
  SafetyMapMarker,
  ActiveJourneyResult,
} from "@/lib/safety-intelligence-types";
import type { ReportedIncidentMapItem } from "@/lib/incident-extraction-types";

export type MapLayer =
  "safety" | "heatmap" | "safezones" | "transport" | "lighting" | "reported_incidents";

export interface SafetyLeafletMapProps {
  activeLayer: MapLayer;
  activeRouteId?: string;
  onSelectRoute?: (routeId: string) => void;
  mapFeatures?: {
    markers: SafetyMapMarker[];
    heatPoints: Array<{ lat: number; lng: number; intensity: number }>;
    safeZonesCount: number;
    incidentCount: number;
    lightingIssueCount: number;
    transitStopCount: number;
  };
  routes?: RouteOption[];
  activeJourney?: ActiveJourneyResult | null;
  selectedEndpoints?: {
    from?: { name: string; lat: number; lng: number } | null;
    to?: { name: string; lat: number; lng: number } | null;
  };
  userLocation?: {
    name: string;
    coordinates: { lat: number; lng: number };
    isGps?: boolean;
  };
  isFullscreen?: boolean;
  reportedIncidents?: ReportedIncidentMapItem[];
  selectedReportedIncidentId?: string;
  onSelectReportedIncident?: (id: string) => void;
  nearbyRadiusKm?: number;
  onSearchThisArea?: (center: { lat: number; lng: number }) => void;
  onSelectMarkerItem?: (id: string, type: string) => void;
  mapPickingTarget?: "from" | "to" | null;
  onCancelMapPick?: () => void;
  onPickMapLocation?: (target: "from" | "to", coords: { lat: number; lng: number }) => void;
  focusedFeature?: {
    id: string;
    type?: string;
    coords?: { lat: number; lng: number } | null;
    bbox?: [number, number, number, number] | null;
    title?: string;
  } | null;
}

// ---------------------------------------------------------------------------
// Custom Vector DivIcons (Crisp, High-DPI, 0 Broken Image Dependencies)
// ---------------------------------------------------------------------------

const userLocationIcon = L.divIcon({
  className: "sheield-user-marker",
  html: `
    <div style="position: relative; width: 34px; height: 34px; display: flex; align-items: center; justify-content: center;">
      <div style="position: absolute; width: 34px; height: 34px; border-radius: 50%; background: rgba(37, 99, 235, 0.22); animation: pulse 2s infinite ease-in-out;"></div>
      <div style="position: absolute; width: 20px; height: 20px; border-radius: 50%; background: #ffffff; box-shadow: 0 2px 6px rgba(0,0,0,0.2);"></div>
      <div style="position: relative; width: 12px; height: 12px; border-radius: 50%; background: #2563EB; border: 2px solid #ffffff;"></div>
    </div>
  `,
  iconSize: [34, 34],
  iconAnchor: [17, 17],
});

const incidentIcon = L.divIcon({
  className: "sheield-incident-marker",
  html: `
    <div style="position: relative; cursor: pointer; filter: drop-shadow(0 4px 6px rgba(243, 91, 99, 0.45));">
      <div style="width: 28px; height: 28px; border-radius: 50% 50% 50% 0; background: #F35B63; transform: rotate(-45deg); display: flex; align-items: center; justify-content: center; border: 2px solid #ffffff;">
        <svg style="transform: rotate(45deg); width: 14px; height: 14px; color: #ffffff;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>
          <line x1="12" y1="9" x2="12" y2="13"/>
          <line x1="12" y1="17" x2="12.01" y2="17"/>
        </svg>
      </div>
    </div>
  `,
  iconSize: [28, 28],
  iconAnchor: [14, 28],
  popupAnchor: [0, -28],
});

const safeZoneIcon = L.divIcon({
  className: "sheield-safezone-marker",
  html: `
    <div style="position: relative; cursor: pointer; filter: drop-shadow(0 4px 6px rgba(38, 184, 117, 0.45));">
      <div style="width: 28px; height: 28px; border-radius: 50% 50% 50% 0; background: #26B875; transform: rotate(-45deg); display: flex; align-items: center; justify-content: center; border: 2px solid #ffffff;">
        <svg style="transform: rotate(45deg); width: 14px; height: 14px; color: #ffffff;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
          <path d="m9 12 2 2 4-4"/>
        </svg>
      </div>
    </div>
  `,
  iconSize: [28, 28],
  iconAnchor: [14, 28],
  popupAnchor: [0, -28],
});

const lightingIcon = L.divIcon({
  className: "sheield-lighting-marker",
  html: `
    <div style="position: relative; cursor: pointer; filter: drop-shadow(0 4px 6px rgba(245, 184, 61, 0.45));">
      <div style="width: 28px; height: 28px; border-radius: 50% 50% 50% 0; background: #F5B83D; transform: rotate(-45deg); display: flex; align-items: center; justify-content: center; border: 2px solid #ffffff;">
        <svg style="transform: rotate(45deg); width: 14px; height: 14px; color: #ffffff;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/>
          <path d="M9 18h6"/>
          <path d="M10 22h4"/>
        </svg>
      </div>
    </div>
  `,
  iconSize: [28, 28],
  iconAnchor: [14, 28],
  popupAnchor: [0, -28],
});

const transportIcon = L.divIcon({
  className: "sheield-transport-marker",
  html: `
    <div style="position: relative; cursor: pointer; filter: drop-shadow(0 4px 6px rgba(140, 75, 177, 0.45));">
      <div style="width: 28px; height: 28px; border-radius: 50% 50% 50% 0; background: #8C4BB1; transform: rotate(-45deg); display: flex; align-items: center; justify-content: center; border: 2px solid #ffffff;">
        <svg style="transform: rotate(45deg); width: 14px; height: 14px; color: #ffffff;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M8 6v6"/>
          <path d="M15 6v6"/>
          <path d="M2 12h19.6"/>
          <path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.6-.5-1-1-1H3c-.5 0-1 .4-1 1 0 .4.1.8.2 1.2.3 1.1.8 2.8.8 2.8h3"/>
          <circle cx="7" cy="18" r="2"/>
          <path d="M9 18h5"/>
          <circle cx="16" cy="18" r="2"/>
        </svg>
      </div>
    </div>
  `,
  iconSize: [28, 28],
  iconAnchor: [14, 28],
  popupAnchor: [0, -28],
});

const originIcon = L.divIcon({
  className: "sheield-origin-marker",
  html: `
    <div style="position: relative; cursor: pointer; filter: drop-shadow(0 4px 6px rgba(110, 45, 98, 0.4));">
      <div style="width: 26px; height: 26px; border-radius: 50%; background: #6E2D62; border: 2.5px solid #ffffff; display: flex; align-items: center; justify-content: center; color: #ffffff; font-weight: bold; font-size: 11px;">
        A
      </div>
    </div>
  `,
  iconSize: [26, 26],
  iconAnchor: [13, 13],
  popupAnchor: [0, -13],
});

const destinationIcon = L.divIcon({
  className: "sheield-dest-marker",
  html: `
    <div style="position: relative; cursor: pointer; filter: drop-shadow(0 4px 6px rgba(243, 91, 99, 0.4));">
      <div style="width: 26px; height: 26px; border-radius: 50%; background: #F35B63; border: 2.5px solid #ffffff; display: flex; align-items: center; justify-content: center; color: #ffffff; font-weight: bold; font-size: 11px;">
        B
      </div>
    </div>
  `,
  iconSize: [26, 26],
  iconAnchor: [13, 13],
  popupAnchor: [0, -13],
});

const reportedIncidentIcon = L.divIcon({
  className: "sheield-news-incident-marker",
  html: `
    <div style="position: relative; cursor: pointer; filter: drop-shadow(0 4px 6px rgba(110, 45, 98, 0.45));">
      <div style="width: 28px; height: 28px; border-radius: 50% 50% 50% 0; background: #6E2D62; transform: rotate(-45deg); display: flex; align-items: center; justify-content: center; border: 2px solid #ffffff;">
        <svg style="transform: rotate(45deg); width: 14px; height: 14px; color: #ffffff;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/>
          <path d="M18 14h-8"/>
          <path d="M15 18h-5"/>
          <path d="M10 6h8v4h-8V6Z"/>
        </svg>
      </div>
    </div>
  `,
  iconSize: [28, 28],
  iconAnchor: [14, 28],
  popupAnchor: [0, -28],
});

const selectedReportedIncidentIcon = L.divIcon({
  className: "sheield-news-incident-marker-selected",
  html: `
    <div style="position: relative; cursor: pointer; filter: drop-shadow(0 6px 12px rgba(110, 45, 98, 0.65));">
      <div style="position: absolute; width: 38px; height: 38px; top: -5px; left: -5px; border-radius: 50%; background: rgba(110, 45, 98, 0.25); animation: pulse 1.5s infinite;"></div>
      <div style="width: 32px; height: 32px; border-radius: 50% 50% 50% 0; background: #54204E; transform: rotate(-45deg); display: flex; align-items: center; justify-content: center; border: 2.5px solid #F5B83D;">
        <svg style="transform: rotate(45deg); width: 16px; height: 16px; color: #ffffff;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/>
          <path d="M18 14h-8"/>
          <path d="M15 18h-5"/>
          <path d="M10 6h8v4h-8V6Z"/>
        </svg>
      </div>
    </div>
  `,
  iconSize: [32, 32],
  iconAnchor: [16, 32],
  popupAnchor: [0, -32],
});

// Helper to convert GeoJSON [lng, lat] coordinates to Leaflet [lat, lng]
function toLeafletLatLng(coord: [number, number]): [number, number] {
  if (coord[0] > 50 && coord[1] < 40) {
    // Input is [lng, lat] (standard for India / Kolkata ~88 lng, ~22 lat)
    return [coord[1], coord[0]];
  }
  return [coord[0], coord[1]];
}

function getFocusedMarkerIcon(type: string): L.DivIcon {
  let bg = "#F35B63";
  let svg = `
    <svg style="transform: rotate(45deg); width: 14px; height: 14px; color: #ffffff;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>
      <line x1="12" y1="9" x2="12" y2="13"/>
      <line x1="12" y1="17" x2="12.01" y2="17"/>
    </svg>
  `;
  if (type === "safe_zone") {
    bg = "#26B875";
    svg = `
      <svg style="transform: rotate(45deg); width: 14px; height: 14px; color: #ffffff;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
        <path d="m9 12 2 2 4-4"/>
      </svg>
    `;
  } else if (type === "lighting") {
    bg = "#F5B83D";
    svg = `
      <svg style="transform: rotate(45deg); width: 14px; height: 14px; color: #ffffff;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/>
        <path d="M9 18h6"/>
        <path d="M10 22h4"/>
      </svg>
    `;
  } else if (type === "transport") {
    bg = "#8C4BB1";
    svg = `
      <svg style="transform: rotate(45deg); width: 14px; height: 14px; color: #ffffff;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M8 6v6"/>
        <path d="M15 6v6"/>
        <path d="M2 12h19.6"/>
        <path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.6-.5-1-1-1H3c-.5 0-1 .4-1 1 0 .4.1.8.2 1.2.3 1.1.8 2.8.8 2.8h3"/>
        <circle cx="7" cy="18" r="2"/>
        <path d="M9 18h5"/>
        <circle cx="16" cy="18" r="2"/>
      </svg>
    `;
  }

  return L.divIcon({
    className: "sheield-focused-marker",
    html: `
      <div style="position: relative; cursor: pointer; filter: drop-shadow(0 6px 12px rgba(0, 0, 0, 0.45));">
        <div style="position: absolute; width: 40px; height: 40px; top: -6px; left: -6px; border-radius: 50%; background: ${bg}33; animation: pulse 1.5s infinite;"></div>
        <div style="width: 28px; height: 28px; border-radius: 50% 50% 50% 0; background: ${bg}; transform: rotate(-45deg); display: flex; align-items: center; justify-content: center; border: 2.5px solid #F5B83D;">
          ${svg}
        </div>
      </div>
    `,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -28],
  });
}

function AutoPopupMarker({
  position,
  icon,
  isOpen,
  eventHandlers,
  children,
}: {
  position: [number, number];
  icon: L.DivIcon;
  isOpen?: boolean;
  eventHandlers?: any;
  children: React.ReactNode;
}) {
  const markerRef = useRef<L.Marker | null>(null);

  useEffect(() => {
    if (isOpen && markerRef.current) {
      const timer = setTimeout(() => {
        markerRef.current?.openPopup();
      }, 200);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  return (
    <Marker ref={markerRef} position={position} icon={icon} eventHandlers={eventHandlers}>
      {children}
    </Marker>
  );
}

// ---------------------------------------------------------------------------
// Map Controller: Viewport Management, InvalidateSize, and Auto-Bounds
// ---------------------------------------------------------------------------

function MapController({
  userCoords,
  activeRoute,
  activeJourney,
  isFullscreen,
  focusedIncidentCoords,
  focusedFeature,
}: {
  userCoords: { lat: number; lng: number };
  activeRoute?: RouteOption;
  activeJourney?: ActiveJourneyResult | null;
  isFullscreen?: boolean;
  focusedIncidentCoords?: { lat: number; lng: number } | null;
  focusedFeature?: {
    id: string;
    type?: string;
    coords?: { lat: number; lng: number } | null;
    bbox?: [number, number, number, number] | null;
    title?: string;
  } | null;
}) {
  const map = useMap();
  const lastFittedSignature = useRef<string | null>(null);
  const lastUserCenterRef = useRef<{ lat: number; lng: number } | null>(null);

  // Pan map when userLocation / assessment center changes (e.g. GPS detected or place searched)
  useEffect(() => {
    if (
      !userCoords ||
      !Number.isFinite(userCoords.lat) ||
      !Number.isFinite(userCoords.lng)
    ) {
      return;
    }
    if (activeRoute?.geometry && activeRoute.geometry.length > 1) {
      return;
    }
    const prev = lastUserCenterRef.current;
    if (
      !prev ||
      Math.abs(prev.lat - userCoords.lat) > 0.0005 ||
      Math.abs(prev.lng - userCoords.lng) > 0.0005
    ) {
      lastUserCenterRef.current = { lat: userCoords.lat, lng: userCoords.lng };
      if (prev) {
        map.setView([userCoords.lat, userCoords.lng], Math.max(map.getZoom(), 13), {
          animate: true,
        });
      }
    }
  }, [userCoords, activeRoute, map]);

  // Resize invalidation whenever mount, tab becomes visible, or fullscreen state shifts
  useEffect(() => {
    map.invalidateSize();
    const t1 = setTimeout(() => map.invalidateSize(), 100);
    const t2 = setTimeout(() => map.invalidateSize(), 300);
    const t3 = setTimeout(() => map.invalidateSize(), 600);

    // Watch map container resize (e.g. tab switches, sidebar collapse, layout shifts)
    let observer: ResizeObserver | null = null;
    try {
      const container = map.getContainer();
      if (container && typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => {
          map.invalidateSize();
        });
        observer.observe(container);
      }
    } catch {
      // ignore
    }

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        map.invalidateSize();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      if (observer) observer.disconnect();
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [map, isFullscreen]);

  // When focused incident changes, pan and zoom to it
  useEffect(() => {
    if (
      focusedIncidentCoords &&
      !isNaN(focusedIncidentCoords.lat) &&
      !isNaN(focusedIncidentCoords.lng)
    ) {
      map.flyTo([focusedIncidentCoords.lat, focusedIncidentCoords.lng], 15, { animate: true });
    }
  }, [focusedIncidentCoords, map]);

  // When focusedFeature changes, fly to its coords or fit bounds to its bbox
  useEffect(() => {
    if (!focusedFeature) return;
    if (focusedFeature.bbox && focusedFeature.bbox.length === 4) {
      try {
        const bounds = L.latLngBounds(
          [focusedFeature.bbox[0], focusedFeature.bbox[1]],
          [focusedFeature.bbox[2], focusedFeature.bbox[3]],
        );
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16, animate: true });
        return;
      } catch {
        // fallback to coords if bbox fit fails
      }
    }
    if (
      focusedFeature.coords &&
      typeof focusedFeature.coords.lat === "number" &&
      typeof focusedFeature.coords.lng === "number" &&
      !isNaN(focusedFeature.coords.lat) &&
      !isNaN(focusedFeature.coords.lng)
    ) {
      map.flyTo([focusedFeature.coords.lat, focusedFeature.coords.lng], 16, { animate: true });
    }
  }, [focusedFeature, map]);

  // When active route changes, fit the map view to show the corridor
  useEffect(() => {
    if (activeRoute?.geometry && activeRoute.geometry.length > 1) {
      const startCoord = activeRoute.geometry[0];
      const endCoord = activeRoute.geometry[activeRoute.geometry.length - 1];
      const currentSignature = `${activeJourney?.requestId || "std"}:${activeRoute.id}:${startCoord[0].toFixed(4)},${startCoord[1].toFixed(4)}->${endCoord[0].toFixed(4)},${endCoord[1].toFixed(4)}:${activeRoute.distanceMeters}`;

      if (lastFittedSignature.current !== currentSignature) {
        lastFittedSignature.current = currentSignature;
        const latLngs = activeRoute.geometry.map(toLeafletLatLng);
        try {
          const bounds = L.latLngBounds(latLngs);
          map.fitBounds(bounds, {
            padding: [45, 45],
            maxZoom: 15,
            animate: true,
          });
        } catch {
          // ignore geometry errors
        }
      }
    }
  }, [activeRoute, activeJourney, map]);

  return null;
}

// ---------------------------------------------------------------------------
// Main Leaflet Component (Client Only)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Map Drag Tracker for "Search this area"
// ---------------------------------------------------------------------------

function MapDragTracker({
  onDragEnd,
}: {
  onDragEnd: (center: { lat: number; lng: number }) => void;
}) {
  useMapEvents({
    dragend: (e) => {
      const c = e.target.getCenter();
      onDragEnd({ lat: c.lat, lng: c.lng });
    },
  });
  return null;
}

// ---------------------------------------------------------------------------
// Map Click Handler for "Pick on Map"
// ---------------------------------------------------------------------------

function MapClickHandler({
  pickingTarget,
  onPick,
}: {
  pickingTarget?: "from" | "to" | null;
  onPick?: (coords: { lat: number; lng: number }) => void;
}) {
  useMapEvents({
    click: (e) => {
      if (pickingTarget && onPick) {
        onPick({ lat: e.latlng.lat, lng: e.latlng.lng });
      }
    },
  });
  return null;
}

export const SafetyLeafletMap: React.FC<SafetyLeafletMapProps> = ({
  activeLayer,
  activeRouteId = "fastest-baseline",
  onSelectRoute,
  mapFeatures,
  routes,
  activeJourney,
  selectedEndpoints,
  userLocation,
  isFullscreen,
  reportedIncidents,
  selectedReportedIncidentId,
  onSelectReportedIncident,
  nearbyRadiusKm,
  onSearchThisArea,
  onSelectMarkerItem,
  mapPickingTarget,
  onCancelMapPick,
  onPickMapLocation,
  focusedFeature,
}) => {
  const defaultCenter: [number, number] = [22.5726, 88.3639]; // Kolkata Center
  const center: [number, number] = userLocation?.coordinates
    ? [userLocation.coordinates.lat, userLocation.coordinates.lng]
    : defaultCenter;

  const [mapInstance, setMapInstance] = useState<L.Map | null>(null);
  const [mapDragCenter, setMapDragCenter] = useState<{ lat: number; lng: number } | null>(null);

  const showSearchThisArea = useMemo(() => {
    if (!mapDragCenter || !userLocation?.coordinates) return false;
    // Euclidean approximation for fast pan delta check
    const dLat = Math.abs(mapDragCenter.lat - userLocation.coordinates.lat);
    const dLng = Math.abs(mapDragCenter.lng - userLocation.coordinates.lng);
    return dLat > 0.003 || dLng > 0.003;
  }, [mapDragCenter, userLocation?.coordinates]);

  // CARTO Basemaps API Key from client environment
  const cartoApiKey = (
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_CARTO_BASEMAP_API_KEY) ||
    (typeof process !== "undefined" && process.env?.VITE_CARTO_BASEMAP_API_KEY) ||
    ""
  ).trim();

  const [hasTileError, setHasTileError] = useState(false);
  const [tileRetryKey, setTileRetryKey] = useState(0);

  const tileUrl = cartoApiKey
    ? `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=${encodeURIComponent(cartoApiKey)}`
    : "";

  const handleRetryTiles = () => {
    setHasTileError(false);
    setTileRetryKey((k) => k + 1);
    if (mapInstance) {
      mapInstance.invalidateSize();
    }
  };

  // Authoritative active route selection
  const effectiveRoutes = useMemo(() => {
    if (activeJourney && activeJourney.routes && activeJourney.routes.length > 0) {
      return activeJourney.routes;
    }
    return routes || [];
  }, [activeJourney, routes]);

  const activeRoute = useMemo(() => {
    if (!effectiveRoutes || effectiveRoutes.length === 0) return undefined;
    const currentActiveId =
      activeRouteId || activeJourney?.activeRouteId || activeJourney?.recommendedRouteId;
    return effectiveRoutes.find((r) => r.id === currentActiveId) || effectiveRoutes[0];
  }, [effectiveRoutes, activeRouteId, activeJourney]);

  // Recenter handler
  const handleRecenter = () => {
    if (mapInstance && userLocation?.coordinates) {
      mapInstance.setView([userLocation.coordinates.lat, userLocation.coordinates.lng], 13, {
        animate: true,
      });
    }
  };

  // Zoom handlers
  const handleZoomIn = () => {
    if (mapInstance) mapInstance.zoomIn();
  };

  const handleZoomOut = () => {
    if (mapInstance) mapInstance.zoomOut();
  };

  // Filter & deduplicate markers based on active layer
  const filteredMarkers = useMemo(() => {
    if (!mapFeatures?.markers) return [];
    let list = mapFeatures.markers;
    if (activeLayer === "heatmap") list = list.filter((m) => m.type === "incident");
    else if (activeLayer === "safezones")
      list = list.filter(
        (m) =>
          m.type === "safe_zone" ||
          m.type === "police" ||
          m.type === "hospital" ||
          m.type === "emergency",
      );
    else if (activeLayer === "transport") list = list.filter((m) => m.type === "transport");
    else if (activeLayer === "lighting") list = list.filter((m) => m.type === "lighting");
    else if (activeLayer === "reported_incidents") return [];

    const seen = new Set<string>();
    return list.filter((m) => {
      if (
        !m.id ||
        seen.has(m.id) ||
        !Number.isFinite(m.lat) ||
        !Number.isFinite(m.lng) ||
        m.lat < -90 ||
        m.lat > 90 ||
        m.lng < -180 ||
        m.lng > 180
      ) {
        return false;
      }
      seen.add(m.id);
      return true;
    });
  }, [mapFeatures?.markers, activeLayer]);

  // Filter eligible reported news incidents:
  // Strictly exclude broad CITY, DISTRICT, and STATE level records from exact street-level pins.
  // Locality-level records are represented at approximate locality precision.
  const eligibleReportedIncidents = useMemo(() => {
    if (!reportedIncidents || reportedIncidents.length === 0) return [];
    return reportedIncidents.filter(
      (inc) =>
        (inc.precision === "LOCALITY" || inc.precision === "UNKNOWN") &&
        typeof inc.lat === "number" &&
        typeof inc.lng === "number" &&
        !isNaN(inc.lat) &&
        !isNaN(inc.lng),
    );
  }, [reportedIncidents]);

  // Heatmap points
  const heatPoints = useMemo(() => {
    if (activeLayer !== "heatmap" || !mapFeatures?.heatPoints) return [];
    return mapFeatures.heatPoints;
  }, [activeLayer, mapFeatures?.heatPoints]);

  const focusedIncident = useMemo(() => {
    if (!selectedReportedIncidentId || !reportedIncidents) return null;
    return reportedIncidents.find((i) => i.id === selectedReportedIncidentId) || null;
  }, [selectedReportedIncidentId, reportedIncidents]);

  return (
    <div className="relative w-full h-full">
      {/* Floating "Pick on Map" Active Banner */}
      {mapPickingTarget && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-[1003] pointer-events-auto">
          <div className="bg-[#6E2D62] text-white px-4 py-2 rounded-full shadow-xl flex items-center gap-3 text-xs font-semibold border border-purple-300/40 animate-pulse">
            <span className="flex h-2 w-2 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-white"></span>
            </span>
            <span>
              Click map to select{" "}
              <strong>{mapPickingTarget === "from" ? "Origin (From)" : "Destination (To)"}</strong>
            </span>
            {onCancelMapPick && (
              <button
                type="button"
                onClick={onCancelMapPick}
                className="bg-white/20 hover:bg-white/30 text-white px-2.5 py-0.5 rounded-full text-[11px] font-bold cursor-pointer transition"
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      )}

      {/* Floating "Search this area" Button when map is panned */}
      {showSearchThisArea && mapDragCenter && onSearchThisArea && !mapPickingTarget && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-[1002] pointer-events-auto">
          <button
            onClick={() => {
              onSearchThisArea(mapDragCenter);
              setMapDragCenter(null);
            }}
            className="px-3 py-1.5 rounded-full text-xs font-bold bg-[#6E2D62] text-white shadow-lg hover:bg-[#54204E] transition-all cursor-pointer flex items-center gap-1.5 border border-white/60"
          >
            <Search className="h-3 w-3" />
            <span>Search this area</span>
          </button>
        </div>
      )}

      <MapContainer
        center={center}
        zoom={12}
        scrollWheelZoom={true}
        zoomControl={false}
        className="w-full h-full z-0"
        ref={setMapInstance}
      >
        <MapDragTracker onDragEnd={(c) => setMapDragCenter(c)} />
        {mapPickingTarget && onPickMapLocation && (
          <MapClickHandler
            pickingTarget={mapPickingTarget}
            onPick={(coords) => onPickMapLocation(mapPickingTarget, coords)}
          />
        )}
        {/* CARTO Voyager Raster Tile Layer with API Key */}
        {tileUrl && (
          <TileLayer
            key={`carto-voyager-${tileRetryKey}`}
            url={tileUrl}
            maxZoom={20}
            maxNativeZoom={19}
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>'
            eventHandlers={{
              tileerror: () => {
                setHasTileError(true);
              },
              tileload: () => {
                setHasTileError(false);
              },
            }}
          />
        )}

        <MapController
          userCoords={userLocation?.coordinates || { lat: 22.5726, lng: 88.3639 }}
          activeRoute={activeRoute}
          activeJourney={activeJourney}
          isFullscreen={isFullscreen}
          focusedIncidentCoords={
            focusedIncident ? { lat: focusedIncident.lat, lng: focusedIncident.lng } : null
          }
          focusedFeature={focusedFeature}
        />

        {/* 1. Heatmap layer circles */}
        {activeLayer === "heatmap" &&
          heatPoints.map((pt, i) => (
            <React.Fragment key={`heat-${i}`}>
              <Circle
                center={[pt.lat, pt.lng]}
                radius={450}
                pathOptions={{
                  fillColor: "#F35B63",
                  fillOpacity: Math.min(0.4, pt.intensity * 0.4),
                  color: "#F5B83D",
                  weight: 1,
                  opacity: 0.25,
                }}
              />
              <Circle
                center={[pt.lat, pt.lng]}
                radius={220}
                pathOptions={{
                  fillColor: "#F35B63",
                  fillOpacity: Math.min(0.65, pt.intensity * 0.6),
                  color: "#F35B63",
                  weight: 1.5,
                  opacity: 0.5,
                }}
              />
            </React.Fragment>
          ))}

        {/* 2. Route Polylines from authoritative journey */}
        {effectiveRoutes &&
          effectiveRoutes.map((route) => {
            if (!route.geometry || route.geometry.length < 2) return null;
            const isSelected = route.id === (activeRoute?.id || activeRouteId);
            const latLngs = route.geometry.map(toLeafletLatLng);
            const polylineKey = `${activeJourney?.requestId || "rt"}-${route.id}-${route.geometry[0]?.[0]}-${route.geometry[0]?.[1]}-${route.geometry.length}`;

            return (
              <Polyline
                key={polylineKey}
                positions={latLngs}
                pathOptions={{
                  color: isSelected ? route.strokeColor || "#6E2D62" : "#8C4BB1",
                  weight: isSelected ? 5.5 : 4,
                  opacity: isSelected ? 0.95 : 0.65,
                  dashArray: isSelected ? undefined : "8, 6",
                  lineCap: "round",
                  lineJoin: "round",
                }}
                eventHandlers={{
                  click: () => onSelectRoute?.(route.id),
                }}
              >
                <Popup>
                  <div className="p-1 max-w-[200px]">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-bold text-xs text-[#54204E]">{route.title}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                          route.badgeVariant === "green"
                            ? "bg-[#E8F8F0] text-[#26B875]"
                            : route.badgeVariant === "amber"
                              ? "bg-[#FEF7EA] text-[#D97706]"
                              : route.badgeVariant === "red"
                                ? "bg-[#FDECEE] text-[#F35B63]"
                                : "bg-gray-100 text-gray-700 border border-gray-200"
                        }`}
                      >
                        {route.badgeLabel}
                        {route.score !== null && route.score !== undefined
                          ? ` • ${route.score}`
                          : ""}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#817180]">
                      {route.distance} • {route.duration}
                    </p>
                    <button
                      onClick={() => onSelectRoute?.(route.id)}
                      className="mt-2 w-full text-center py-1 rounded-md text-[10px] font-bold bg-[#6E2D62] text-white hover:bg-[#54204E] transition"
                    >
                      {isSelected ? "Active Route" : "Select This Route"}
                    </button>
                  </div>
                </Popup>
              </Polyline>
            );
          })}

        {/* 3. Origin and Destination Waypoint Markers for active route */}
        {activeRoute?.geometry && activeRoute.geometry.length > 1 && (
          <>
            <Marker position={toLeafletLatLng(activeRoute.geometry[0])} icon={originIcon}>
              <Popup>
                <div className="p-1 text-xs">
                  <span className="font-bold text-[#6E2D62]">Origin (A)</span>
                  <p className="text-[11px] text-[#302139] font-medium">
                    {activeJourney?.origin?.displayName ||
                      selectedEndpoints?.from?.name ||
                      "Starting Point"}
                  </p>
                  <p className="text-[10px] text-[#817180]">
                    {toLeafletLatLng(activeRoute.geometry[0])[0].toFixed(4)},{" "}
                    {toLeafletLatLng(activeRoute.geometry[0])[1].toFixed(4)}
                  </p>
                </div>
              </Popup>
            </Marker>
            <Marker
              position={toLeafletLatLng(activeRoute.geometry[activeRoute.geometry.length - 1])}
              icon={destinationIcon}
            >
              <Popup>
                <div className="p-1 text-xs">
                  <span className="font-bold text-[#F35B63]">Destination (B)</span>
                  <p className="text-[11px] text-[#302139] font-medium">
                    {activeJourney?.destination?.displayName ||
                      selectedEndpoints?.to?.name ||
                      "Target Destination"}
                  </p>
                  <p className="text-[10px] text-[#817180]">
                    {toLeafletLatLng(
                      activeRoute.geometry[activeRoute.geometry.length - 1],
                    )[0].toFixed(4)}
                    ,{" "}
                    {toLeafletLatLng(
                      activeRoute.geometry[activeRoute.geometry.length - 1],
                    )[1].toFixed(4)}
                  </p>
                </div>
              </Popup>
            </Marker>
          </>
        )}

        {/* 3B. Pre-route Selected Origin & Destination pins on base map */}
        {!activeRoute && selectedEndpoints?.from && (
          <Marker
            position={[selectedEndpoints.from.lat, selectedEndpoints.from.lng]}
            icon={originIcon}
          >
            <Popup>
              <div className="p-1 text-xs">
                <span className="font-bold text-[#6E2D62]">Selected Origin (A)</span>
                <p className="text-[11px] text-[#302139] font-medium">
                  {selectedEndpoints.from.name}
                </p>
                <p className="text-[10px] text-[#817180]">
                  {selectedEndpoints.from.lat.toFixed(4)}, {selectedEndpoints.from.lng.toFixed(4)}
                </p>
              </div>
            </Popup>
          </Marker>
        )}
        {!activeRoute && selectedEndpoints?.to && (
          <Marker
            position={[selectedEndpoints.to.lat, selectedEndpoints.to.lng]}
            icon={destinationIcon}
          >
            <Popup>
              <div className="p-1 text-xs">
                <span className="font-bold text-[#F35B63]">Selected Destination (B)</span>
                <p className="text-[11px] text-[#302139] font-medium">
                  {selectedEndpoints.to.name}
                </p>
                <p className="text-[10px] text-[#817180]">
                  {selectedEndpoints.to.lat.toFixed(4)}, {selectedEndpoints.to.lng.toFixed(4)}
                </p>
              </div>
            </Popup>
          </Marker>
        )}

        {/* 4. User Location Marker & Search Radius Outline */}
        {userLocation?.coordinates && (
          <>
            {typeof nearbyRadiusKm === "number" && (
              <Circle
                center={[userLocation.coordinates.lat, userLocation.coordinates.lng]}
                radius={nearbyRadiusKm * 1000}
                pathOptions={{
                  color: "#2563EB",
                  weight: 1.5,
                  dashArray: "5, 5",
                  fillColor: "#3B82F6",
                  fillOpacity: 0.04,
                }}
              />
            )}
            <Marker
              position={[userLocation.coordinates.lat, userLocation.coordinates.lng]}
              icon={userLocationIcon}
            >
              <Popup>
                <div className="p-1 text-xs">
                  <span className="font-bold text-[#2563EB]">
                    {userLocation.isGps
                      ? "Your Verified GPS Location"
                      : "Assessment Search Center (Default / Selected)"}
                  </span>
                  <p className="text-[11px] text-[#817180]">{userLocation.name}</p>
                  <p className="text-[10px] text-[#A69AA5]">
                    {userLocation.coordinates.lat.toFixed(4)},{" "}
                    {userLocation.coordinates.lng.toFixed(4)}
                  </p>
                  {typeof nearbyRadiusKm === "number" && (
                    <p className="text-[10px] text-[#2563EB] font-bold mt-1">
                      Active Radius: {nearbyRadiusKm} km
                    </p>
                  )}
                </div>
              </Popup>
            </Marker>
          </>
        )}

        {/* 5. Geographic Safety Markers */}
        {filteredMarkers.map((marker) => {
          const isFocused = Boolean(
            focusedFeature &&
              (focusedFeature.id === marker.id ||
                marker.id.endsWith(focusedFeature.id) ||
                (focusedFeature.title && focusedFeature.title === marker.title)),
          );
          let icon = incidentIcon;
          if (
            marker.type === "safe_zone" ||
            marker.type === "police" ||
            marker.type === "hospital" ||
            marker.type === "emergency"
          ) {
            icon = safeZoneIcon;
          } else if (marker.type === "lighting") {
            icon = lightingIcon;
          } else if (marker.type === "transport") {
            icon = transportIcon;
          }

          if (isFocused) {
            icon = getFocusedMarkerIcon(marker.type);
          }

          return (
            <AutoPopupMarker
              key={marker.id}
              position={[marker.lat, marker.lng]}
              icon={icon}
              isOpen={isFocused}
              eventHandlers={{
                click: () => onSelectMarkerItem?.(marker.id, marker.type),
              }}
            >
              <Popup>
                <div className="p-1 max-w-[220px]">
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        marker.type === "safe_zone" ||
                        marker.type === "police" ||
                        marker.type === "hospital" ||
                        marker.type === "emergency"
                          ? "bg-[#E8F8F0] text-[#26B875] border border-[#C6EFD9]"
                          : marker.type === "lighting"
                            ? "bg-[#FEF7EA] text-[#D97706] border border-[#FDE68A]"
                            : marker.type === "transport"
                              ? "bg-[#F3E8FF] text-[#8C4BB1] border border-[#E9D5FF]"
                              : "bg-[#FDECEE] text-[#F35B63] border border-[#FAD4D8]"
                      }`}
                    >
                      {marker.type === "safe_zone"
                        ? "Safe Haven"
                        : marker.type === "police"
                          ? "Police Station"
                          : marker.type === "hospital"
                            ? "Hospital / Clinic"
                            : marker.type === "emergency"
                              ? "Emergency Service"
                              : marker.type === "lighting"
                                ? "Lighting Hazard"
                                : marker.type === "transport"
                                  ? "Transit Point"
                                  : `${marker.severity} Incident`}
                    </span>
                    {marker.verified && (
                      <span className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-[#E8F8F0] text-[#26B875]">
                        Verified
                      </span>
                    )}
                  </div>
                  <h4 className="font-bold text-xs text-[#54204E] mb-1">{marker.title}</h4>
                  <p className="text-[11px] text-[#817180] leading-snug">{marker.description}</p>
                  <div className="text-[10px] text-[#A69AA5] mt-1.5 flex items-center justify-between">
                    <span>{marker.timeAgo}</span>
                    <span>
                      {marker.lat.toFixed(4)}, {marker.lng.toFixed(4)}
                    </span>
                  </div>
                </div>
              </Popup>
            </AutoPopupMarker>
          );
        })}

        {/* 6. Confirmed Safety News Incidents Layer */}
        {(activeLayer === "reported_incidents" || activeLayer === "safety") &&
          eligibleReportedIncidents.map((incident) => {
            const isSelected =
              incident.id === selectedReportedIncidentId || incident.id === focusedFeature?.id;
            const icon = isSelected ? selectedReportedIncidentIcon : reportedIncidentIcon;

            return (
              <React.Fragment key={`rep-inc-${incident.id}`}>
                {/* Locality Extent Bounding Box */}
                {incident.bbox && incident.bbox.length === 4 && (
                  <Rectangle
                    bounds={[
                      [incident.bbox[0], incident.bbox[1]],
                      [incident.bbox[2], incident.bbox[3]],
                    ]}
                    pathOptions={{
                      color: isSelected ? "#54204E" : "#8C4BB1",
                      weight: isSelected ? 2 : 1.2,
                      dashArray: "4, 4",
                      fillColor: "#6E2D62",
                      fillOpacity: isSelected ? 0.12 : 0.05,
                    }}
                  />
                )}

                <AutoPopupMarker
                  position={[incident.lat, incident.lng]}
                  icon={icon}
                  isOpen={isSelected}
                  eventHandlers={{
                    click: () => onSelectReportedIncident?.(incident.id),
                  }}
                >
                  <Popup>
                    <div className="p-1 max-w-[260px] space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-1">
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-purple-50 text-[#6E2D62] border border-purple-200">
                          {incident.categoryLabel}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Verified Report
                        </span>
                      </div>

                      <h4 className="font-bold text-xs text-[#54204E] leading-snug">
                        {incident.summary}
                      </h4>

                      <div className="space-y-1 text-[11px] text-[#817180] pt-1 border-t border-gray-100">
                        <p>
                          <strong className="text-gray-800">Approx. Location:</strong>{" "}
                          {incident.displayLocation}
                        </p>
                        <p className="text-[10px] text-gray-500 font-medium">
                          {incident.precision === "LOCALITY"
                            ? "Locality Level Precision (Approximate neighborhood)"
                            : `${incident.precision} Precision`}
                        </p>
                        <p>
                          <strong className="text-gray-800">Incident Date:</strong>{" "}
                          {incident.incidentDateStart
                            ? new Date(incident.incidentDateStart).toLocaleDateString()
                            : "Not specified in reporting"}
                          <span className="text-gray-400 ml-1">
                            (Published {new Date(incident.articlePublishedAt).toLocaleDateString()})
                          </span>
                        </p>
                      </div>

                      <div className="pt-1.5 border-t border-gray-100 flex items-center justify-between text-[10px]">
                        <a
                          href={incident.primarySourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-bold text-[#6E2D62] hover:underline flex items-center gap-1"
                        >
                          <span>Source: {incident.primarySourceName}</span>
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      </div>

                      <p className="text-[9px] text-gray-500 italic bg-gray-50 p-1.5 rounded-md leading-tight">
                        {incident.verificationNotice}
                      </p>
                    </div>
                  </Popup>
                </AutoPopupMarker>
              </React.Fragment>
            );
          })}
      </MapContainer>

      {/* Floating HUD Controls (Recenter, Zoom In, Zoom Out) */}
      <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex flex-col gap-1.5 z-[1000] pointer-events-auto">
        <button
          onClick={handleRecenter}
          title="Recenter on current location"
          className="h-8 w-8 bg-white/95 rounded-xl shadow-md border border-[#F0E4E9] flex items-center justify-center text-[#54204E] hover:bg-[#FDF4F7] transition cursor-pointer"
        >
          <Navigation className="h-4 w-4" />
        </button>
        <button
          onClick={handleZoomIn}
          title="Zoom in"
          className="h-8 w-8 bg-white/95 rounded-xl shadow-md border border-[#F0E4E9] flex items-center justify-center font-bold text-[#54204E] hover:bg-[#FDF4F7] transition cursor-pointer text-base"
        >
          +
        </button>
        <button
          onClick={handleZoomOut}
          title="Zoom out"
          className="h-8 w-8 bg-white/95 rounded-xl shadow-md border border-[#F0E4E9] flex items-center justify-center font-bold text-[#54204E] hover:bg-[#FDF4F7] transition cursor-pointer text-base"
        >
          −
        </button>
      </div>

      {/* Missing Key Inline Overlay */}
      {!cartoApiKey && (
        <div className="absolute inset-0 z-[1000] flex flex-col items-center justify-center bg-[#FAF5F2]/90 backdrop-blur-xs p-6 text-center pointer-events-auto">
          <div className="h-11 w-11 rounded-full bg-amber-100 flex items-center justify-center text-amber-700 mb-2.5 shadow-xs">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h4 className="font-serif font-bold text-sm text-[#54204E] mb-1">
            CARTO Basemaps Key Required
          </h4>
          <p className="text-xs text-[#817180] max-w-sm mb-3.5 leading-relaxed">
            Safety Intelligence requires <code>VITE_CARTO_BASEMAP_API_KEY</code> configured in your
            environment to stream Voyager basemap tiles.
          </p>
          <button
            onClick={handleRetryTiles}
            className="px-4 py-1.5 rounded-full bg-[#6E2D62] text-white text-xs font-semibold hover:bg-[#54204E] transition shadow-xs cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry Loading Map</span>
          </button>
        </div>
      )}

      {/* Tile Loading Error Banner */}
      {hasTileError && Boolean(cartoApiKey) && (
        <div className="absolute top-14 left-3 right-3 z-[1000] bg-amber-50/95 backdrop-blur-xs border border-amber-200 rounded-xl p-2.5 flex items-center justify-between text-xs text-amber-900 shadow-md pointer-events-auto">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              Unable to load CARTO basemap tiles. Please check your network or API key quota.
            </span>
          </div>
          <button
            onClick={handleRetryTiles}
            className="ml-3 px-3 py-1 rounded-full bg-[#6E2D62] text-white font-semibold text-[11px] hover:bg-[#54204E] transition cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
};
export default SafetyLeafletMap;
