import { useEffect, useState } from "react";
import { Btn, Card, Pill } from "../ui";
import { apiClient } from "../api/apiClient";
import { tabStorage } from "../utils/storage";

interface HomeProps {
  onNavigate: (screen: "home" | "booking" | "driver" | "payment" | "review" | "history" | "profile") => void;
}

const FLEET_TIERS = [
  { icon: "🛺", name: "Tuk-Tuk",      desc: "Quick 3-wheeler hops",  rate: "LKR 120 base · 48/km" },
  { icon: "🚗", name: "Standard",     desc: "A/C Sedan · up to 4",   rate: "LKR 200 base · 33/km" },
  { icon: "🚐", name: "Streetify XL", desc: "SUV / Van · up to 7",   rate: "LKR 350 base · 52/km" },
  { icon: "🏍️", name: "Moto",         desc: "Fastest solo commute",  rate: "LKR 80 base · 26/km"  },
];

export default function ScreenHome({ onNavigate }: HomeProps) {
  const role = (tabStorage.getItem("user_role") || "passenger").toLowerCase();
  const isDriver = role === "driver";
  const userName = tabStorage.getItem("user_name") || (isDriver ? "Driver" : "Passenger");
  const userEmail = tabStorage.getItem("user_email") || "";
  const vehicleInfo = tabStorage.getItem("vehicle_info") || "Verified Eco-Fleet Vehicle";

  const [trips, setTrips] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const endpoint = isDriver
          ? (userEmail ? `/rides/driver/history?driverEmail=${encodeURIComponent(userEmail)}` : "/rides/driver/history")
          : (userEmail ? `/rides/history?passengerEmail=${encodeURIComponent(userEmail)}` : "/rides/history");
        const data = await apiClient<any[]>(endpoint);
        if (!cancelled) setTrips(Array.isArray(data) ? data : []);
      } catch {
        if (!cancelled) setTrips([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [isDriver, userEmail]);

  const completedTrips = trips.filter(t => String(t.status || "").toLowerCase() === "completed");
  const totalAmount = completedTrips.reduce((s, t) => s + (Number(t.fareAmount) || 0), 0);
  const recentTrips = trips.slice(0, 3);

  return (
    <div className="min-h-[calc(100vh-65px)] py-8 px-4 sm:px-6 relative z-0">
      <div className="absolute inset-0 -z-10 bg-[url('/hero-bg.jpg')] bg-cover bg-center opacity-20" />
      <div className="absolute inset-0 -z-10 bg-slate-950/80 backdrop-blur-[32px]" />

      <div className="max-w-5xl mx-auto space-y-6">
        {/* Hero Welcome Banner (Uber / PickMe style) */}
        <Card className="p-6 sm:p-8 bg-gradient-to-br from-[#0c1d38] via-[#0a172e] to-[#08221e] border border-emerald-500/25">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-5">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Pill color="green">{isDriver ? "DRIVER PARTNER" : "PASSENGER"}</Pill>
                <span className="text-xs font-mono text-slate-400">Streetify Sri Lanka · Live Platform</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-black text-white">
                {isDriver ? `Welcome back, ${userName}` : `Where to, ${userName}?`}
              </h1>
              <p className="text-sm text-slate-300 max-w-xl">
                {isDriver
                  ? `Vehicle: ${vehicleInfo}. Go online on your Driver Dashboard to accept live ride requests, track earnings, and view completed trips.`
                  : "Book reliable Tuk-Tuks, Cars, Vans, or Motos across Sri Lanka with upfront LKR fares, live GPS tracking, and PayHere/Stripe/Cash checkout."}
              </p>
            </div>

            <div className="flex flex-wrap gap-3 flex-none">
              {isDriver ? (
                <Btn v="eco" size="lg" onClick={() => onNavigate("driver")}>
                  🚗 Open Driver Dashboard
                </Btn>
              ) : (
                <Btn v="eco" size="lg" onClick={() => onNavigate("booking")}>
                  🚕 Book a Ride Now
                </Btn>
              )}
              <Btn v="secondary" size="lg" onClick={() => onNavigate("history")}>
                📋 Trip History
              </Btn>
            </div>
          </div>
        </Card>

        {/* Live Account Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card className="p-4 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-xl">
              {isDriver ? "🚘" : "🛣️"}
            </div>
            <div>
              <p className="text-xs text-slate-400">Completed Trips</p>
              <p className="text-xl font-black font-mono text-white">
                {loading ? "…" : completedTrips.length}
              </p>
            </div>
          </Card>

          <Card className="p-4 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-xl">
              {isDriver ? "💰" : "💳"}
            </div>
            <div>
              <p className="text-xs text-slate-400">{isDriver ? "Total Trip Earnings (Net 85%)" : "Total Spent"}</p>
              <p className="text-xl font-black font-mono text-emerald-400">
                {loading ? "…" : `LKR ${Math.round(isDriver ? totalAmount * 0.85 : totalAmount).toLocaleString()}`}
              </p>
            </div>
          </Card>

          <Card className="p-4 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-xl">
              📋
            </div>
            <div>
              <p className="text-xs text-slate-400">Total Recorded Trips</p>
              <p className="text-xl font-black font-mono text-white">
                {loading ? "…" : trips.length}
              </p>
            </div>
          </Card>
        </div>

        {/* Quick Actions */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {(isDriver
            ? [
                { icon: "🚗", title: "Go Online",      sub: "Accept live rides",    screen: "driver"  as const },
                { icon: "📋", title: "Trip History",   sub: "Past trips & fares",   screen: "history" as const },
                { icon: "🛡️", title: "85% Payout",     sub: "15% platform fee",     screen: "driver"  as const },
                { icon: "👤", title: "Driver Profile", sub: "Account & vehicle",    screen: "profile" as const },
              ]
            : [
                { icon: "🚕", title: "Book a Ride",    sub: "Live map & fares",     screen: "booking" as const },
                { icon: "💳", title: "Payments",       sub: "PayHere / Stripe / Cash", screen: "payment" as const },
                { icon: "⭐", title: "Rate Trip",      sub: "Feedback & disputes",  screen: "review"  as const },
                { icon: "👤", title: "My Profile",     sub: "Emergency +94 contact",screen: "profile" as const },
              ]
          ).map(item => (
            <button
              key={item.title}
              type="button"
              onClick={() => onNavigate(item.screen)}
              className="text-left p-4 rounded-2xl bg-slate-900/80 hover:bg-slate-800/90 border border-slate-800 hover:border-emerald-500/40 transition-all cursor-pointer"
            >
              <span className="text-2xl block mb-2">{item.icon}</span>
              <p className="font-bold text-sm text-white">{item.title}</p>
              <p className="text-xs text-slate-400 mt-0.5">{item.sub}</p>
            </button>
          ))}
        </div>

        {/* Bottom 2-Column Info: Recent Activity + Streetify Fleet & Rates */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-white">Recent Trips</h2>
              <button
                type="button"
                onClick={() => onNavigate("history")}
                className="text-xs font-bold text-emerald-400 hover:underline"
              >
                View all →
              </button>
            </div>
            {loading ? (
              <p className="text-xs text-slate-400 py-4">Loading recent trips…</p>
            ) : recentTrips.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">
                No trips yet. {isDriver ? "Go online to accept your first ride!" : "Book your first Streetify ride today!"}
              </div>
            ) : (
              <div className="space-y-2.5">
                {recentTrips.map((t: any) => (
                  <div key={t.id} className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{t.from} → {t.to}</p>
                      <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                        {t.date} {t.time} · {t.km} km
                      </p>
                    </div>
                    <div className="text-right flex-none">
                      <p className="text-xs font-black font-mono text-emerald-400">{t.fare}</p>
                      <Pill color={t.status === "completed" ? "green" : t.status === "cancelled" ? "red" : "blue"}>
                        {String(t.status || "").toUpperCase()}
                      </Pill>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-extrabold text-white">Streetify Eco-Fleet & Standard Rates</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {FLEET_TIERS.map(v => (
                <div key={v.name} className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 flex items-center gap-3">
                  <span className="text-2xl">{v.icon}</span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white">{v.name}</p>
                    <p className="text-[11px] text-slate-400">{v.desc}</p>
                    <p className="text-[10px] font-mono text-emerald-400 mt-0.5">{v.rate}</p>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
