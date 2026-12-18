import { createFileRoute, Link, redirect, useNavigate, isRedirect } from "@tanstack/react-router";
import { getCurrentUser, logoutUser } from "@/lib/auth.server";
import {
  firebaseSignOutUser,
  refreshFcmTokenSilently,
  subscribeForegroundFcmMessages,
} from "@/lib/firebase";
import { registerFcmDevice } from "@/lib/fcm-devices.server";
import { getDashboardData, updateUserPreferences } from "@/lib/dashboard.server";
import { triggerSosAlert } from "@/lib/emergency-sos.server";
import { motion, AnimatePresence } from "motion/react";
import { toast } from "sonner";
import {
  Home,
  House,
  BadgeCheck,
  Microchip,
  BellRing,
  Map,
  ShieldCheck,
  Siren,
  MapPin,
  Cpu,
  Users,
  FileText,
  MessageSquare,
  Sun,
  Bell,
  ChevronDown,
  Navigation,
  Activity,
  ArrowRight,
  Phone,
  Settings,
  AlertTriangle,
  Menu,
  X,
  Compass,
  CheckCircle2,
  Clock,
  Mic,
  MessageCircle,
  User,
  LogOut,
  Cloud,
  CloudRain,
  CloudSnow,
  CloudLightning,
  CloudFog,
  CloudOff,
  LocateFixed,
  RefreshCw,
  Newspaper,
  Sparkles,
} from "lucide-react";
import { useEffect, useState, useMemo } from "react";
import { LocationWeatherProvider } from "@/components/dashboard/LocationWeatherContext";
import {
  useLocationWeather,
  formatLocationSourceLabel,
} from "@/components/dashboard/location-weather-hooks";
import logoImg from "@/assets/logo.png";
import sidebarImg from "@/assets/sidebar_image.jpg";
import avatar1 from "@/assets/avatar-1.jpg";
import avatar2 from "@/assets/avatar-2.jpg";
import { HomeDashboardView } from "../components/dashboard/HomeDashboardView";
import { RideVerificationView } from "../components/dashboard/RideVerificationView";
import { JourneyGuardianView } from "../components/dashboard/JourneyGuardianView";
import { EmergencySosView } from "../components/dashboard/EmergencySosView";
import { SafeZonesView } from "../components/dashboard/SafeZonesView";
import { MyReportsView } from "../components/dashboard/MyReportsView";
import { CommunityView } from "../components/dashboard/CommunityView";
import { HerCommunityView } from "../components/community/HerCommunityView";
import { SafetyNewsTabView } from "../components/community/SafetyNewsTabView";
import { SafetyIntelligenceView } from "../components/dashboard/SafetyIntelligenceView";
import { Features as PremiumFeatures } from "@/components/landing/Sections";
import avatar3 from "@/assets/avatar-3.jpg";

export const Route = createFileRoute("/dashboard")({
  beforeLoad: async () => {
    try {
      const res = await getCurrentUser();
      if (!res?.user) {
        throw redirect({ to: "/login" });
      }
      return { authUser: res.user };
    } catch (err) {
      if (isRedirect(err)) throw err;
      throw redirect({ to: "/login" });
    }
  },
  loader: async () => {
    try {
      const res = await getDashboardData();
      return {
        dashboardData: res?.user,
        weatherData: res?.weather,
        publicFeed: res?.publicFeed,
        stats: res?.stats,
      };
    } catch (err) {
      console.warn("Dashboard loader fallback triggered:", err);
      return {
        dashboardData: {
          id: "authenticated-user",
          full_name: "SHEield Member",
          email: "member@sheield.ai",
          phone: "+91 98765 43210",
          safety_score: 95,
          emergency_contact_name: null,
          emergency_contact_number: null,
          emergency_contacts: [],
          profile_image: null,
          membership: "Standard Member",
          role: "USER",
          preferences: {
            risk_alerts: true,
            silent_guardian: true,
            location_sharing: true,
          },
          journeys: [],
          reports: [],
          notifications: [],
          sos_alerts: [],
        },
        weatherData: null,
        publicFeed: [],
        stats: {
          journeysCount: 0,
          alertsCount: 0,
          reportsCount: 0,
          checkinsCount: 0,
          activeObserversCount: 0,
        },
      };
    }
  },
  component: DashboardPage,
});

interface GreetingData {
  text: string;
  subtitle: string;
}

function getGreetingData(date: Date): GreetingData {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) {
    return {
      text: "🌅 Good Morning",
      subtitle: "You're in a safe area. Stay alert, stay confident.",
    };
  }
  if (hour >= 12 && hour < 17) {
    return {
      text: "☀️ Good Afternoon",
      subtitle: "Hope you're having a productive day. Stay safe wherever you go.",
    };
  }
  if (hour >= 17 && hour < 20) {
    return {
      text: "🌇 Good Evening",
      subtitle: "As the day winds down, let SHEield AI guide you safely home.",
    };
  }
  return {
    text: "🌙 Good Night",
    subtitle: "Late-night journeys deserve extra care. Stay safe and travel confidently.",
  };
}

interface SidebarNavItemProps {
  label: string;
  icon: any;
  action?: () => void;
  isDanger?: boolean;
  isActive: boolean;
  isCompact: boolean;
  badge?: string;
}

function SidebarNavItem({
  label,
  icon: Icon,
  action,
  isDanger,
  isActive,
  isCompact,
  badge,
}: SidebarNavItemProps) {
  const [isHovered, setIsHovered] = useState(false);

  const buttonClass = `group flex items-center transition-all duration-300 relative cursor-pointer ${
    isCompact
      ? "h-11 w-11 rounded-2xl justify-center mx-auto"
      : "w-full justify-between px-3.5 py-2.5 rounded-2xl"
  } ${
    isDanger
      ? "text-red-600 hover:bg-red-50 hover:text-red-700 font-semibold"
      : isActive
        ? "bg-[#6E2D62] text-white font-semibold shadow-xs"
        : "text-[#5A365F] hover:bg-[#6D2E5B]/5 hover:text-[#7B3F8C]"
  }`;

  const iconClass = `h-5 w-5 shrink-0 transition-colors duration-200 ${
    isDanger
      ? "text-red-600 group-hover:text-red-700"
      : isActive
        ? "text-white"
        : "text-[#5A365F] group-hover:text-[#7B3F8C]"
  }`;

  return (
    <div className="relative w-full">
      <button
        onClick={action}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className={buttonClass}
      >
        <span
          className={`flex items-center ${isCompact ? "justify-center" : "gap-3 pl-1.5"} w-full`}
        >
          <Icon className={iconClass} strokeWidth={2} />
          <AnimatePresence initial={false}>
            {!isCompact && (
              <motion.span
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.3, ease: "easeInOut" }}
                className="whitespace-nowrap text-xs md:text-[13px]"
              >
                {label}
              </motion.span>
            )}
          </AnimatePresence>
        </span>

        {!isCompact && badge && (
          <span className="text-[10px] font-bold text-[#D0487D] bg-[#FCE7F0] px-1.5 py-0.5 rounded-full uppercase shrink-0">
            {badge}
          </span>
        )}

        {!isCompact && label === "SOS Emergency" && (
          <span className="h-2 w-2 rounded-full bg-red-500 animate-ping shrink-0" />
        )}
      </button>

      {/* Glassmorphic Tooltip */}
      <AnimatePresence>
        {isCompact && isHovered && (
          <motion.div
            initial={{ opacity: 0, x: -15, scale: 0.95 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: -15, scale: 0.95 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            className="absolute left-[calc(100%+16px)] top-1/2 -translate-y-1/2 z-50 pointer-events-none"
          >
            <div className="bg-white/80 backdrop-blur-md border border-[#6D2E5B]/15 px-3.5 py-2 rounded-xl shadow-[0_10px_30px_rgba(80,50,70,0.12)] text-xs font-semibold text-primary-deep whitespace-nowrap">
              {label}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function formatFirstName(fullName: string): string {
  const firstWord = fullName.trim().split(/\s+/)[0] || "";
  if (!firstWord) return "";
  return firstWord.charAt(0).toUpperCase() + firstWord.slice(1).toLowerCase();
}

function DashboardPage() {
  const loaderData = Route.useLoaderData() as {
    dashboardData: any;
    weatherData?: any;
    publicFeed?: any[];
    stats?: any;
  };

  const activeJourney = useMemo(() => {
    return (loaderData.dashboardData?.journeys || []).find((j: any) => j.status === "Active");
  }, [loaderData.dashboardData?.journeys]);

  return (
    <LocationWeatherProvider initialWeather={loaderData.weatherData} activeJourney={activeJourney}>
      <DashboardContent loaderData={loaderData} />
    </LocationWeatherProvider>
  );
}

function DashboardContent({
  loaderData,
}: {
  loaderData: {
    dashboardData: any;
    weatherData?: any;
    publicFeed?: any[];
    stats?: any;
  };
}) {
  const navigate = useNavigate();
  const dbUser = loaderData.dashboardData;

  const {
    location: sharedLocation,
    weather: sharedWeather,
    weatherLoading,
    gpsStatus,
    detectGpsLocation,
    refreshWeather,
  } = useLocationWeather();

  const unreadCount = useMemo(() => {
    return (dbUser.notifications || []).filter((n: any) => !n.read).length;
  }, [dbUser.notifications]);

  const headerLocation = useMemo(() => {
    return {
      text: sharedLocation.displayName,
      label: formatLocationSourceLabel(sharedLocation.source),
    };
  }, [sharedLocation]);

  const headerWeather = useMemo(() => {
    const w = sharedWeather;
    if (w && w.availability === "available" && w.temperature !== null) {
      let WeatherIcon = Sun;
      switch (w.iconName) {
        case "cloud":
          WeatherIcon = Cloud;
          break;
        case "cloud-rain":
          WeatherIcon = CloudRain;
          break;
        case "cloud-lightning":
          WeatherIcon = CloudLightning;
          break;
        case "cloud-fog":
          WeatherIcon = CloudFog;
          break;
        case "cloud-sun":
          WeatherIcon = Cloud;
          break;
        case "offline":
          WeatherIcon = CloudOff;
          break;
        default:
          WeatherIcon = Sun;
      }

      const observedStr = w.observedAt
        ? new Date(w.observedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : null;
      const isStale = w.isStale || w.cacheStatus === "STALE";

      return {
        available: true,
        isStale,
        temp: Math.round(w.temperature),
        condition: w.conditionText,
        icon: WeatherIcon,
        tooltip: `${w.provider}${observedStr ? ` • Observed ${observedStr}` : ""} • ${w.updatedAgo}`,
      };
    }
    return {
      available: false,
      isStale: false,
      temp: null,
      condition: "Weather unavailable",
      icon: CloudOff,
      tooltip: w?.updatedAgo || "Weather telemetry unavailable",
    };
  }, [sharedWeather]);

  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab");
      if (tabParam) {
        if (tabParam.toUpperCase() === "SOS") return "SOS Emergency";
        return tabParam;
      }
    }
    return "Home";
  });

  const handleTabChange = (newTab: string) => {
    setActiveTab(newTab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", newTab);
      window.history.replaceState({}, "", url.toString());
    }
  };

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [intelFilter, setIntelFilter] = useState("All");
  const [isCompact, setIsCompact] = useState(false);

  const [currentGreeting, setCurrentGreeting] = useState(() => getGreetingData(new Date()));

  useEffect(() => {
    const interval = setInterval(() => {
      const nextGreeting = getGreetingData(new Date());
      setCurrentGreeting((prev) => {
        if (prev.text !== nextGreeting.text) {
          return nextGreeting;
        }
        return prev;
      });
    }, 60000); // Check every 60 seconds

    return () => clearInterval(interval);
  }, []);

  // Keep FCM device token synchronized and handle foreground SOS alerts across all dashboard tabs
  useEffect(() => {
    let active = true;
    let unsubscribeFcm: (() => void) | undefined;

    refreshFcmTokenSilently().then(async (token) => {
      if (!active || !token) return;
      try {
        await registerFcmDevice({
          data: {
            fcmToken: token,
            platform: "web",
            deviceLabel:
              typeof navigator !== "undefined"
                ? `${navigator.platform || "Web"} Browser`
                : "Web Browser",
          },
        });
      } catch {
        // Silent sync should not interrupt dashboard usage
      }
    });

    subscribeForegroundFcmMessages((payload) => {
      if (!active) return;
      const title = payload.title || "EMERGENCY SOS ALERT";
      const body =
        payload.body ||
        "An emergency alert has been triggered by your registered contact. Open SHEield AI to view the incident.";
      toast.error(`${title}: ${body}`, {
        duration: 12000,
        action: {
          label: "Open SOS",
          onClick: () => handleTabChange("SOS Emergency"),
        },
      });
    }).then((unsub) => {
      if (active) unsubscribeFcm = unsub;
      else unsub();
    });

    return () => {
      active = false;
      unsubscribeFcm?.();
    };
  }, []);

  // Dynamic state loaded from PostgreSQL
  const [safetyScore, setSafetyScore] = useState(dbUser.safety_score);
  const [preferences, setPreferences] = useState({
    risk_alerts: dbUser.preferences?.risk_alerts ?? true,
    silent_guardian: dbUser.preferences?.silent_guardian ?? true,
    location_sharing: dbUser.preferences?.location_sharing ?? true,
  });

  const [reportsList, setReportsList] = useState<any[]>(dbUser.reports || []);
  const [notificationsList, setNotificationsList] = useState<any[]>(dbUser.notifications || []);
  const [journeysList, setJourneysList] = useState<any[]>(dbUser.journeys || []);

  // Counter Values sourced from real backend statistics
  const stats = loaderData?.stats;
  const [journeysCount, setJourneysCount] = useState(
    stats?.totalJourneys ?? dbUser.journeys?.length ?? 0,
  );
  const [alertsCount, setAlertsCount] = useState(
    stats?.activeAlerts ?? dbUser.sos_alerts?.length ?? 0,
  );
  const [reportsCount, setReportsCount] = useState(
    stats?.reportsSubmitted ?? dbUser.reports?.length ?? 0,
  );
  const [checkinsCount, setCheckinsCount] = useState(
    stats?.safeCheckins ?? dbUser.journeys?.length ?? 0,
  );

  useEffect(() => {
    setJourneysCount(stats?.totalJourneys ?? dbUser.journeys?.length ?? 0);
    setAlertsCount(stats?.activeAlerts ?? dbUser.sos_alerts?.length ?? 0);
    setReportsCount(stats?.reportsSubmitted ?? dbUser.reports?.length ?? 0);
    setCheckinsCount(stats?.safeCheckins ?? dbUser.journeys?.length ?? 0);
  }, [stats, dbUser.journeys?.length, dbUser.sos_alerts?.length, dbUser.reports?.length]);

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await firebaseSignOutUser();
      await logoutUser();
      toast.success("Successfully logged out.");
      navigate({ to: "/" });
    } catch (e) {
      toast.error("Logout failed.");
    } finally {
      setIsLoggingOut(false);
    }
  };

  const handlePreferenceToggle = async (key: keyof typeof preferences) => {
    const nextPrefs = { ...preferences, [key]: !preferences[key] };
    setPreferences(nextPrefs);
    try {
      await updateUserPreferences({ data: nextPrefs });
      toast.success("Preferences updated in PostgreSQL.");
    } catch (e) {
      toast.error("Failed to update preferences.");
    }
  };

  const handleSosTrigger = async () => {
    try {
      let latitude: number | undefined;
      let longitude: number | undefined;
      if (typeof navigator !== "undefined" && navigator.geolocation) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 3000 });
          });
          latitude = pos.coords.latitude;
          longitude = pos.coords.longitude;
        } catch {
          // Proceed without coordinates when GPS is unavailable
        }
      }
      const idempotencyKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `sos-${Date.now()}`;
      const res = await triggerSosAlert({
        data: { triggerType: "SILENT", latitude, longitude, idempotencyKey },
      });
      if (res?.alert) {
        setNotificationsList((prev) => [
          {
            id: res.alert.id || Date.now().toString(),
            title: `SOS Triggered (${res.deliveryStatus})`,
            message: res.messageDispatched || "SOS alert has been logged.",
            read: false,
          },
          ...prev,
        ]);
        setAlertsCount((c: number) => c + 1);
      }
      if (res?.deliveryStatus === "FCM_ACCEPTED") {
        toast.success("Silent SOS recorded. FCM accepted push alert for registered device(s).");
      } else if (res?.deliveryStatus === "PARTIALLY_SENT") {
        toast.warning("Silent SOS recorded. Some contacts have no registered push device.");
      } else if (res?.deliveryStatus === "AWAITING_CONFIGURATION") {
        toast.warning(
          "Silent SOS recorded. Contacts or Firebase FCM credentials are not configured.",
        );
      } else {
        toast.error("Silent SOS recorded, but push notifications could not be dispatched.");
      }
    } catch (e: any) {
      console.error("SOS Trigger failed", e);
      toast.error(e?.message || "Failed to trigger Silent SOS.");
    }
  };

  const unreadNotificationsCount = notificationsList.filter((n) => !n.read).length;

  return (
    <div className="min-h-screen bg-[#FFF9F6] text-[#6D2E5B] flex font-sans antialiased overflow-x-hidden">
      {/* 1. Left Sidebar - Desktop View (Hidden on mobile) */}
      <motion.aside
        animate={{
          width: isCompact ? 80 : 268,
          paddingLeft: isCompact ? 12 : 18,
          paddingRight: isCompact ? 12 : 18,
        }}
        transition={{ duration: 0.3, ease: "easeInOut" }}
        className="relative bg-white border-r border-[#6D2E5B]/10 py-5 flex flex-col justify-between hidden md:flex shrink-0 overflow-visible z-30"
      >
        {/* Background Image covering the entire sidebar */}
        <motion.div
          animate={{
            opacity: isCompact ? 0 : 1,
            x: isCompact ? -50 : 0,
          }}
          transition={{ duration: 0.3, ease: "easeInOut" }}
          className="absolute inset-0 z-0 pointer-events-none select-none overflow-hidden"
        >
          <img
            src={sidebarImg}
            alt="Sidebar background"
            className="w-full h-full object-cover object-bottom"
          />
        </motion.div>

        <div className="relative z-10 space-y-6">
          {/* Logo, Tagline & Hamburger */}
          <div
            className={`flex ${isCompact ? "flex-col items-center gap-4" : "flex-row items-center gap-2.5"}`}
          >
            <motion.button
              onClick={() => setIsCompact(!isCompact)}
              whileHover={{
                scale: 1.05,
                boxShadow: "0 0 15px rgba(123, 63, 140, 0.4)",
              }}
              whileTap={{ scale: 0.95 }}
              className="h-9 w-9 rounded-full flex items-center justify-center cursor-pointer bg-white/60 backdrop-blur-md border border-[#6D2E5B]/15 shadow-xs focus:outline-none shrink-0"
            >
              <motion.div
                animate={{ rotate: isCompact ? 180 : 0 }}
                transition={{ duration: 0.3, ease: "easeInOut" }}
                className="flex items-center justify-center"
              >
                <Menu className="h-4.5 w-4.5 text-[#5A365F]" strokeWidth={2} />
              </motion.div>
            </motion.button>

            <Link to="/" className="flex items-center gap-2.5 justify-center shrink-0">
              <img
                src={logoImg}
                alt="SHEield AI Logo"
                className="h-8 w-8 object-contain shrink-0"
              />
              <AnimatePresence initial={false}>
                {!isCompact && (
                  <motion.div
                    initial={{ opacity: 0, width: 0 }}
                    animate={{ opacity: 1, width: "auto" }}
                    exit={{ opacity: 0, width: 0 }}
                    transition={{ duration: 0.3, ease: "easeInOut" }}
                    className="leading-tight text-left overflow-hidden flex flex-col"
                  >
                    <div className="font-display text-lg font-bold text-primary-deep tracking-tight whitespace-nowrap">
                      SHEield <span className="text-secondary font-bold">AI</span>
                    </div>
                    <div className="text-[9px] tracking-wide text-muted-foreground uppercase font-semibold whitespace-nowrap">
                      Your Safety, Our Priority
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </Link>
          </div>

          {/* Navigation Links */}
          <nav className="space-y-1">
            {[
              { label: "Home", icon: House },
              { label: "Ride Verification", icon: BadgeCheck },
              { label: "Safe Route", icon: Map },
              { label: "Journey Guardian", icon: ShieldCheck },
              { label: "SOS Emergency", icon: Siren },
              { label: "Safe Zones", icon: MapPin },
              { label: "Safety Intelligence", icon: Microchip },
              { label: "Community", icon: Users },
              { label: "Safety News", icon: Newspaper, badge: "NEW" },
              { label: "My Reports", icon: FileText },
              { label: "Log Out", icon: LogOut, action: handleLogout, isDanger: true },
            ].map((item) => (
              <SidebarNavItem
                key={item.label}
                label={item.label}
                icon={item.icon}
                badge={item.badge}
                action={item.action ? item.action : () => handleTabChange(item.label)}
                isDanger={item.isDanger}
                isActive={activeTab === item.label && !item.action}
                isCompact={isCompact}
              />
            ))}
          </nav>
        </div>

        {/* AI Companion widget */}
        <AnimatePresence>
          {!isCompact && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.3, ease: "easeInOut" }}
              className="relative z-10 mt-8 overflow-hidden rounded-[26px] bg-primary-deep/90 backdrop-blur-md text-white p-5 border border-white/10 shadow-lg"
            >
              <div className="space-y-4">
                <div className="text-xs uppercase font-extrabold tracking-wider bg-white/20 inline-block px-2.5 py-0.5 rounded-full whitespace-nowrap">
                  AI Safety Companion
                </div>
                <p className="text-sm font-semibold leading-snug">Always here to keep you safe.</p>
                <button
                  onClick={() => navigate({ to: "/safety-companion" })}
                  className="w-full bg-[#C97A72] hover:bg-[#B36860] text-white font-semibold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 hover:scale-[1.02] transition shadow-md cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span>Chat with SHEI</span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.aside>

      {/* Mobile Drawer Navigation Sidebar */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex md:hidden">
            {/* Overlay */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.4 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-black"
            />
            {/* Drawer */}
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", bounce: 0.15, duration: 0.4 }}
              className="relative w-[320px] bg-white p-6 flex flex-col justify-between shadow-2xl z-10 overflow-hidden"
            >
              {/* Background Image covering the entire sidebar */}
              <div className="absolute inset-0 z-0 pointer-events-none select-none">
                <img
                  src={sidebarImg}
                  alt="Sidebar background"
                  className="w-full h-full object-cover object-bottom"
                />
              </div>

              <div className="relative z-10 space-y-6">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <img src={logoImg} alt="SHEield AI Logo" className="h-10 w-10 object-contain" />
                    <div className="leading-tight text-left">
                      <div className="font-display text-xl font-bold text-primary-deep tracking-tight">
                        SHEield <span className="text-secondary font-bold">AI</span>
                      </div>
                      <div className="text-[10px] tracking-wide text-muted-foreground uppercase font-semibold">
                        Your Safety, Our Priority
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => setMobileMenuOpen(false)}
                    className="p-1.5 rounded-full bg-gray-100/80 hover:bg-gray-200 cursor-pointer relative z-20 transition"
                  >
                    <X className="h-5 w-5 text-primary-deep" />
                  </button>
                </div>

                <nav className="space-y-1">
                  {[
                    { label: "Home", icon: House },
                    { label: "Ride Verification", icon: BadgeCheck },
                    { label: "Safe Route", icon: Map },
                    { label: "Journey Guardian", icon: ShieldCheck },
                    { label: "SOS Emergency", icon: Siren, action: handleSosTrigger },
                    { label: "Safe Zones", icon: MapPin },
                    { label: "Safety Intelligence", icon: Microchip },
                    { label: "Community", icon: Users },
                    { label: "Safety News", icon: Newspaper, badge: "NEW" },
                    { label: "My Reports", icon: FileText },
                    { label: "Log Out", icon: LogOut, action: handleLogout, isDanger: true },
                  ].map((item) => (
                    <SidebarNavItem
                      key={item.label}
                      label={item.label}
                      icon={item.icon}
                      badge={item.badge}
                      action={
                        item.action
                          ? () => {
                              item.action();
                              setMobileMenuOpen(false);
                            }
                          : () => {
                              handleTabChange(item.label);
                              setMobileMenuOpen(false);
                            }
                      }
                      isDanger={item.isDanger}
                      isActive={activeTab === item.label && !item.action}
                      isCompact={false}
                    />
                  ))}
                </nav>
              </div>

              {/* Mobile Companion widget */}
              <div className="relative overflow-hidden rounded-[26px] bg-primary-deep/90 backdrop-blur-md text-white p-5 border border-white/10 shadow-lg relative z-10">
                <div className="space-y-4">
                  <div className="text-xs uppercase font-extrabold tracking-wider bg-white/20 inline-block px-2.5 py-0.5 rounded-full">
                    AI Safety Companion
                  </div>
                  <p className="text-sm font-semibold leading-snug">
                    Always here to keep you safe.
                  </p>
                  <button
                    onClick={() => {
                      setMobileMenuOpen(false);
                      navigate({ to: "/safety-companion" });
                    }}
                    className="w-full bg-primary hover:bg-primary-hover text-white font-semibold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 hover:scale-[1.02] transition shadow-md cursor-pointer"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>Chat with SHEI</span>
                  </button>
                </div>
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* 2. Main Content Wrapper */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#FFF9F6]">
        {/* Top Header / Navbar row (hidden on Her Community which provides its own dedicated authentic header) */}
        {activeTab !== "Community" && (
          <header className="px-6 py-4 md:px-8 flex items-center justify-between border-b border-[#6D2E5B]/5 bg-white/40">
            <div className="flex items-center gap-3 md:gap-0">
              <button
                onClick={() => setMobileMenuOpen(true)}
                className="p-2 -ml-2 rounded-lg hover:bg-gray-100 md:hidden cursor-pointer"
              >
                <Menu className="h-5 w-5 text-[#54204E]" />
              </button>
              <div>
                <h1
                  className="font-serif text-xl md:text-2xl font-bold text-[#54204E] flex items-center gap-1.5"
                  suppressHydrationWarning
                >
                  {activeTab === "Community"
                    ? "Community Safety Network"
                    : `${currentGreeting.text}, ${formatFirstName(dbUser.full_name)} 👋`}
                </h1>
                <p className="text-xs text-[#817180] mt-0.5" suppressHydrationWarning>
                  {activeTab === "Community"
                    ? "Stay informed. Look out for each other."
                    : activeTab === "Safety Intelligence"
                      ? "Explore real-time safety intelligence to make informed and confident decisions."
                      : currentGreeting.subtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {/* Centralized Location Pill */}
              <div
                title={`Location Source: ${headerLocation.label} (${sharedLocation.lat.toFixed(4)}, ${sharedLocation.lng.toFixed(4)})`}
                className="hidden md:flex items-center gap-2 bg-white/80 border border-[#F0E4E9] px-3.5 py-1.5 rounded-full shadow-xs"
              >
                <MapPin className="h-3.5 w-3.5 text-[#8C4BB1] shrink-0" />
                <span className="font-semibold text-xs text-[#302139] whitespace-nowrap max-w-[180px] truncate">
                  {headerLocation.text}
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[9px] uppercase px-2 py-0.5 rounded-full font-bold whitespace-nowrap border ${
                    sharedLocation.source === "manual" || sharedLocation.source === "gps"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-purple-50 text-[#8C4BB1] border-purple-100"
                  }`}
                >
                  {(sharedLocation.source === "manual" || sharedLocation.source === "gps") && (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
                  )}
                  {headerLocation.label}
                </span>
                <button
                  type="button"
                  onClick={() => void detectGpsLocation()}
                  disabled={gpsStatus === "detecting"}
                  title="Detect Device GPS Location"
                  aria-label="Detect Device GPS Location"
                  className="p-1 rounded-full hover:bg-purple-50 text-[#6D2E5B] transition cursor-pointer disabled:opacity-50"
                >
                  <LocateFixed
                    className={`h-3.5 w-3.5 ${gpsStatus === "detecting" ? "animate-pulse" : ""}`}
                  />
                </button>
              </div>

              {/* Single Global Weather Pill */}
              <div
                title={headerWeather.tooltip}
                className="hidden sm:flex items-center gap-2 bg-white/80 border border-[#F0E4E9] px-3.5 py-1.5 rounded-full shadow-xs"
              >
                {weatherLoading && !headerWeather.available ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5 text-[#8C4BB1] animate-spin shrink-0" />
                    <span className="text-[#817180] font-normal text-[11px] whitespace-nowrap">
                      Loading weather...
                    </span>
                  </>
                ) : headerWeather.available ? (
                  <>
                    <headerWeather.icon className="h-4 w-4 shrink-0 text-sky-500" />
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="font-bold text-[#302139]">{headerWeather.temp}°C</span>
                      <span className="text-[#817180] font-normal text-[11px] whitespace-nowrap">
                        {headerWeather.condition}
                      </span>
                      {headerWeather.isStale && (
                        <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-bold">
                          Stale
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <CloudOff className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                    <span className="text-[#817180] font-normal text-[11px] whitespace-nowrap">
                      Weather unavailable
                    </span>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => void refreshWeather(true)}
                  disabled={weatherLoading}
                  title="Refresh weather"
                  aria-label="Refresh weather"
                  className="p-0.5 rounded-full hover:bg-purple-50 text-[#817180] hover:text-[#6D2E5B] transition cursor-pointer disabled:opacity-40"
                >
                  <RefreshCw className={`h-3 w-3 ${weatherLoading ? "animate-spin" : ""}`} />
                </button>
              </div>

              {/* Notifications Alert Bell (Real Unread Count) */}
              <div className="relative">
                <button
                  onClick={() =>
                    toast.info(
                      unreadCount > 0
                        ? `You have ${unreadCount} unread safety alert${unreadCount > 1 ? "s" : ""}.`
                        : "No unread safety alerts.",
                    )
                  }
                  className="relative h-9 w-9 bg-white/80 rounded-full border border-[#F0E4E9] shadow-xs flex items-center justify-center text-[#54204E] hover:bg-[#FDF4F7] transition cursor-pointer"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[9px] font-extrabold h-4.5 w-4.5 rounded-full flex items-center justify-center border-2 border-white">
                      {unreadCount > 9 ? "9+" : unreadCount}
                    </span>
                  )}
                </button>
              </div>

              {/* Profile Dropdown Badge */}
              <div className="relative">
                <button
                  onClick={() => setProfileDropdownOpen(!profileDropdownOpen)}
                  className="flex items-center gap-2 bg-white/80 border border-[#F0E4E9] pl-1.5 pr-3 py-1 rounded-full shadow-xs hover:bg-[#FDF4F7] transition cursor-pointer"
                >
                  {dbUser.profile_image ? (
                    <img
                      src={dbUser.profile_image}
                      alt={dbUser.full_name}
                      className="h-7 w-7 rounded-full object-cover object-center ring-1 ring-[#F0E4E9]"
                    />
                  ) : (
                    <div className="h-7 w-7 rounded-full bg-gradient-to-br from-[#6D2E5B] to-[#C97A72] text-white flex items-center justify-center font-bold text-[10px] uppercase">
                      {dbUser.full_name ? dbUser.full_name.charAt(0) : "S"}
                    </div>
                  )}
                  <div className="hidden md:block text-left">
                    <span className="font-bold text-[#302139] text-[11px] block uppercase tracking-wider">
                      {dbUser.full_name || "SHEield Member"}
                    </span>
                  </div>
                  <ChevronDown className="h-3 w-3 text-[#817180] ml-0.5" />
                </button>

                <AnimatePresence>
                  {profileDropdownOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setProfileDropdownOpen(false)}
                      />
                      <motion.div
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 10 }}
                        className="absolute right-0 mt-2 w-48 rounded-2xl bg-white border border-[#6D2E5B]/10 shadow-lg z-50 overflow-hidden"
                      >
                        <div className="px-4 py-3 border-b border-gray-100 text-xs">
                          <span className="font-bold text-primary-deep block">
                            {dbUser.full_name}
                          </span>
                          <span className="text-muted-foreground mt-0.5 block">{dbUser.email}</span>
                        </div>
                        <Link
                          to="/profile"
                          onClick={() => setProfileDropdownOpen(false)}
                          className="w-full text-left px-4 py-2.5 text-xs text-primary-deep hover:bg-gray-50 flex items-center gap-2 font-medium"
                        >
                          <User className="h-3.5 w-3.5" /> Profile Dashboard
                        </Link>
                        <button
                          onClick={handleLogout}
                          className="w-full text-left px-4 py-2.5 text-xs text-red-600 hover:bg-red-50 flex items-center gap-2 font-semibold border-t border-gray-100 cursor-pointer"
                        >
                          <LogOut className="h-3.5 w-3.5" /> Log Out
                        </button>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </header>
        )}

        {/* Dashboard Panels Grid layout */}
        <div className="p-6 lg:p-8 flex-1">
          {activeTab === "Safety Intelligence" ? (
            <SafetyIntelligenceView dbUser={dbUser} />
          ) : activeTab === "Journey Guardian" ? (
            <JourneyGuardianView dbUser={dbUser} />
          ) : activeTab === "SOS Emergency" ? (
            <EmergencySosView dbUser={dbUser} />
          ) : activeTab === "Safe Zones" ? (
            <SafeZonesView />
          ) : activeTab === "My Reports" ? (
            <MyReportsView dbUser={dbUser} />
          ) : activeTab === "Safe Route" ? (
            <div className="bg-white rounded-3xl p-8 border border-[#6D2E5B]/10 max-w-2xl space-y-4">
              <div className="flex items-center gap-2 text-primary-deep font-bold text-lg">
                <MapPin className="h-5 w-5 text-[#6D2E5B]" /> Safe Corridor Route Telemetry
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                In adherence to system safety policy, interactive mapping canvases and map
                visualizers are deactivated. Corridor deviation detection and high-risk zone
                telemetry are operating autonomously via <strong>Journey Guardian</strong>.
              </p>
              <button
                onClick={() => handleTabChange("Journey Guardian")}
                className="px-4 py-2 bg-[#6D2E5B] text-white text-xs font-bold rounded-xl hover:bg-[#582449] transition cursor-pointer"
              >
                Open Journey Guardian
              </button>
            </div>
          ) : activeTab === "Community" ? (
            <HerCommunityView
              dbUser={dbUser}
              onNavigateSafetyNews={() => handleTabChange("Safety News")}
              onToggleMobileMenu={() => setMobileMenuOpen(true)}
            />
          ) : activeTab === "Safety News" ? (
            <SafetyNewsTabView currentUser={dbUser} />
          ) : activeTab === "Ride Verification" ? (
            <RideVerificationView dbUser={dbUser} />
          ) : activeTab === "Features" ? (
            <div className="flex-1 overflow-y-auto max-h-[calc(100vh-140px)] rounded-[32px] shadow-inner">
              <PremiumFeatures />
            </div>
          ) : (
            <HomeDashboardView
              dbUser={dbUser}
              initialFeed={loaderData.publicFeed}
              initialStats={loaderData.stats}
              onNavigateTab={handleTabChange}
              onOpenMobileMenu={() => setMobileMenuOpen(true)}
              onLogout={handleLogout}
            />
          )}
        </div>
      </div>
    </div>
  );
}
