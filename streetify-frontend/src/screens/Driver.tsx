/* 
 * ============================================================================
 * Member Name: tharindu (IT25102241 Senaka K.A.T.)
 * Module: Driver Trip Request Management (Trip Progress & Telemetry)
 * 
 * COLOR MANAGEMENT (Buttons & Page):
 * - Page Background: Inherited globally from src/index.css (body selector)
 * - Buttons: Status toggles (Accept/Decline) and modals use the global <Btn> 
 *   component. Custom status buttons reference global theme variables in index.css.
 * ============================================================================
 */
/**
 * Screen C — Driver Trip Dashboard & Live GPS Navigation
 * Responsive Wide-Screen & Mobile View:
 * - Desktop: Wide, immersive GPS navigation map + driver telemetry cockpit
 * - Mobile: Responsive touch-friendly layout
 * - Accurate real-time GPS tracking & vehicle positioning on Leaflet map
 * - Sequential trip state machine with turn-by-turn navigation HUD
 * - Real-time earnings telemetry and no-show cancellation safeguards
 */
import { useState, useEffect, useRef, useCallback } from "react";
import type L from "leaflet";
import OsmMap, { DriverMarkerData } from "../OsmMap";
import { Btn, Card, Pill, WsLive } from "../ui";
import { apiClient } from "../api/apiClient";
import { useGeolocation } from "../hooks/useGeolocation";
import { tabStorage } from "../utils/storage";
import { tripSyncService } from "../services/tripSyncService";
import { NotificationService } from "../services/notificationService";

type TripState = "idle" | "assigned" | "en_route" | "arrived" | "in_trip" | "completed";

interface Trip {
  id: string;
  passenger: string;
  avatar: string;
  rating: number;
  pickup: string;
  dropoff: string;
  pickupLat?: number;
  pickupLng?: number;
  dropoffLat?: number;
  dropoffLng?: number;
  fare: string;
  fareNum: number;
  km: string;
  durationMin?: number;
  commission: number;
}

const STATE_ORDER: TripState[] = ["assigned", "en_route", "arrived", "in_trip", "completed"];

const STATE_META: Record<TripState, { label: string; icon: string; next: string }> = {
  idle:      { label: "Idle",             icon: "💤", next: "" },
  assigned:  { label: "Accepted",         icon: "✅", next: "▶ Start Navigation to Pickup" },
  en_route:  { label: "En Route to Pickup", icon: "🚗", next: "📍 I Have Arrived at Pickup" },
  arrived:   { label: "Arrived at Pickup", icon: "📍", next: "✅ Passenger On Board — Start Trip" },
  in_trip:   { label: "Trip In Progress", icon: "🛣️", next: "🏁 Complete Trip & Collect Fare" },
  completed: { label: "Trip Completed",   icon: "🏁", next: "" },
};

function pad(n: number) { return String(Math.floor(n)).padStart(2, "0"); }

function formatTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${pad(m)}:${pad(s)}`;
}

// Helper to resolve coordinates for known trip destinations
function resolveTripCoords(addr?: string): [number, number] {
  if (!addr) return [7.2847, 80.6275];
  const l = addr.toLowerCase();
  if (l.includes("deiyannewela")) return [7.2847, 80.6275];
  if (l.includes("sliit") || l.includes("pallekele")) return [7.2804, 80.7050];
  if (l.includes("kcc") || l.includes("city centre")) return [7.2936, 80.6350];
  if (l.includes("kandy")) return [7.2906, 80.6337];
  if (l.includes("mount lavinia")) return [6.8333, 79.8656];
  if (l.includes("galle face")) return [6.9270, 79.8450];
  if (l.includes("kotte") || l.includes("nugegoda")) return [6.8649, 79.8997];
  if (l.includes("airport") || l.includes("bia")) return [7.1805, 79.8837];
  if (l.includes("world trade") || l.includes("wtc")) return [6.9329, 79.8438];
  if (l.includes("nawaloka")) return [6.9208, 79.8519];
  if (l.includes("fort")) return [6.9337, 79.8452];
  return [7.2847, 80.6275];
}

export default function ScreenDriver() {
  const [online, setOnline]       = useState(false);
  const [tripState, setState]     = useState<TripState>("idle");
  const [showIncoming, setIncoming] = useState(false);
  const [elapsedSec, setElapsed]  = useState(0);
  const [arrivedSec, setArrived]  = useState(0);
  const [todayEarnings, setEarnings] = useState(0);
  const [commDebt, setCommDebt]   = useState(0);
  const [activeTrip, setActiveTrip] = useState<Trip | null>(null);
  const [activeTripDbId, setActiveTripDbId] = useState<string | null>(null);
  const [tripsToday, setTripsToday] = useState(0);
  const [stateError, setStateError] = useState("");
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("Vehicle breakdown / technical issue");
  const [cancelling, setCancelling] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [driverTab, setDriverTab] = useState<"cockpit" | "history">("cockpit");
  const [driverHistory, setDriverHistory] = useState<any[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [paidReceiptInfo, setPaidReceiptInfo] = useState<{ method: string; amount: number; txnId?: string } | null>(null);

  const fetchDriverHistory = async () => {
    setHistoryLoading(true);
    try {
      const email = tabStorage.getItem("user_email") || "";
      const url = email ? `/rides/driver/history?driverEmail=${encodeURIComponent(email)}` : "/rides/driver/history";
      const data = await apiClient<any[]>(url);
      setDriverHistory(data || []);
    } catch (err) {
      console.error("Failed to fetch driver trip history:", err);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    fetchDriverHistory();
  }, []);

  const driverName = tabStorage.getItem("user_name") || "Kamal Perera";
  const driverInitials = driverName.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
  const vehicleInfo = tabStorage.getItem("vehicle_info") || "CAB-4821 · Toyota Prius";

  /* Real GPS location for driver position on map */
  const { coords: myCoords, error: geoError } = useGeolocation();

  const driverLat = myCoords?.lat ?? parseFloat(localStorage.getItem("last_lat") || "7.2847");
  const driverLng = myCoords?.lng ?? parseFloat(localStorage.getItem("last_lng") || "80.6275");

  const tripTimer    = useRef<ReturnType<typeof setInterval> | null>(null);
  const arrivedTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const mapRef       = useRef<L.Map | null>(null);

  /* Real-time cross-tab sync: Listen for RIDE_REQUESTED from Passenger Tab 1 */
  useEffect(() => {
    if (!online) return;

    const unsubRequest = tripSyncService.subscribe("RIDE_REQUESTED", (data: any) => {
      // Instant trip received from Passenger Tab 1 with exact road calculations!
      const distNum = typeof data.estimatedDistanceKm === "number" ? data.estimatedDistanceKm : parseFloat(data.estimatedDistanceKm || "3.5");
      const distStr = !isNaN(distNum) ? distNum.toFixed(1) : "3.5";
      const durNum = data.estimatedDurationMin || Math.max(3, Math.round(distNum * 2.5));
      const fNum = data.estimatedFare || 2150;

      setActiveTrip({
        id: `TRIP-${data.tripId}`,
        passenger: data.passengerName || "Lahiru Peris",
        avatar: "P",
        rating: 5.0,
        pickup: data.pickupAddress || "Colombo Fort",
        dropoff: data.dropoffAddress || "Galle Face Green",
        pickupLat: data.pickupLat,
        pickupLng: data.pickupLng,
        dropoffLat: data.dropoffLat,
        dropoffLng: data.dropoffLng,
        fare: `LKR ${fNum}`,
        fareNum: fNum,
        km: distStr,
        durationMin: durNum,
        commission: Math.round(fNum * 0.15),
      });
      setActiveTripDbId(String(data.tripId));
      setIncoming(true);
      setStateError("");

      NotificationService.sendTripAlert(
        "New Ride Request! 🔔",
        `${data.passengerName} requested a ride: ${data.pickupAddress.slice(0, 24)} → ${data.dropoffAddress.slice(0, 24)} (${distStr} km · LKR ${fNum})`
      );
    });

    const unsubCancel = tripSyncService.subscribe("TRIP_CANCELLED", (data: any) => {
      if (data.by === "PASSENGER") {
        setState("idle");
        setIncoming(false);
        setActiveTrip(null);
        setActiveTripDbId(null);
        setPaidReceiptInfo(null);
        tabStorage.removeItem('driver_trip_id');
        setStateError("Passenger cancelled the booking request.");
      }
    });

    const unsubPayment = tripSyncService.subscribe("PAYMENT_COMPLETED", (data: any) => {
      setPaidReceiptInfo({
        method: String(data?.paymentMethod || "CASH").toUpperCase(),
        amount: Number(data?.amount) || 0,
        txnId: data?.txnId,
      });
    });

    return () => {
      unsubRequest();
      unsubCancel();
      unsubPayment();
    };
  }, [online]);

  /* Poll for available trips from backend when online as backup */
  useEffect(() => {
    if (!online || tripState !== "idle") return;
    
    const fetchTrips = async () => {
      try {
        const trips = await apiClient<any[]>('/rides/available');
        if (trips && trips.length > 0 && !activeTrip) {
          const t = trips[0];
          setActiveTrip({
            id: `TRIP-${t.id}`,
            passenger: t.passengerName || "Lahiru Peris",
            avatar: "P",
            rating: 5.0,
            pickup: t.pickupAddress || "Mount Lavinia Hotel",
            dropoff: t.dropoffAddress || "Galle Face Green",
            pickupLat: t.pickupLat,
            pickupLng: t.pickupLng,
            dropoffLat: t.dropoffLat,
            dropoffLng: t.dropoffLng,
            fare: `LKR ${t.estimatedFare || 2150}`,
            fareNum: t.estimatedFare || 2150,
            km: t.estimatedDistanceKm?.toString() || "12.0",
            commission: Math.round((t.estimatedFare || 2150) * 0.15),
          });
          setActiveTripDbId(String(t.id));
          setIncoming(true);
        }
      } catch (err) {
        // Quiet fallback
      }
    };

    fetchTrips();
    const t = setInterval(fetchTrips, 4000);
    return () => clearInterval(t);
  }, [online, tripState, activeTrip]);

  /* Elapsed trip timer */
  useEffect(() => {
    if (tripState === "in_trip") {
      tripTimer.current = setInterval(() => setElapsed(s => s + 1), 1000);
    } else {
      if (tripTimer.current) clearInterval(tripTimer.current);
      if (tripState !== "completed") setElapsed(0);
    }
    return () => { if (tripTimer.current) clearInterval(tripTimer.current); };
  }, [tripState]);

  /* No-show arrival timer */
  useEffect(() => {
    if (tripState === "arrived") {
      setArrived(0);
      arrivedTimer.current = setInterval(() => setArrived(s => s + 1), 1000);
    } else {
      if (arrivedTimer.current) clearInterval(arrivedTimer.current);
      setArrived(0);
    }
    return () => { if (arrivedTimer.current) clearInterval(arrivedTimer.current); };
  }, [tripState]);

  /* Load active trip from tab storage on mount */
  useEffect(() => {
    const savedId = tabStorage.getItem('driver_trip_id');
    if (savedId) setActiveTripDbId(savedId);
  }, []);

  /* Center map on driver car */
  const followMyCar = useCallback(() => {
    if (mapRef.current) {
      mapRef.current.flyTo([driverLat, driverLng], 16, { animate: true, duration: 1 });
    }
  }, [driverLat, driverLng]);

  /* Broadcast real driver presence and location to Passenger Tab 1 in real-time */
  useEffect(() => {
    if (!online) {
      tripSyncService.publishDriverLocation({
        driverId: "real-driver-active",
        lat: driverLat,
        lng: driverLng,
        isOnline: false,
      });
      return;
    }

    const broadcastLocation = () => {
      const p = vehicleInfo.split(' · ')[0] || "CAB-4821";
      const m = vehicleInfo.split(' · ')[1] || "Toyota Prius";
      tripSyncService.publishDriverLocation({
        driverId: "real-driver-active",
        lat: driverLat,
        lng: driverLng,
        heading: tripState === "in_trip" ? 180 : 45,
        speedKmh: tripState === "in_trip" ? 42 : 0,
        driverName: driverName,
        vehiclePlate: p,
        vehicleModel: m,
        rideType: "standard",
        isOnline: true,
      });
    };

    broadcastLocation();
    const interval = setInterval(broadcastLocation, 2500);
    return () => clearInterval(interval);
  }, [online, driverLat, driverLng, tripState, driverName, vehicleInfo]);

  async function acceptTrip() {
    if (!activeTrip) return;
    setPaidReceiptInfo(null);
    const rawTripId = (activeTripDbId || activeTrip.id).toString();
    const tripId = rawTripId.replace(/\D/g, "") || rawTripId;

    // 1. Instantly broadcast RIDE_ACCEPTED to Passenger Tab 1
    tripSyncService.publishRideAccepted({
      tripId,
      driverId: 2,
      driverName: driverName,
      vehiclePlate: vehicleInfo.split(' · ')[0] || "CAB-4821",
      vehicleModel: vehicleInfo.split(' · ')[1] || "Toyota Prius",
      rating: 4.95,
      etaMinutes: 3,
      driverLat: driverLat,
      driverLng: driverLng,
    });

    try {
      const driverEmail = tabStorage.getItem("user_email") || "";
      const acceptUrl = driverEmail ? `/rides/accept/${tripId}?driverEmail=${encodeURIComponent(driverEmail)}` : `/rides/accept/${tripId}`;
      const res = await apiClient<any>(acceptUrl, { method: 'POST' });
      const dbTripId = String(res?.tripId || tripId).replace(/\D/g, "") || tripId;
      setActiveTripDbId(dbTripId);
      tabStorage.setItem('driver_trip_id', dbTripId);
      setIncoming(false);
      setState("assigned");
      setStateError("");
    } catch {
      // Demonstration fallback
      setActiveTripDbId(tripId);
      tabStorage.setItem('driver_trip_id', tripId);
      setIncoming(false);
      setState("assigned");
    }
  }

  function declineTrip() {
    setIncoming(false);
  }

  async function advanceState() {
    const idx = STATE_ORDER.indexOf(tripState);
    if (idx >= STATE_ORDER.length - 1) return;
    const nextState = STATE_ORDER[idx + 1] as TripState;

    const statusMap: Record<TripState, any> = {
      idle: "", assigned: "EN_ROUTE", en_route: "ARRIVED",
      arrived: "IN_PROGRESS", in_trip: "COMPLETED", completed: ""
    };
    const backendStatus = statusMap[tripState];

    // 1. Broadcast status update in real time to Passenger Tab 1
    if (backendStatus) {
      tripSyncService.publishStatusUpdate(
        activeTripDbId || (activeTrip ? activeTrip.id : "TRIP-LIVE"),
        backendStatus,
        `Driver status updated to ${backendStatus}`,
        activeTrip
      );
    }

    const numericTripId = Number(String(activeTripDbId || "").replace(/\D/g, ""));
    if (numericTripId > 0 && backendStatus) {
      try {
        const driverEmail = tabStorage.getItem("user_email") || "";
        const statusUrl = driverEmail
          ? `/trips/${numericTripId}/status?driverEmail=${encodeURIComponent(driverEmail)}`
          : `/trips/${numericTripId}/status`;
        await apiClient(statusUrl, {
          method: 'PUT',
          body: JSON.stringify({ tripId: numericTripId, status: backendStatus })
        });
        setStateError("");
        if (nextState === "completed") {
          fetchDriverHistory();
        }
      } catch (err: any) {
        console.warn("Backend status update:", err);
      }
    }

    setState(nextState);

    if (nextState === "completed" && activeTrip) {
      setEarnings(e => e + activeTrip.fareNum - activeTrip.commission);
      setTripsToday(t => t + 1);
      tabStorage.setItem('last_completed_trip', JSON.stringify({
        tripId: activeTripDbId,
        fare: activeTrip.fareNum,
        distance: parseFloat(activeTrip.km),
        driverName: driverName,
        vehiclePlate: vehicleInfo.split(' · ')[0] || activeTrip.id
      }));
      tabStorage.removeItem('driver_trip_id');
      setActiveTripDbId(null);
    }
  }

  async function cancelNoShow() {
    if (activeTripDbId) {
      tripSyncService.publishTripCancelled(activeTripDbId, "DRIVER", "Passenger No-Show (≥ 5 min)");
      try {
        await apiClient(`/trips/${activeTripDbId}/noshow`, { method: 'POST' });
      } catch (err: any) {
        console.error("No-show cancel error:", err);
      }
    }
    setState("idle");
    setIncoming(false);
    setActiveTripDbId(null);
    tabStorage.removeItem('driver_trip_id');
  }

  async function handleDriverCancel() {
    setCancelling(true);
    if (activeTripDbId) {
      tripSyncService.publishTripCancelled(activeTripDbId, "DRIVER", cancelReason);
      try {
        await apiClient(`/trips/${activeTripDbId}/status`, {
          method: 'PUT',
          body: JSON.stringify({
            tripId: Number(activeTripDbId),
            status: "CANCELLED",
            cancellationReason: cancelReason
          })
        });
      } catch (err: any) {
        console.error("Driver cancel error:", err);
      }
    }
    setCancelling(false);
    setShowCancelModal(false);
    setState("idle");
    setIncoming(false);
    setActiveTripDbId(null);
    tabStorage.removeItem('driver_trip_id');
  }

  function goOffline() {
    setOnline(false);
    setState("idle");
    setIncoming(false);
  }

  const tripActive = (tripState !== "idle" && tripState !== "completed") || (showIncoming && activeTrip !== null);
  const noShowMin  = arrivedSec >= 300;
  const noShowWarn = arrivedSec >= 60;
  const arrivedMin = Math.floor(arrivedSec / 60);
  const arrivedS   = arrivedSec % 60;

  const stepIndexMap: Record<TripState, number> = {
    idle: -1, assigned: 0, en_route: 1, arrived: 2, in_trip: 3, completed: 4,
  };
  const curIdx = stepIndexMap[tripState];

  const pCoords: [number, number] = (activeTrip?.pickupLat && activeTrip?.pickupLng)
    ? [activeTrip.pickupLat, activeTrip.pickupLng]
    : resolveTripCoords(activeTrip?.pickup);

  const dCoords: [number, number] = (activeTrip?.dropoffLat && activeTrip?.dropoffLng)
    ? [activeTrip.dropoffLat, activeTrip.dropoffLng]
    : resolveTripCoords(activeTrip?.dropoff);

  // Driver marker at real GPS location
  const driverSelfMarker: DriverMarkerData[] = online ? [{
    id: "driver-self",
    lat: driverLat,
    lng: driverLng,
    name: driverName,
    plate: vehicleInfo.split('·')[0]?.trim() || "CAB-4821",
    isSelf: true,
    eta: 0,
    heading: tripState === "in_trip" ? 180 : 45,
  }] : [];



  return (
    <div className="min-h-[calc(100vh-65px)] w-full flex flex-col lg:flex-row bg-[#08111e] overflow-hidden text-white">

      {/* ── LEFT COLUMN: WIDE LIVE GPS NAVIGATION MAP (Desktop main area, mobile top) ── */}
      <div className="order-1 flex-1 min-h-[48vh] lg:min-h-0 lg:h-[calc(100vh-65px)] relative overflow-hidden">

        {/* Live OsmMap */}
        <OsmMap
          height="100%"
          dark={isDarkMode}
          animate={tripActive}
          showPickup={tripActive}
          showDropoff={tripActive}
          pickupAddress={activeTrip?.pickup}
          dropoffAddress={activeTrip?.dropoff}
          pickupLat={tripState === "in_trip" ? driverLat : pCoords[0]}
          pickupLng={tripState === "in_trip" ? driverLng : pCoords[1]}
          dropoffLat={dCoords[0]}
          dropoffLng={dCoords[1]}
          myLat={driverLat}
          myLng={driverLng}
          driverMarkers={driverSelfMarker}
          autoCenter={true}
          onMapReady={(map) => { mapRef.current = map; }}
          className="w-full h-full"
        />

        {/* FLOATING NAVIGATION HUD (Turn-by-Turn Banner) */}
        {tripActive && activeTrip && (
          <div className="absolute top-4 left-4 right-4 sm:right-auto sm:max-w-md z-[900]">
            <div className="bg-[#091426]/95 backdrop-blur-md border border-slate-700/80 rounded-2xl p-3.5 shadow-2xl flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-blue-600/30 border border-blue-500/50 flex items-center justify-center text-2xl flex-none">
                {tripState === "in_trip" ? "🏁" : "📍"}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-blue-400">
                    {tripState === "in_trip" ? "DESTINATION NAVIGATION" : "PICKUP NAVIGATION"}
                  </span>
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                </div>
                <p className="text-xs font-bold text-white truncate mt-0.5">
                  {tripState === "in_trip" ? activeTrip.dropoff : activeTrip.pickup}
                </p>
                <p className="text-[10px] font-mono text-slate-400">
                  {tripState === "in_trip" ? `${activeTrip.km} km remaining · Turn in 400m` : "1.2 km away · Estimated arrival 3 min"}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* TOP RIGHT: Floating Map Controls */}
        <div className="absolute top-4 right-4 z-[900] flex flex-col gap-2">
          <button
            onClick={() => setIsDarkMode(!isDarkMode)}
            title="Toggle Map Style"
            className="w-10 h-10 bg-[#091426]/95 hover:bg-slate-800 text-white rounded-xl shadow-xl border border-slate-700 flex items-center justify-center text-sm transition-all active:scale-95"
          >
            {isDarkMode ? "🌙" : "☀️"}
          </button>

          <button
            onClick={() => mapRef.current?.zoomIn()}
            title="Zoom In"
            className="w-10 h-10 bg-[#091426]/95 hover:bg-slate-800 text-white font-black text-lg rounded-xl shadow-xl border border-slate-700 flex items-center justify-center transition-all active:scale-95"
          >
            +
          </button>

          <button
            onClick={() => mapRef.current?.zoomOut()}
            title="Zoom Out"
            className="w-10 h-10 bg-[#091426]/95 hover:bg-slate-800 text-white font-black text-lg rounded-xl shadow-xl border border-slate-700 flex items-center justify-center transition-all active:scale-95"
          >
            −
          </button>
        </div>

        {/* BOTTOM RIGHT: Follow Car Button */}
        <div className="absolute bottom-6 right-6 z-[900]">
          <button
            onClick={followMyCar}
            title="Center map on my vehicle"
            className="group flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-black text-xs shadow-2xl border border-blue-400/50 active:scale-95 transition-all"
          >
            <span className="text-base group-hover:scale-110 transition-transform">🚗</span>
            <span>Follow My Car</span>
          </button>
        </div>

        {/* BOTTOM LEFT: Telemetry HUD (Speedometer / GPS accuracy) */}
        {online && (
          <div className="absolute bottom-6 left-6 z-[900] hidden sm:flex items-center gap-2">
            <div className="bg-[#091426]/90 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-slate-700/80 shadow-xl flex items-center gap-3 font-mono text-xs">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span className="text-slate-400">SPEED:</span>
                <span className="font-extrabold text-white">{tripState === "in_trip" ? "38 km/h" : "0 km/h"}</span>
              </div>
              <span className="text-slate-700">|</span>
              <div className="flex items-center gap-1">
                <span className="text-slate-400">GPS:</span>
                <span className="text-emerald-400 font-bold">{myCoords ? "LIVE (3m)" : "SIMULATED"}</span>
              </div>
            </div>
          </div>
        )}

      </div>

      {/* ── RIGHT COLUMN: DRIVER COCKPIT & TRIP DISPATCH (Desktop sidebar, mobile bottom) ── */}
      <div className="order-2 w-full lg:w-[460px] xl:w-[500px] flex-none bg-[#091426] border-l border-slate-800/80 flex flex-col z-20 shadow-2xl">

        {/* Driver Profile Header */}
        <header className="px-5 pt-4 pb-3.5 flex items-center justify-between border-b border-slate-800/80 flex-none bg-slate-900/40">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center font-black text-sm shadow-lg border border-blue-400/40">
              {driverInitials}
            </div>
            <div>
              <p className="font-extrabold text-white text-sm leading-tight">{driverName}</p>
              <p className="text-xs text-slate-400 font-mono mt-0.5">{vehicleInfo} · ★ 4.91</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <WsLive label="WS" connected={online} />
            {/* Online / Offline switch */}
            <button
              onClick={() => online ? goOffline() : setOnline(true)}
              className={`relative w-14 h-7 rounded-full transition-colors duration-300 ${online ? "bg-emerald-500" : "bg-slate-700"}`}
            >
              <span className={`absolute top-0.5 left-0.5 w-6 h-6 bg-white rounded-full shadow-md transition-transform duration-300 ${online ? "translate-x-7" : ""}`} />
            </button>
            <span className={`text-xs font-black tracking-wide ${online ? "text-emerald-400" : "text-slate-500"}`}>
              {online ? "ONLINE" : "OFFLINE"}
            </span>
          </div>
        </header>

        {/* Cockpit / Trip History Switcher */}
        <div className="px-5 pt-3 pb-2 border-b border-slate-800/60 flex items-center gap-2 bg-slate-900/20">
          <button
            type="button"
            onClick={() => setDriverTab("cockpit")}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold transition-all ${
              driverTab === "cockpit"
                ? "bg-blue-600 text-white shadow"
                : "bg-slate-800/60 text-slate-400 hover:text-white"
            }`}
          >
            🚗 Live Cockpit
          </button>
          <button
            type="button"
            onClick={() => {
              setDriverTab("history");
              fetchDriverHistory();
            }}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 ${
              driverTab === "history"
                ? "bg-emerald-600 text-white shadow"
                : "bg-slate-800/60 text-slate-400 hover:text-white"
            }`}
          >
            <span>📋 Trip History</span>
            {driverHistory.length > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-black/30 font-mono">
                {driverHistory.length}
              </span>
            )}
          </button>
        </div>

        {/* Scrollable Driver Controls */}
        <div className="flex-1 overflow-y-auto space-y-4 px-5 py-4">

          {driverTab === "history" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black text-white">My Trip History</h2>
                  <p className="text-[11px] text-slate-400">Saved trips for {driverName}</p>
                </div>
                <button
                  type="button"
                  onClick={fetchDriverHistory}
                  className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 hover:text-white border border-slate-700 font-bold"
                >
                  ↻ Refresh
                </button>
              </div>

              <input
                value={historySearch}
                onChange={e => setHistorySearch(e.target.value)}
                placeholder="Search by passenger, pickup, or dropoff…"
                className="w-full px-3.5 py-2 bg-slate-800/80 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />

              {historyLoading ? (
                <div className="py-10 text-center text-xs text-slate-400">Loading your trip history…</div>
              ) : (() => {
                const filtered = driverHistory.filter(t => {
                  const q = historySearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    (t.from || "").toLowerCase().includes(q) ||
                    (t.to || "").toLowerCase().includes(q) ||
                    (t.passenger || "").toLowerCase().includes(q) ||
                    (t.id || "").toLowerCase().includes(q)
                  );
                });
                if (filtered.length === 0) {
                  return (
                    <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-8 text-center">
                      <p className="text-2xl mb-2">📭</p>
                      <p className="text-xs font-bold text-slate-300">No trips recorded in database yet</p>
                      <p className="text-[11px] text-slate-500 mt-1">Completed or cancelled trips will appear here automatically.</p>
                    </div>
                  );
                }
                return (
                  <div className="space-y-2.5">
                    {filtered.map((t: any) => (
                      <div key={t.id} className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-mono text-slate-400">
                            {t.id} · {t.date} {t.time}
                          </span>
                          <Pill color={t.status === "completed" ? "green" : t.status === "cancelled" ? "red" : "blue"}>
                            {String(t.status || "").toUpperCase()}
                          </Pill>
                        </div>
                        <div className="text-xs space-y-1">
                          <p className="text-slate-200 font-semibold truncate">🟢 {t.from}</p>
                          <p className="text-slate-300 truncate">🔵 {t.to}</p>
                        </div>
                        <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 text-[11px] font-mono">
                          <span className="text-slate-400">👤 {t.passenger} · {t.km} km</span>
                          <div className="text-right">
                            <span className="text-emerald-400 font-black">{t.fare}</span>
                            <span className="text-slate-500 ml-1.5">({t.commission} comm.)</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          ) : (
            <>

          {/* OFFLINE BANNER */}
          {!online && (
            <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-7 text-center shadow-xl">
              <span className="text-5xl block mb-3">🌙</span>
              <p className="font-black text-white text-lg">You are currently offline</p>
              <p className="text-xs text-slate-400 mt-2 mb-6 leading-relaxed">
                Go online to receive incoming passenger trip requests via WebSocket across Colombo Metro.
              </p>
              <Btn v="primary" size="xl" full onClick={() => setOnline(true)}>
                Go Online & Start Earning
              </Btn>
            </div>
          )}

          {/* ONLINE IDLE (Waiting for trip) */}
          {online && tripState === "idle" && !showIncoming && (
            <div className="rounded-3xl bg-slate-900/80 border border-slate-800 p-7 text-center shadow-xl space-y-3">
              <div className="flex justify-center gap-2 mb-2">
                {[0, 1, 2].map(i => (
                  <span
                    key={i}
                    className="w-3 h-3 bg-emerald-400 rounded-full"
                    style={{ animation: `blink 1.2s ease-in-out ${i * 0.22}s infinite` }}
                  />
                ))}
              </div>
              <p className="font-black text-white text-base">Waiting for Trip Requests…</p>
              <p className="text-xs text-slate-400 font-mono">Listening on /ws/trips & Cross-Tab Sync</p>



              <p className="text-[11px] text-emerald-400 font-semibold pt-1">
                ✓ GPS Telemetry Active · Vehicle Available ({vehicleInfo})
              </p>
            </div>
          )}

          {/* INCOMING TRIP OFFER (Dispatch Card) */}
          {showIncoming && tripState === "idle" && activeTrip && (
            <div
              className="rounded-3xl bg-gradient-to-b from-blue-950 to-slate-900 border-2 border-emerald-400/70 p-5 shadow-2xl"
              style={{ animation: "slide-in .35s cubic-bezier(.22,1,.36,1) both" }}
            >
              <div className="flex items-center justify-between mb-3.5">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 bg-emerald-400 rounded-full animate-ping" />
                  <p className="font-black text-white text-sm">New Trip Request</p>
                </div>
                <Pill color="green">Instant Dispatch</Pill>
              </div>

              {/* Passenger & fare */}
              <div className="flex items-center gap-3.5 p-3 bg-slate-800/80 rounded-2xl border border-slate-700/80 mb-3">
                <div className="w-12 h-12 bg-blue-600 rounded-xl flex items-center justify-center font-black text-white text-lg flex-none shadow">
                  {activeTrip.avatar}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-extrabold text-white text-sm">{activeTrip.passenger}</p>
                  <p className="text-xs text-blue-300 font-mono">★ {activeTrip.rating} Passenger Rating</p>
                </div>
                <div className="text-right flex-none">
                  <p className="font-black font-mono text-emerald-400 text-lg">{activeTrip.fare}</p>
                  <p className="text-xs text-slate-400 font-mono">
                    🛣️ {activeTrip.km} km {activeTrip.durationMin ? `· ~${activeTrip.durationMin}m` : ""}
                  </p>
                </div>
              </div>

              {/* Route */}
              <div className="bg-slate-900/90 rounded-2xl p-3.5 mb-3 space-y-2 border border-slate-800">
                <div className="flex items-start gap-2.5">
                  <span className="w-2.5 h-2.5 bg-emerald-400 rounded-full flex-none mt-1" />
                  <div>
                    <span className="text-[10px] font-mono text-slate-500 uppercase">Pickup</span>
                    <p className="text-xs text-slate-200 font-semibold">{activeTrip.pickup}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="w-2.5 h-2.5 bg-blue-400 rounded-full flex-none mt-1" />
                  <div>
                    <span className="text-[10px] font-mono text-slate-500 uppercase">Dropoff</span>
                    <p className="text-xs text-slate-200 font-semibold">{activeTrip.dropoff}</p>
                  </div>
                </div>
              </div>

              {/* Commission info */}
              <div className="flex items-center justify-between text-xs text-slate-400 font-mono mb-4 px-1">
                <span>Your Net: <strong className="text-emerald-400">LKR {(activeTrip.fareNum - activeTrip.commission).toLocaleString()}</strong></span>
                <span>Platform fee: <strong className="text-orange-400">LKR {activeTrip.commission}</strong> (15%)</span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Btn v="danger" size="lg" full onClick={declineTrip}>Decline</Btn>
                <Btn v="primary" size="lg" full onClick={acceptTrip}>Accept Trip</Btn>
              </div>
            </div>
          )}

          {/* ACTIVE TRIP PROGRESSION */}
          {tripActive && activeTrip && (
            <div className="space-y-3.5">
              {/* Progress stepper */}
              <div className="flex items-center px-1">
                {STATE_ORDER.filter(s => s !== "completed").map((s, i) => {
                  const idx = STATE_ORDER.indexOf(s);
                  const done   = idx < curIdx;
                  const active = idx === curIdx;
                  return (
                    <div key={s} className="flex items-center flex-1">
                      <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-black flex-none transition-all
                        ${done ? "bg-emerald-500 text-white" : active ? "bg-blue-600 text-white shadow-lg shadow-blue-600/50 scale-105" : "bg-slate-800 text-slate-500"}`}>
                        {done ? "✓" : STATE_META[s].icon}
                      </div>
                      {i < STATE_ORDER.filter(s => s !== "completed").length - 1 && (
                        <div className={`flex-1 h-0.5 mx-1 rounded-full transition-colors ${done ? "bg-emerald-500" : "bg-slate-800"}`} />
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between px-1">
                <p className="text-xs font-black text-emerald-400 font-mono uppercase tracking-wider">
                  {STATE_META[tripState].label}
                </p>
                <p className="text-xs text-slate-400 font-mono">{activeTrip.id}</p>
              </div>

              {stateError && (
                <div className="bg-red-950/80 border border-red-500/80 rounded-xl px-3.5 py-2 text-xs text-red-200 font-mono">
                  ⚠️ {stateError}
                </div>
              )}

              {/* Passenger Card */}
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 shadow-lg">
                <div className="flex items-center gap-3.5 mb-3">
                  <div className="w-12 h-12 rounded-2xl bg-blue-600 flex items-center justify-center font-black text-white text-lg flex-none">
                    {activeTrip.avatar}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-black text-white text-sm">{activeTrip.passenger}</p>
                    <p className="text-xs text-slate-400 font-mono">★ {activeTrip.rating} rating</p>
                  </div>
                  <div className="text-right flex-none">
                    <p className="font-black font-mono text-emerald-400 text-base">{activeTrip.fare}</p>
                    <p className="text-[11px] text-slate-400 font-mono">
                      🛣️ {activeTrip.km} km {activeTrip.durationMin ? `· ~${activeTrip.durationMin}m` : ""}
                    </p>
                  </div>
                </div>

                <div className="space-y-2 border-t border-slate-800 pt-3">
                  <div className="flex items-start gap-2.5">
                    <span className="w-2.5 h-2.5 bg-emerald-400 rounded-full flex-none mt-1" />
                    <div>
                      <span className="text-[10px] font-mono text-slate-500">PICKUP</span>
                      <p className="text-xs text-slate-200 font-semibold">{activeTrip.pickup}</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span className="w-2.5 h-2.5 bg-blue-400 rounded-full flex-none mt-1" />
                    <div>
                      <span className="text-[10px] font-mono text-slate-500">DROPOFF</span>
                      <p className="text-xs text-slate-200 font-semibold">{activeTrip.dropoff}</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* In-Trip elapsed timer */}
              {tripState === "in_trip" && (
                <div className="bg-slate-900 border border-emerald-500/40 rounded-2xl px-4 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 bg-emerald-400 rounded-full animate-ping" />
                    <span className="text-xs font-bold text-emerald-300">Trip In Progress</span>
                  </div>
                  <p className="font-black font-mono text-white text-2xl">{formatTime(elapsedSec)}</p>
                </div>
              )}

              {/* No-show timer */}
              {tripState === "arrived" && noShowWarn && (
                <div className={`rounded-2xl border px-4 py-3.5 transition-colors ${
                  noShowMin ? "bg-orange-950/70 border-orange-500" : "bg-slate-900 border-slate-800"
                }`}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className={`font-black text-sm ${noShowMin ? "text-orange-300" : "text-slate-300"}`}>
                        {noShowMin ? "⚠️ Passenger No-Show Eligible" : "⏳ Waiting at Pickup Point"}
                      </p>
                      <p className={`text-xs font-mono mt-1 ${noShowMin ? "text-orange-400" : "text-slate-400"}`}>
                        {arrivedMin}m {arrivedS}s waiting {noShowMin ? "— Cancel without penalty" : "— 5:00 threshold"}
                      </p>
                    </div>
                    {noShowMin && (
                      <button
                        onClick={cancelNoShow}
                        className="bg-orange-600 hover:bg-orange-500 text-white font-black text-xs px-3.5 py-2 rounded-xl transition-all shadow"
                      >
                        Cancel No-Show
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Main Action Button */}
              {STATE_META[tripState].next && (
                <Btn v="primary" size="xl" full onClick={advanceState}>
                  {STATE_META[tripState].next}
                </Btn>
              )}

              {/* Cancel button */}
              {tripState !== "in_trip" && (
                <button
                  onClick={() => setShowCancelModal(true)}
                  className="w-full text-xs text-red-400 hover:text-red-300 hover:bg-red-950/40 border border-red-800/40 py-2.5 rounded-xl font-bold transition-all"
                >
                  ✕ Cancel Trip with Reason
                </button>
              )}
            </div>
          )}

          {/* COMPLETED TRIP SUMMARY */}
          {tripState === "completed" && activeTrip && (
            <div
              className="bg-slate-900 border border-emerald-500/50 rounded-3xl p-6 text-center shadow-2xl space-y-4"
              style={{ animation: "slide-in .4s cubic-bezier(.22,1,.36,1) both" }}
            >
              <div>
                <span className="text-5xl block mb-2">🏁</span>
                <h2 className="font-black text-white text-xl">Trip Successfully Completed!</h2>
                <p className="text-emerald-400 font-mono text-3xl font-black mt-1">{activeTrip.fare}</p>
                <p className="text-xs text-slate-400 font-mono mt-1">
                  {activeTrip.id} · {activeTrip.km} km · {formatTime(elapsedSec)}
                </p>
              </div>

              {/* REAL-TIME PASSENGER PAYMENT STATUS / RECEIPT */}
              {paidReceiptInfo ? (
                <div className="bg-emerald-500/15 border-2 border-emerald-400/70 rounded-2xl p-4 text-left space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-emerald-300 uppercase tracking-wider font-mono">
                      ✅ Passenger Payment Confirmed
                    </span>
                    <Pill color="green">PAID BY {paidReceiptInfo.method}</Pill>
                  </div>
                  <p className="text-sm font-black text-white font-mono">
                    LKR {Math.round(paidReceiptInfo.amount || activeTrip.fareNum).toLocaleString()} · Paid via {paidReceiptInfo.method}
                  </p>
                  {paidReceiptInfo.txnId && (
                    <p className="text-[11px] text-emerald-200/80 font-mono">
                      Receipt Ref: {paidReceiptInfo.txnId}
                    </p>
                  )}
                </div>
              ) : (
                <div className="bg-emerald-950/60 border border-emerald-500/40 rounded-2xl p-3.5 text-left">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-lg">💵</span>
                      <span className="text-xs font-black text-emerald-300 uppercase tracking-wider font-mono">
                        Payment Collection Instruction
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-amber-300 animate-pulse">Waiting for passenger…</span>
                  </div>
                  <p className="text-xs font-bold text-white leading-relaxed">
                    • <span className="text-emerald-400 font-black">If Cash:</span> Collect exactly <span className="font-mono underline font-black text-emerald-300">{activeTrip.fare}</span> from passenger before departure.
                  </p>
                  <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                    • <span className="text-blue-300 font-bold">If Card / Wallet:</span> Auto-settled digitally. Advise passenger total charged is <span className="font-mono font-bold text-white">{activeTrip.fare}</span>.
                  </p>
                </div>
              )}

              {/* DETAILED COST & FUEL/FARE BREAKDOWN */}
              <div className="bg-slate-800/70 rounded-2xl p-3.5 text-xs font-mono text-left space-y-2 border border-slate-700">
                <div className="flex justify-between items-center pb-1.5 border-b border-slate-700/60">
                  <span className="font-bold text-slate-300 uppercase text-[10px] tracking-wider">Fare Calculation Breakdown</span>
                  <span className="text-[10px] text-emerald-400 font-bold">Standard Tier</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Base Vehicle Tier Rate</span>
                  <span className="text-slate-200">LKR 200.00</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Distance & Fuel Factor ({activeTrip.km} km × LKR 33)</span>
                  <span className="text-slate-200">LKR {(parseFloat(activeTrip.km) * 33).toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Platform Operations Fee</span>
                  <span className="text-slate-200">LKR 4.00</span>
                </div>
                <div className="flex justify-between font-bold text-white pt-1 border-t border-slate-700/40">
                  <span>Total Calculated Fare</span>
                  <span className="text-emerald-300">{activeTrip.fare}</span>
                </div>
                <div className="flex justify-between text-orange-400 pt-1">
                  <span>Platform Commission (15%)</span>
                  <span>− LKR {activeTrip.commission}</span>
                </div>
                <div className="flex justify-between border-t border-slate-700 pt-2 mt-1">
                  <span className="text-emerald-300 font-bold">Your Net Payout</span>
                  <span className="text-emerald-400 font-black text-sm">
                    LKR {(activeTrip.fareNum - activeTrip.commission).toLocaleString()}
                  </span>
                </div>
              </div>

              {/* ACTION BUTTONS: Next Trip / View History / Go Offline */}
              <div className="space-y-2 pt-1">
                <div className="grid grid-cols-2 gap-2.5">
                  <Btn v="primary" size="lg" full onClick={() => { setState("idle"); setActiveTrip(null); setActiveTripDbId(null); setPaidReceiptInfo(null); }}>
                    ▶ Accept Next Trip
                  </Btn>
                  <Btn v="secondary" size="lg" full onClick={() => {
                    window.dispatchEvent(new CustomEvent('navigate', { detail: { screen: 'history' } }));
                  }}>
                    📋 View Trip History
                  </Btn>
                </div>
                <Btn v="ghost" size="md" full onClick={goOffline}>
                  Go Offline
                </Btn>
              </div>
            </div>
          )}

          {/* Shift Financial Stats Strip */}
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-4">
              <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1">Today's Earnings</p>
              <p className="text-xl font-black font-mono text-emerald-400">
                LKR {todayEarnings.toLocaleString()}
              </p>
              <p className="text-[10px] text-slate-400 font-mono mt-0.5">{tripsToday} trips completed</p>
            </div>

            <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-4">
              <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1">Commission Debt</p>
              <p className={`text-xl font-black font-mono ${commDebt > 0 ? "text-orange-400" : "text-emerald-400"}`}>
                LKR {commDebt.toLocaleString()}
              </p>
              <p className="text-[10px] text-slate-400 font-mono mt-0.5">
                {commDebt > 0 ? "Auto-deducted next trip" : "All clear ✓"}
              </p>
            </div>
          </div>
            </>
          )}

        </div>
      </div>

      {/* ── Cancel Trip Modal (UC22) ── */}
      {showCancelModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[9999] flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-sm w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <p className="font-black text-white text-base">Cancel Accepted Trip</p>
              <button onClick={() => setShowCancelModal(false)} className="text-slate-400 hover:text-white">✕</button>
            </div>
            <p className="text-xs text-slate-400">
              Please specify the cancellation reason. Cancellations are audited for dispatch performance metrics.
            </p>
            <div className="space-y-2">
              {[
                "Vehicle breakdown / technical issue",
                "Severe traffic congestion / blocked road",
                "Passenger requested cancellation via call",
                "Safety concern / bad weather",
                "Personal emergency"
              ].map(reason => (
                <label key={reason} className="flex items-center gap-2.5 p-3 bg-slate-800/80 rounded-xl cursor-pointer hover:bg-slate-700 transition-colors border border-slate-700">
                  <input
                    type="radio"
                    name="driverCancelReason"
                    value={reason}
                    checked={cancelReason === reason}
                    onChange={() => setCancelReason(reason)}
                    className="accent-blue-500"
                  />
                  <span className="text-xs text-slate-200 font-semibold">{reason}</span>
                </label>
              ))}
            </div>
            <div className="flex gap-2.5 pt-2">
              <button
                onClick={() => setShowCancelModal(false)}
                className="flex-1 py-3 rounded-xl bg-slate-800 text-slate-300 font-bold text-xs hover:bg-slate-700"
              >
                Back
              </button>
              <button
                onClick={handleDriverCancel}
                disabled={cancelling}
                className="flex-1 py-3 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs shadow-lg transition-all"
              >
                {cancelling ? "Cancelling..." : "Confirm Cancel"}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
