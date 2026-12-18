import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { getCurrentUser, logoutUser } from "@/lib/auth.server";
import { firebaseSignOutUser } from "@/lib/firebase";
import { getDashboardData } from "@/lib/dashboard.server";
import { triggerSosAlert } from "@/lib/emergency-sos.server";
import {
  updatePersonalDetails,
  updateAddressDetails,
  updateEmergencyContacts,
  updateMedicalInfo,
  changeUserPassword,
  updateNotificationPreferences,
  updatePrivacySettings,
  updateAvatar,
  deleteUserAccount,
} from "@/lib/profile.server";
import { motion, AnimatePresence } from "motion/react";
import { toast } from "sonner";
import {
  Shield,
  House,
  BadgeCheck,
  Map,
  ShieldCheck,
  Siren,
  MapPin,
  Microchip,
  Users,
  FileText,
  Menu,
  X,
  User,
  LogOut,
  Camera,
  Upload,
  Trash2,
  Lock,
  Plus,
  Edit2,
  Eye,
  EyeOff,
  BellRing,
  Heart,
  ChevronDown,
  Activity,
  CheckCircle2,
  Calendar,
  CloudLightning,
  Sparkles,
  AlertTriangle,
} from "lucide-react";
import { useEffect, useState, useRef } from "react";
import logoImg from "@/assets/logo.png";
import sidebarImg from "@/assets/sidebar_image.jpg";
import avatar1 from "@/assets/avatar-1.jpg";

export const Route = createFileRoute("/profile")({
  beforeLoad: async () => {
    const res = await getCurrentUser();
    if (!res.user) {
      throw redirect({ to: "/login" });
    }
    return { authUser: res.user };
  },
  loader: async () => {
    const res = await getDashboardData();
    return { dashboardData: res.user };
  },
  component: ProfilePage,
});

interface SidebarNavItemProps {
  label: string;
  icon: any;
  action?: () => void;
  isDanger?: boolean;
  isActive: boolean;
  isCompact: boolean;
}

function SidebarNavItem({
  label,
  icon: Icon,
  action,
  isDanger,
  isActive,
  isCompact,
}: SidebarNavItemProps) {
  const [isHovered, setIsHovered] = useState(false);

  const buttonClass = `group flex items-center transition-all duration-300 relative cursor-pointer ${
    isCompact
      ? "h-12 w-12 rounded-2xl justify-center mx-auto"
      : "w-full justify-between px-4 py-3 rounded-2xl"
  } ${
    isDanger
      ? "text-red-600 hover:bg-red-50 hover:text-red-700"
      : isActive
        ? "bg-gradient-to-r from-[#6D2E5B]/12 to-[#C97A72]/6 text-[#6D2D75]"
        : "text-[#5A365F] hover:bg-[#6D2E5B]/5 hover:text-[#7B3F8C]"
  }`;

  const iconClass = `h-6 w-6 shrink-0 transition-colors duration-200 ${
    isDanger
      ? "text-red-600 group-hover:text-red-700"
      : isActive
        ? "text-[#6D2D75]"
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
        <span className={`flex items-center ${isCompact ? "justify-center" : "gap-3"} w-full`}>
          <Icon className={iconClass} strokeWidth={2} />
          <AnimatePresence initial={false}>
            {!isCompact && (
              <motion.span
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.3, ease: "easeInOut" }}
                className="whitespace-nowrap font-medium text-sm"
              >
                {label}
              </motion.span>
            )}
          </AnimatePresence>
        </span>
        {!isCompact && label === "SOS Emergency" && (
          <span className="h-2 w-2 rounded-full bg-red-500 animate-ping shrink-0" />
        )}
      </button>
    </div>
  );
}

function ProfilePage() {
  const { dashboardData: dbUser } = Route.useLoaderData() as { dashboardData: any };
  const navigate = useNavigate();

  // Navigation states
  const [isCompact, setIsCompact] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  // Form states and state controllers
  const [personalData, setPersonalData] = useState({
    full_name: dbUser.full_name || "",
    username: dbUser.username || "",
    email: dbUser.email || "",
    phone: dbUser.phone || "",
    dob: dbUser.dob || "",
    gender: dbUser.gender || "Female",
  });
  const [isEditingPersonal, setIsEditingPersonal] = useState(false);

  const [addressData, setAddressData] = useState({
    address_location: dbUser.address_location || "",
    address_city: dbUser.address_city || "",
    address_state: dbUser.address_state || "",
    address_country: dbUser.address_country || "",
    address_pincode: dbUser.address_pincode || "",
  });
  const [isEditingAddress, setIsEditingAddress] = useState(false);

  // Trusted Contacts list (strictly from persisted DB records; never fabricate fake contacts)
  const defaultContacts =
    Array.isArray(dbUser.emergency_contacts) && dbUser.emergency_contacts.length > 0
      ? dbUser.emergency_contacts
      : dbUser.emergency_contact_name && dbUser.emergency_contact_number
        ? [
            {
              id: "c1",
              name: dbUser.emergency_contact_name,
              relationship: "Emergency Contact",
              phone: dbUser.emergency_contact_number,
              avatar: dbUser.emergency_contact_name.charAt(0).toUpperCase(),
            },
          ]
        : [];
  const [contacts, setContacts] = useState<any[]>(defaultContacts);
  const [isAddingContact, setIsAddingContact] = useState(false);
  const [newContact, setNewContact] = useState({
    name: "",
    relationship: "Mother",
    phone: "",
    email: "",
  });
  const [editingContactId, setEditingContactId] = useState<string | null>(null);

  // Medical state
  const [medicalData, setMedicalData] = useState({
    medical_blood_group: dbUser.medical_blood_group || "",
    medical_allergies: dbUser.medical_allergies || "",
    medical_conditions: dbUser.medical_conditions || "",
    medical_notes: dbUser.medical_notes || "",
  });
  const [isEditingMedical, setIsEditingMedical] = useState(false);

  // Security (password change) state
  const [passwordState, setPasswordState] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [showPasswords, setShowPasswords] = useState({
    current: false,
    new: false,
    confirm: false,
  });
  const [passwordUpdating, setPasswordUpdating] = useState(false);

  // Toggle Preferences states
  const [notifications, setNotifications] = useState({
    notif_journey_alerts: dbUser.notif_journey_alerts ?? true,
    notif_emergency_notifs: dbUser.notif_emergency_notifs ?? true,
    notif_community_updates: dbUser.notif_community_updates ?? true,
    notif_email_notifications: dbUser.notif_email_notifications ?? true,
    notif_sms_alerts: dbUser.notif_sms_alerts ?? true,
    notif_push_notifications: dbUser.notif_push_notifications ?? true,
  });

  const [privacy, setPrivacy] = useState({
    priv_location_sharing: dbUser.priv_location_sharing ?? true,
    priv_trusted_contacts: dbUser.priv_trusted_contacts ?? true,
    priv_journey_history: dbUser.priv_journey_history ?? true,
    priv_anonymous_reports: dbUser.priv_anonymous_reports ?? true,
    priv_profile_visibility: dbUser.priv_profile_visibility ?? true,
  });

  // Avatar profile image state
  const [avatarImage, setAvatarImage] = useState<string | null>(dbUser.profile_image);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Account deletion confirmation state
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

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
          // Proceed without coordinates if GPS unavailable
        }
      }
      const idempotencyKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `sos-${Date.now()}`;
      const res = await triggerSosAlert({
        data: { triggerType: "SILENT", latitude, longitude, idempotencyKey },
      });
      if (res?.deliveryStatus === "FCM_ACCEPTED") {
        toast.success("Silent SOS recorded. FCM accepted push alert for registered device(s).");
      } else if (res?.deliveryStatus === "AWAITING_CONFIGURATION") {
        toast.warning(
          "Silent SOS recorded. Contacts or Firebase FCM credentials are not configured.",
        );
      } else {
        toast.info(`Silent SOS recorded (${res?.deliveryStatus || "PENDING"}).`);
      }
    } catch (e: any) {
      console.error("SOS Trigger failed", e);
      toast.error(e?.message || "Failed to trigger Silent SOS.");
    }
  };

  // 1. Save Personal Details
  const handleSavePersonal = async () => {
    if (!personalData.full_name || personalData.full_name.trim().length < 2) {
      toast.error("Full Name must be at least 2 characters.");
      return;
    }
    if (!personalData.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(personalData.email)) {
      toast.error("Please enter a valid email address.");
      return;
    }
    if (!personalData.phone || personalData.phone.trim().length < 10) {
      toast.error("Please enter a valid phone number.");
      return;
    }

    try {
      const res = await updatePersonalDetails({ data: personalData });
      if (res.user) {
        toast.success("Personal details updated successfully.");
        setIsEditingPersonal(false);
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to update personal details.");
    }
  };

  // 2. Save Address Details
  const handleSaveAddress = async () => {
    try {
      const res = await updateAddressDetails({ data: addressData });
      if (res.user) {
        toast.success("Address information saved.");
        setIsEditingAddress(false);
      }
    } catch (err: any) {
      toast.error("Failed to update address.");
    }
  };

  // Geolocation auto-fill API
  const handleAutoFillAddress = () => {
    if (!navigator.geolocation) {
      toast.error("Geolocation is not supported by your browser.");
      return;
    }

    const toastId = toast.loading("Accessing geolocation...");
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const { latitude, longitude } = position.coords;
          const response = await fetch(
            `https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json`,
          );
          if (!response.ok) throw new Error();
          const data = await response.json();

          const address = data.address || {};
          const locationName =
            data.display_name?.split(",").slice(0, 3).join(",") || "Current Location";
          const city =
            address.city || address.town || address.village || address.suburb || "Kolkata";
          const state = address.state || "West Bengal";
          const country = address.country || "India";
          const postcode = address.postcode || "700091";

          setAddressData({
            address_location: locationName,
            address_city: city,
            address_state: state,
            address_country: country,
            address_pincode: postcode,
          });
          setIsEditingAddress(true);
          toast.success("Address auto-filled successfully!", { id: toastId });
        } catch {
          toast.error(
            "Could not reverse-geocode your current location. Please enter address details manually.",
            {
              id: toastId,
            },
          );
        }
      },
      (error) => {
        toast.error("Location permission denied. Please enter details manually.", { id: toastId });
      },
    );
  };

  // 3. Save Emergency Contacts List
  const handleSaveContacts = async (updatedContacts: any[]) => {
    try {
      const res = await updateEmergencyContacts({ data: { emergency_contacts: updatedContacts } });
      if (res.emergency_contacts) {
        setContacts(updatedContacts);
        toast.success("Emergency contacts saved securely.");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to update emergency contacts.");
    }
  };

  const handleAddContact = () => {
    if (!newContact.name || !newContact.phone) {
      toast.error("Please fill in contact name and phone number.");
      return;
    }
    if (newContact.phone.trim().length < 10) {
      toast.error("Please enter a valid phone number.");
      return;
    }
    if (contacts.length >= 5) {
      toast.error("You can add a maximum of 5 emergency contacts.");
      return;
    }

    const updated = [
      ...contacts,
      {
        id: Date.now().toString(),
        name: newContact.name,
        relationship: newContact.relationship,
        phone: newContact.phone,
        ...(newContact.email.trim() ? { email: newContact.email.trim() } : {}),
        avatar: newContact.name.charAt(0).toUpperCase(),
      },
    ];
    handleSaveContacts(updated);
    setNewContact({ name: "", relationship: "Mother", phone: "", email: "" });
    setIsAddingContact(false);
  };

  const handleDeleteContact = (id: string) => {
    if (contacts.length <= 1) {
      toast.error("At least 1 emergency contact is required for your safety monitoring.");
      return;
    }
    const updated = contacts.filter((c) => c.id !== id);
    handleSaveContacts(updated);
  };

  // 4. Save Medical Details
  const handleSaveMedical = async () => {
    try {
      const res = await updateMedicalInfo({ data: medicalData });
      if (res.user) {
        toast.success("Medical details updated.");
        setIsEditingMedical(false);
      }
    } catch (err) {
      toast.error("Failed to update medical details.");
    }
  };

  // 5. Change Password (Security Card)
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordState.currentPassword) {
      toast.error("Current password is required.");
      return;
    }
    if (passwordState.newPassword.length < 8) {
      toast.error("New password must be at least 8 characters.");
      return;
    }
    if (passwordState.newPassword !== passwordState.confirmPassword) {
      toast.error("New passwords do not match.");
      return;
    }

    setPasswordUpdating(true);
    try {
      await changeUserPassword({ data: passwordState });
      toast.success("Password changed successfully!");
      setPasswordState({ currentPassword: "", newPassword: "", confirmPassword: "" });
    } catch (err: any) {
      toast.error(err.message || "Failed to change password.");
    } finally {
      setPasswordUpdating(false);
    }
  };

  // 6. Toggle Preference Toggles
  const handleNotifToggle = async (key: keyof typeof notifications) => {
    const nextVal = !notifications[key];
    const nextPrefs = { ...notifications, [key]: nextVal };
    setNotifications(nextPrefs);
    try {
      await updateNotificationPreferences({ data: nextPrefs });
    } catch (err) {
      toast.error("Failed to save preference.");
      // Rollback
      setNotifications(notifications);
    }
  };

  // 7. Toggle Privacy Toggles
  const handlePrivacyToggle = async (key: keyof typeof privacy) => {
    const nextVal = !privacy[key];
    const nextPrefs = { ...privacy, [key]: nextVal };
    setPrivacy(nextPrefs);
    try {
      await updatePrivacySettings({ data: nextPrefs });
    } catch (err) {
      toast.error("Failed to save privacy settings.");
      // Rollback
      setPrivacy(privacy);
    }
  };

  // 8. Upload / Change Avatar Profile Picture
  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast.error("Unsupported file type. Please upload JPG, PNG or WEBP.");
      return;
    }

    const reader = new FileReader();
    reader.onloadend = async () => {
      const base64String = reader.result as string;
      try {
        await updateAvatar({ data: { profile_image: base64String } });
        setAvatarImage(base64String);
        toast.success("Profile picture updated!");
      } catch (err: any) {
        toast.error(err.message || "Failed to update profile picture.");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveAvatar = async () => {
    try {
      await updateAvatar({ data: { profile_image: null } });
      setAvatarImage(null);
      toast.success("Profile picture removed.");
    } catch (err) {
      toast.error("Failed to remove profile picture.");
    }
  };

  // 9. Delete User Account
  const handleDeleteAccount = async () => {
    try {
      await deleteUserAccount();
      toast.success("Your account has been deleted permanently.");
      navigate({ to: "/" });
    } catch (err) {
      toast.error("Failed to delete account.");
    }
  };

  // Calculate dynamic membership text & Member Since July 2026
  const getMemberSince = () => {
    const date = new Date(dbUser.created_at || Date.now());
    const options: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" };
    return date.toLocaleDateString("en-US", options);
  };

  return (
    <div className="min-h-screen bg-[#FFF9F6] text-[#6D2E5B] flex font-sans antialiased overflow-x-hidden">
      {/* 1. Left Sidebar - Desktop View (Hidden on mobile) */}
      <motion.aside
        animate={{
          width: isCompact ? 80 : 320,
          paddingLeft: isCompact ? 14 : 24,
          paddingRight: isCompact ? 14 : 24,
        }}
        transition={{ duration: 0.3, ease: "easeInOut" }}
        className="relative bg-white border-r border-[#6D2E5B]/10 py-6 flex flex-col justify-between hidden md:flex shrink-0 overflow-visible z-30"
      >
        <motion.div
          animate={{ opacity: isCompact ? 0 : 1, x: isCompact ? -50 : 0 }}
          transition={{ duration: 0.3, ease: "easeInOut" }}
          className="absolute inset-0 z-0 pointer-events-none select-none overflow-hidden"
        >
          <img
            src={sidebarImg}
            alt="Sidebar background"
            className="w-full h-full object-cover object-bottom"
          />
        </motion.div>

        <div className="relative z-10 space-y-8">
          {/* Logo Title */}
          <div
            className={`flex ${isCompact ? "flex-col items-center gap-4" : "flex-row items-center gap-3"}`}
          >
            <motion.button
              onClick={() => setIsCompact(!isCompact)}
              whileHover={{
                scale: 1.05,
                rotate: 5,
                boxShadow: "0 0 15px rgba(123, 63, 140, 0.4)",
                borderColor: "rgba(123, 63, 140, 0.3)",
              }}
              whileTap={{ scale: 0.95 }}
              className="h-12 w-12 rounded-full flex items-center justify-center cursor-pointer bg-white/40 backdrop-blur-md border border-[#6D2E5B]/15 shadow-sm focus:outline-none shrink-0 animate-glow"
            >
              <motion.div
                animate={{ rotate: isCompact ? 180 : 0 }}
                transition={{ duration: 0.3, ease: "easeInOut" }}
                className="flex items-center justify-center"
              >
                <Menu className="h-6 w-6 text-[#5A365F]" strokeWidth={2} />
              </motion.div>
            </motion.button>

            <Link to="/" className="flex items-center gap-3 justify-center shrink-0">
              <img
                src={logoImg}
                alt="SHEield AI Logo"
                className="h-10 w-10 object-contain shrink-0"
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
                    <div className="font-display text-xl font-bold text-primary-deep tracking-tight whitespace-nowrap">
                      SHEield <span className="text-secondary font-bold">AI</span>
                    </div>
                    <div className="text-[10px] tracking-wide text-muted-foreground uppercase font-semibold whitespace-nowrap">
                      Your Safety, Our Priority
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </Link>
          </div>

          {/* Navigation Links */}
          <nav className="space-y-1.5">
            {[
              { label: "Home", icon: House, action: () => navigate({ to: "/dashboard" }) },
              {
                label: "Ride Verification",
                icon: BadgeCheck,
                action: () => navigate({ to: "/dashboard" }),
              },
              { label: "Safe Route", icon: Map, action: () => navigate({ to: "/dashboard" }) },
              {
                label: "Journey Guardian",
                icon: ShieldCheck,
                action: () => navigate({ to: "/dashboard" }),
              },
              { label: "SOS Emergency", icon: Siren, action: handleSosTrigger },
              { label: "Safe Zones", icon: MapPin, action: () => navigate({ to: "/dashboard" }) },
              {
                label: "Safety Intelligence",
                icon: Microchip,
                action: () => navigate({ to: "/dashboard" }),
              },
              { label: "Community", icon: Users, action: () => navigate({ to: "/dashboard" }) },
              { label: "My Reports", icon: FileText, action: () => navigate({ to: "/dashboard" }) },
              { label: "Log Out", icon: LogOut, action: handleLogout, isDanger: true },
            ].map((item) => (
              <SidebarNavItem
                key={item.label}
                label={item.label}
                icon={item.icon}
                action={item.action}
                isDanger={item.isDanger}
                isActive={item.label === "Profile Dashboard"}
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

      {/* Mobile Drawer Menu */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex md:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.4 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-black"
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", bounce: 0.15, duration: 0.4 }}
              className="relative w-[320px] bg-white p-6 flex flex-col justify-between shadow-2xl z-10 overflow-hidden"
            >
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
                    className="p-1.5 rounded-full bg-gray-100/80 hover:bg-gray-200 cursor-pointer transition"
                  >
                    <X className="h-5 w-5 text-primary-deep" />
                  </button>
                </div>

                <nav className="space-y-1.5">
                  {[
                    {
                      label: "Home",
                      icon: House,
                      action: () => {
                        navigate({ to: "/dashboard" });
                        setMobileMenuOpen(false);
                      },
                    },
                    {
                      label: "Ride Verification",
                      icon: BadgeCheck,
                      action: () => {
                        navigate({ to: "/dashboard" });
                        setMobileMenuOpen(false);
                      },
                    },
                    {
                      label: "Safe Route",
                      icon: Map,
                      action: () => {
                        navigate({ to: "/dashboard" });
                        setMobileMenuOpen(false);
                      },
                    },
                    {
                      label: "Journey Guardian",
                      icon: ShieldCheck,
                      action: () => {
                        navigate({ to: "/dashboard" });
                        setMobileMenuOpen(false);
                      },
                    },
                    {
                      label: "SOS Emergency",
                      icon: Siren,
                      action: () => {
                        handleSosTrigger();
                        setMobileMenuOpen(false);
                      },
                    },
                    {
                      label: "Safe Zones",
                      icon: MapPin,
                      action: () => {
                        navigate({ to: "/dashboard" });
                        setMobileMenuOpen(false);
                      },
                    },
                    {
                      label: "Safety Intelligence",
                      icon: Microchip,
                      action: () => {
                        navigate({ to: "/dashboard" });
                        setMobileMenuOpen(false);
                      },
                    },
                    {
                      label: "Community",
                      icon: Users,
                      action: () => {
                        navigate({ to: "/dashboard" });
                        setMobileMenuOpen(false);
                      },
                    },
                    {
                      label: "My Reports",
                      icon: FileText,
                      action: () => {
                        navigate({ to: "/dashboard" });
                        setMobileMenuOpen(false);
                      },
                    },
                    {
                      label: "Log Out",
                      icon: LogOut,
                      action: () => {
                        handleLogout();
                        setMobileMenuOpen(false);
                      },
                      isDanger: true,
                    },
                  ].map((item) => (
                    <SidebarNavItem
                      key={item.label}
                      label={item.label}
                      icon={item.icon}
                      action={item.action}
                      isDanger={item.isDanger}
                      isActive={item.label === "Profile Dashboard"}
                      isCompact={false}
                    />
                  ))}
                </nav>
              </div>

              <div className="relative overflow-hidden rounded-[26px] bg-primary-deep/90 backdrop-blur-md text-white p-5 border border-white/10 shadow-lg z-10">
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
                    className="w-full bg-[#C97A72] hover:bg-[#B36860] text-white font-semibold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 hover:scale-[1.02] transition shadow-md cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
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
        {/* Top Header Row */}
        <header className="px-6 py-6 md:px-10 flex items-center justify-between border-b border-[#6D2E5B]/5 bg-white/40 z-20">
          <div className="flex items-center gap-3 md:gap-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="p-2 -ml-2 rounded-lg hover:bg-gray-100 md:hidden cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <h1 className="font-serif text-2xl md:text-3xl font-bold text-[#6D2E5B]">
                Profile Dashboard
              </h1>
              <p className="text-xs md:text-sm text-slate-500 mt-1">
                Manage your personal information, security settings and emergency preferences.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            {/* User Dropdown */}
            <div className="relative">
              <button
                onClick={() => setProfileDropdownOpen(!profileDropdownOpen)}
                className="flex items-center gap-2 bg-white/70 border border-white/60 pl-2 pr-3 py-1.5 rounded-full shadow-sm hover:scale-[1.01] transition cursor-pointer"
              >
                {avatarImage ? (
                  <img
                    src={avatarImage}
                    alt={personalData.full_name}
                    className="h-8 w-8 rounded-full object-cover object-center"
                  />
                ) : (
                  <div className="h-8 w-8 rounded-full bg-gradient-to-br from-[#6D2E5B] to-[#C97A72] text-white flex items-center justify-center font-bold text-xs uppercase">
                    {personalData.full_name.charAt(0)}
                  </div>
                )}
                <div className="hidden md:block text-left text-xs leading-none">
                  <span className="font-bold text-primary-deep block">
                    {personalData.full_name}
                  </span>
                  <span className="text-[9px] text-muted-foreground block mt-0.5">
                    Premium User
                  </span>
                </div>
                <ChevronDown className="h-3 w-3 text-muted-foreground" />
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
                          {personalData.full_name}
                        </span>
                        <span className="text-muted-foreground mt-0.5 block">
                          {personalData.email}
                        </span>
                      </div>
                      <Link
                        to="/dashboard"
                        onClick={() => setProfileDropdownOpen(false)}
                        className="w-full text-left px-4 py-2.5 text-xs text-primary-deep hover:bg-gray-50 flex items-center gap-2 font-medium"
                      >
                        <User className="h-3.5 w-3.5" /> Dashboard Home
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

        {/* Profile Content Grid */}
        <div className="p-6 lg:p-10 space-y-8 flex-1 overflow-y-auto max-h-[calc(100vh-90px)]">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left Profile Summary Card (30% equivalent / 4 columns) */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: 0.05 }}
              className="lg:col-span-4 rounded-[32px] glass p-6 md:p-8 flex flex-col items-center text-center space-y-6 relative overflow-hidden"
            >
              {/* Decorative Accent Glow */}
              <div className="absolute top-0 right-0 w-24 h-24 bg-gradient-to-br from-[#D9A4C8]/30 to-[#C97A72]/20 rounded-full blur-2xl pointer-events-none" />

              {/* Profile Avatar with Zoom & Interaction */}
              <div className="relative group cursor-pointer">
                <div className="h-28 w-28 md:h-32 md:w-32 rounded-full overflow-hidden border-4 border-white shadow-md transition-all duration-300 group-hover:scale-105 group-hover:shadow-glow flex items-center justify-center bg-gradient-to-br from-[#6D2E5B]/10 to-[#C97A72]/10">
                  {avatarImage ? (
                    <img
                      src={avatarImage}
                      alt={personalData.full_name}
                      className="h-full w-full object-cover object-center transition duration-500 group-hover:scale-110"
                    />
                  ) : (
                    <span className="text-4xl font-serif font-bold text-[#6D2E5B]">
                      {personalData.full_name.charAt(0)}
                    </span>
                  )}
                </div>

                {/* Upload Hover Overlay */}
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="absolute bottom-1 right-1 h-9 w-9 rounded-full bg-[#6D2E5B] hover:bg-[#5A254B] text-white flex items-center justify-center shadow-lg transition-transform duration-200 active:scale-95 cursor-pointer"
                  title="Upload New Avatar"
                >
                  <Camera className="h-4.5 w-4.5" />
                </button>
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleAvatarChange}
                  accept="image/png, image/jpeg, image/webp"
                  className="hidden"
                />
              </div>

              {/* Avatar Action Buttons */}
              <div className="flex gap-2 text-xs">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-full border border-gray-200 text-slate-600 font-semibold bg-white/70 hover:bg-gray-50 flex items-center gap-1 cursor-pointer transition"
                >
                  <Upload className="h-3 w-3" /> Change
                </button>
                {avatarImage && (
                  <button
                    onClick={handleRemoveAvatar}
                    className="px-3 py-1.5 rounded-full border border-red-200 text-red-600 font-semibold bg-white/70 hover:bg-red-50 flex items-center gap-1 cursor-pointer transition"
                  >
                    <Trash2 className="h-3 w-3" /> Remove
                  </button>
                )}
              </div>

              {/* Basic Info */}
              <div className="space-y-1">
                <h2 className="text-xl md:text-2xl font-serif font-bold text-[#6D2E5B] flex items-center justify-center gap-1.5">
                  {personalData.full_name}
                </h2>
                <div className="flex items-center justify-center gap-2">
                  <span className="text-xs font-semibold px-3 py-0.5 bg-gradient-to-r from-[#6D2E5B] to-[#C97A72] text-white rounded-full">
                    {dbUser.membership || "Premium User"}
                  </span>
                  <span className="flex items-center gap-0.5 text-xs text-emerald-600 font-bold bg-emerald-50 px-2.5 py-0.5 rounded-full">
                    <BadgeCheck className="h-3.5 w-3.5 fill-emerald-600 text-white" /> Verified
                  </span>
                </div>
              </div>

              {/* Metadata Details */}
              <div className="w-full border-t border-gray-100 pt-5 space-y-3.5 text-xs text-left">
                <div className="flex justify-between items-center text-slate-500">
                  <span>Username</span>
                  <span className="font-semibold text-slate-800">
                    @{personalData.username || "sohamghosh"}
                  </span>
                </div>
                <div className="flex justify-between items-center text-slate-500">
                  <span>Member Since</span>
                  <span className="font-semibold text-slate-800">{getMemberSince()}</span>
                </div>
                <div className="flex justify-between items-center text-slate-500">
                  <span>Account Status</span>
                  <span className="font-bold text-emerald-600">Active</span>
                </div>
              </div>

              {/* Quick Jump Buttons */}
              <div className="w-full pt-2 flex flex-col gap-2">
                <button
                  onClick={() => {
                    setIsEditingPersonal(true);
                    document
                      .getElementById("personal-card")
                      ?.scrollIntoView({ behavior: "smooth" });
                  }}
                  className="w-full bg-[#6D2E5B]/5 hover:bg-[#6D2E5B]/10 text-[#6D2E5B] font-semibold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer transition"
                >
                  <Edit2 className="h-3.5 w-3.5" /> Edit Profile Details
                </button>
                <button
                  onClick={() => {
                    document
                      .getElementById("security-card")
                      ?.scrollIntoView({ behavior: "smooth" });
                  }}
                  className="w-full border border-gray-200 hover:border-[#6D2E5B]/30 hover:bg-[#6D2E5B]/2 text-[#6D2E5B] font-semibold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer transition"
                >
                  <Lock className="h-3.5 w-3.5" /> Change Security Password
                </button>
              </div>
            </motion.div>

            {/* Right Cards Column (70% equivalent / 8 columns) */}
            <div className="lg:col-span-8 space-y-8">
              {/* Card 1: Personal Information */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.1 }}
                id="personal-card"
                className="rounded-[32px] glass p-6 md:p-8 space-y-6 relative overflow-hidden"
              >
                <div className="flex items-center justify-between border-b border-gray-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-xl bg-[#6D2E5B]/10 text-[#6D2E5B] flex items-center justify-center">
                      <User className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-lg font-serif font-bold text-primary-deep">
                        Personal Information
                      </h3>
                      <p className="text-xs text-slate-500">
                        Your profile specifics & contact keys
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      if (isEditingPersonal) handleSavePersonal();
                      else setIsEditingPersonal(true);
                    }}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-[#6D2E5B] to-[#C97A72] hover:opacity-95 text-white flex items-center gap-1.5 transition cursor-pointer"
                  >
                    {isEditingPersonal ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Save Changes
                      </>
                    ) : (
                      <>
                        <Edit2 className="h-3.5 w-3.5" /> Edit details
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">Full Name</label>
                    <input
                      type="text"
                      disabled={!isEditingPersonal}
                      value={personalData.full_name}
                      onChange={(e) =>
                        setPersonalData({ ...personalData, full_name: e.target.value })
                      }
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">Username</label>
                    <input
                      type="text"
                      disabled={!isEditingPersonal}
                      value={personalData.username}
                      onChange={(e) =>
                        setPersonalData({ ...personalData, username: e.target.value })
                      }
                      placeholder="e.g. sohamghosh"
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">Email Address</label>
                    <input
                      type="email"
                      disabled={!isEditingPersonal}
                      value={personalData.email}
                      onChange={(e) => setPersonalData({ ...personalData, email: e.target.value })}
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">Mobile Number</label>
                    <input
                      type="tel"
                      disabled={!isEditingPersonal}
                      value={personalData.phone}
                      onChange={(e) => setPersonalData({ ...personalData, phone: e.target.value })}
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">Date of Birth</label>
                    <input
                      type="date"
                      disabled={!isEditingPersonal}
                      value={personalData.dob}
                      onChange={(e) => setPersonalData({ ...personalData, dob: e.target.value })}
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">Gender</label>
                    <select
                      disabled={!isEditingPersonal}
                      value={personalData.gender}
                      onChange={(e) => setPersonalData({ ...personalData, gender: e.target.value })}
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    >
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="Non-binary">Non-binary</option>
                      <option value="Prefer not to say">Prefer not to say</option>
                    </select>
                  </div>
                </div>
              </motion.div>

              {/* Card 2: Address Information */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.15 }}
                className="rounded-[32px] glass p-6 md:p-8 space-y-6"
              >
                <div className="flex items-center justify-between border-b border-gray-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-xl bg-[#6D2E5B]/10 text-[#6D2E5B] flex items-center justify-center">
                      <MapPin className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-lg font-serif font-bold text-primary-deep">
                        Address Information
                      </h3>
                      <p className="text-xs text-slate-500">
                        Auto-filled location or manual settings
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={handleAutoFillAddress}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-[#D9A4C8] hover:bg-[#D9A4C8]/5 text-[#6D2E5B] flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" /> Auto-fill Location
                    </button>
                    <button
                      onClick={() => {
                        if (isEditingAddress) handleSaveAddress();
                        else setIsEditingAddress(true);
                      }}
                      className="px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-[#6D2E5B] to-[#C97A72] hover:opacity-95 text-white flex items-center gap-1.5 transition cursor-pointer"
                    >
                      {isEditingAddress ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5" /> Save Changes
                        </>
                      ) : (
                        <>
                          <Edit2 className="h-3.5 w-3.5" /> Edit Address
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-1 gap-5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">
                      Current Location / Street Address
                    </label>
                    <input
                      type="text"
                      disabled={!isEditingAddress}
                      value={addressData.address_location}
                      onChange={(e) =>
                        setAddressData({ ...addressData, address_location: e.target.value })
                      }
                      placeholder="Flat, Road, Block details"
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
                  <div className="space-y-1.5 md:col-span-2">
                    <label className="text-xs font-bold text-slate-500">City</label>
                    <input
                      type="text"
                      disabled={!isEditingAddress}
                      value={addressData.address_city}
                      onChange={(e) =>
                        setAddressData({ ...addressData, address_city: e.target.value })
                      }
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">State</label>
                    <input
                      type="text"
                      disabled={!isEditingAddress}
                      value={addressData.address_state}
                      onChange={(e) =>
                        setAddressData({ ...addressData, address_state: e.target.value })
                      }
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">PIN Code</label>
                    <input
                      type="text"
                      disabled={!isEditingAddress}
                      value={addressData.address_pincode}
                      onChange={(e) =>
                        setAddressData({ ...addressData, address_pincode: e.target.value })
                      }
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    />
                  </div>
                </div>
              </motion.div>

              {/* Card 3: Emergency Contacts */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.2 }}
                className="rounded-[32px] glass p-6 md:p-8 space-y-6"
              >
                <div className="flex items-center justify-between border-b border-gray-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-xl bg-[#6D2E5B]/10 text-[#6D2E5B] flex items-center justify-center">
                      <Users className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-lg font-serif font-bold text-primary-deep">
                        Emergency Contacts
                      </h3>
                      <p className="text-xs text-slate-500">
                        Trusted guardians notified during SOS (1-5 contacts)
                      </p>
                    </div>
                  </div>
                  {!isAddingContact && contacts.length < 5 && (
                    <button
                      onClick={() => setIsAddingContact(true)}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-[#6D2E5B] to-[#C97A72] text-white flex items-center gap-1 cursor-pointer transition hover:opacity-95"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Contact
                    </button>
                  )}
                </div>

                {/* Add Contact Inline Card */}
                <AnimatePresence>
                  {isAddingContact && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="bg-[#FFF9F6]/60 border border-[#D9A4C8]/30 rounded-2xl p-4.5 space-y-4"
                    >
                      <h4 className="text-xs font-bold text-primary-deep uppercase">
                        New Guardian Contact
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="space-y-1">
                          <label className="text-[10px] font-bold text-slate-500">
                            Contact Name
                          </label>
                          <input
                            type="text"
                            value={newContact.name}
                            onChange={(e) => setNewContact({ ...newContact, name: e.target.value })}
                            placeholder="e.g. Riya Sen"
                            className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-[#6D2E5B]/40"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-bold text-slate-500">
                            Relationship
                          </label>
                          <select
                            value={newContact.relationship}
                            onChange={(e) =>
                              setNewContact({ ...newContact, relationship: e.target.value })
                            }
                            className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-[#6D2E5B]/40"
                          >
                            <option value="Mother">Mother</option>
                            <option value="Sister">Sister</option>
                            <option value="Friend">Friend</option>
                            <option value="Partner">Partner</option>
                            <option value="Father">Father</option>
                            <option value="Husband">Husband</option>
                            <option value="Brother">Brother</option>
                            <option value="Other">Other</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-bold text-slate-500">
                            Mobile Number
                          </label>
                          <input
                            type="tel"
                            value={newContact.phone}
                            onChange={(e) =>
                              setNewContact({ ...newContact, phone: e.target.value })
                            }
                            placeholder="e.g. +91 98300 12345"
                            className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-[#6D2E5B]/40"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-bold text-slate-500">
                            Email Address (Optional, for account matching)
                          </label>
                          <input
                            type="email"
                            value={newContact.email}
                            onChange={(e) =>
                              setNewContact({ ...newContact, email: e.target.value })
                            }
                            placeholder="e.g. guardian@example.com"
                            className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-[#6D2E5B]/40"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2 text-xs">
                        <button
                          onClick={() => setIsAddingContact(false)}
                          className="px-3 py-1.5 rounded-lg border border-gray-200 text-slate-600 hover:bg-gray-50 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={handleAddContact}
                          className="px-3.5 py-1.5 rounded-lg bg-[#6D2E5B] text-white font-semibold cursor-pointer hover:bg-[#5A254B]"
                        >
                          Add Guardian
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Contacts List */}
                <div className="space-y-3">
                  {contacts.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between p-4 rounded-2xl bg-white/40 border border-gray-100 hover:border-[#6D2E5B]/10 hover:shadow-sm transition"
                    >
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-full bg-gradient-to-tr from-[#6D2E5B]/15 to-[#C97A72]/15 text-[#6D2E5B] flex items-center justify-center font-bold font-serif text-sm">
                          {c.avatar || c.name.charAt(0).toUpperCase()}
                        </div>
                        <div className="text-left">
                          <span className="font-bold text-primary-deep text-sm block">
                            {c.name}
                          </span>
                          <span className="text-[10px] text-slate-500 font-semibold px-2 py-0.5 bg-gray-100/70 rounded-full inline-block mt-0.5">
                            {c.relationship}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="text-xs text-slate-700 font-medium hidden sm:inline">
                          {c.phone}
                        </span>
                        <button
                          onClick={() => handleDeleteContact(c.id)}
                          className="p-2 rounded-full hover:bg-red-50 text-red-500 transition cursor-pointer"
                          title="Delete Contact"
                        >
                          <Trash2 className="h-4.5 w-4.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </motion.div>

              {/* Card 4: Medical Information */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.25 }}
                className="rounded-[32px] glass p-6 md:p-8 space-y-6"
              >
                <div className="flex items-center justify-between border-b border-gray-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-xl bg-[#6D2E5B]/10 text-[#6D2E5B] flex items-center justify-center">
                      <Heart className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-lg font-serif font-bold text-primary-deep">
                        Medical Information
                      </h3>
                      <p className="text-xs text-slate-500">
                        Shared with first responders in extreme emergencies
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      if (isEditingMedical) handleSaveMedical();
                      else setIsEditingMedical(true);
                    }}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-[#6D2E5B] to-[#C97A72] hover:opacity-95 text-white flex items-center gap-1.5 transition cursor-pointer"
                  >
                    {isEditingMedical ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Save Changes
                      </>
                    ) : (
                      <>
                        <Edit2 className="h-3.5 w-3.5" /> Edit Medical
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">Blood Group</label>
                    <select
                      disabled={!isEditingMedical}
                      value={medicalData.medical_blood_group}
                      onChange={(e) =>
                        setMedicalData({ ...medicalData, medical_blood_group: e.target.value })
                      }
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    >
                      <option value="">Unknown</option>
                      <option value="A+">A+</option>
                      <option value="A-">A-</option>
                      <option value="B+">B+</option>
                      <option value="B-">B-</option>
                      <option value="AB+">AB+</option>
                      <option value="AB-">AB-</option>
                      <option value="O+">O+</option>
                      <option value="O-">O-</option>
                    </select>
                  </div>
                  <div className="space-y-1.5 md:col-span-2">
                    <label className="text-xs font-bold text-slate-500">Allergies</label>
                    <input
                      type="text"
                      disabled={!isEditingMedical}
                      value={medicalData.medical_allergies}
                      onChange={(e) =>
                        setMedicalData({ ...medicalData, medical_allergies: e.target.value })
                      }
                      placeholder="e.g. Penicillin, Peanuts (or None)"
                      className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-500">Medical Conditions</label>
                  <input
                    type="text"
                    disabled={!isEditingMedical}
                    value={medicalData.medical_conditions}
                    onChange={(e) =>
                      setMedicalData({ ...medicalData, medical_conditions: e.target.value })
                    }
                    placeholder="e.g. Asthma, Diabetes"
                    className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-500">Emergency Notes</label>
                  <textarea
                    disabled={!isEditingMedical}
                    value={medicalData.medical_notes}
                    onChange={(e) =>
                      setMedicalData({ ...medicalData, medical_notes: e.target.value })
                    }
                    placeholder="Provide any additional emergency contacts or instruction guidelines..."
                    rows={3}
                    className="w-full bg-white/50 border border-gray-200 disabled:opacity-75 disabled:bg-gray-50/50 rounded-xl px-4 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition resize-none"
                  />
                </div>
              </motion.div>

              {/* Card 5: Account Security */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.3 }}
                id="security-card"
                className="rounded-[32px] glass p-6 md:p-8 space-y-6"
              >
                <div className="flex items-center gap-3 border-b border-gray-100 pb-4">
                  <div className="h-10 w-10 rounded-xl bg-[#6D2E5B]/10 text-[#6D2E5B] flex items-center justify-center">
                    <Lock className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-serif font-bold text-primary-deep">
                      Account Security
                    </h3>
                    <p className="text-xs text-slate-500">
                      Manage credentials & password strength rules
                    </p>
                  </div>
                </div>

                {/* Subtitle displays */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-[#FFF9F6]/70 p-4 rounded-2xl border border-gray-100">
                  <div>
                    <span className="text-slate-500 block">Last Login</span>
                    <span className="font-bold text-slate-800">Today, 10:24 AM</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Last Password Change</span>
                    <span className="font-bold text-slate-800">
                      {dbUser.last_password_change
                        ? `${Math.max(0, Math.floor((Date.now() - new Date(dbUser.last_password_change).getTime()) / (1000 * 60 * 60 * 24)))} days ago`
                        : "15 Days Ago"}
                    </span>
                  </div>
                </div>

                <form onSubmit={handleChangePassword} className="space-y-4 pt-2">
                  <div className="space-y-1.5 relative">
                    <label className="text-xs font-bold text-slate-500">Current Password</label>
                    <div className="relative">
                      <input
                        type={showPasswords.current ? "text" : "password"}
                        value={passwordState.currentPassword}
                        onChange={(e) =>
                          setPasswordState({ ...passwordState, currentPassword: e.target.value })
                        }
                        className="w-full bg-white/50 border border-gray-200 rounded-xl pl-4 pr-10 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition font-mono"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setShowPasswords({ ...showPasswords, current: !showPasswords.current })
                        }
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition"
                      >
                        {showPasswords.current ? (
                          <EyeOff className="h-4.5 w-4.5" />
                        ) : (
                          <Eye className="h-4.5 w-4.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5 relative">
                      <label className="text-xs font-bold text-slate-500">New Password</label>
                      <div className="relative">
                        <input
                          type={showPasswords.new ? "text" : "password"}
                          value={passwordState.newPassword}
                          onChange={(e) =>
                            setPasswordState({ ...passwordState, newPassword: e.target.value })
                          }
                          className="w-full bg-white/50 border border-gray-200 rounded-xl pl-4 pr-10 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition font-mono"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setShowPasswords({ ...showPasswords, new: !showPasswords.new })
                          }
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition"
                        >
                          {showPasswords.new ? (
                            <EyeOff className="h-4.5 w-4.5" />
                          ) : (
                            <Eye className="h-4.5 w-4.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5 relative">
                      <label className="text-xs font-bold text-slate-500">
                        Confirm New Password
                      </label>
                      <div className="relative">
                        <input
                          type={showPasswords.confirm ? "text" : "password"}
                          value={passwordState.confirmPassword}
                          onChange={(e) =>
                            setPasswordState({ ...passwordState, confirmPassword: e.target.value })
                          }
                          className="w-full bg-white/50 border border-gray-200 rounded-xl pl-4 pr-10 py-3 text-xs outline-none focus:border-[#6D2E5B]/50 transition font-mono"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setShowPasswords({ ...showPasswords, confirm: !showPasswords.confirm })
                          }
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition"
                        >
                          {showPasswords.confirm ? (
                            <EyeOff className="h-4.5 w-4.5" />
                          ) : (
                            <Eye className="h-4.5 w-4.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Password Rules checklist */}
                  <div className="text-[10px] space-y-1 text-slate-400 font-semibold bg-gray-50/50 p-3.5 rounded-xl border border-gray-100">
                    <span className="block text-slate-500 mb-1">PASSWORD STRENGTH RULES:</span>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                      <span
                        className={
                          passwordState.newPassword.length >= 8
                            ? "text-emerald-600"
                            : "text-slate-400"
                        }
                      >
                        ✓ Min 8 Characters
                      </span>
                      <span
                        className={
                          /[A-Z]/.test(passwordState.newPassword)
                            ? "text-emerald-600"
                            : "text-slate-400"
                        }
                      >
                        ✓ 1 Uppercase Letter
                      </span>
                      <span
                        className={
                          /[a-z]/.test(passwordState.newPassword)
                            ? "text-emerald-600"
                            : "text-slate-400"
                        }
                      >
                        ✓ 1 Lowercase Letter
                      </span>
                      <span
                        className={
                          /[0-9]/.test(passwordState.newPassword)
                            ? "text-emerald-600"
                            : "text-slate-400"
                        }
                      >
                        ✓ 1 Numeric Number
                      </span>
                      <span
                        className={
                          /[^A-Za-z0-9]/.test(passwordState.newPassword)
                            ? "text-emerald-600"
                            : "text-slate-400"
                        }
                      >
                        ✓ 1 Special Character
                      </span>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={passwordUpdating}
                    className="bg-[#6D2E5B] hover:bg-[#5A254B] text-white text-xs font-semibold py-3 px-6 rounded-xl w-full transition active:scale-99 cursor-pointer disabled:opacity-70"
                  >
                    {passwordUpdating ? "Updating password..." : "Confirm Password Update"}
                  </button>
                </form>
              </motion.div>

              {/* Card 6: Notification Preferences */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.35 }}
                className="rounded-[32px] glass p-6 md:p-8 space-y-6"
              >
                <div className="flex items-center gap-3 border-b border-gray-100 pb-4">
                  <div className="h-10 w-10 rounded-xl bg-[#6D2E5B]/10 text-[#6D2E5B] flex items-center justify-center">
                    <BellRing className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-serif font-bold text-primary-deep">
                      Notification Preferences
                    </h3>
                    <p className="text-xs text-slate-500">
                      Configure real-time safety alerts and update channels
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[
                    {
                      key: "notif_journey_alerts",
                      label: "Journey Alerts",
                      desc: "SOS warnings during navigation",
                    },
                    {
                      key: "notif_emergency_notifs",
                      label: "Emergency Notifications",
                      desc: "Broadcast triggers from contacts",
                    },
                    {
                      key: "notif_community_updates",
                      label: "Community Updates",
                      desc: "Local risk alert notifications",
                    },
                    {
                      key: "notif_email_notifications",
                      label: "Email Notifications",
                      desc: "Weekly summaries & safety reports",
                    },
                    {
                      key: "notif_sms_alerts",
                      label: "SMS Alerts",
                      desc: "Direct text messages during SOS",
                    },
                    {
                      key: "notif_push_notifications",
                      label: "Push Notifications",
                      desc: "Immediate app banners & sounds",
                    },
                  ].map((pref) => {
                    const isChecked = notifications[pref.key as keyof typeof notifications];
                    return (
                      <div
                        key={pref.key}
                        className="flex items-center justify-between p-4 bg-white/40 border border-gray-100/50 rounded-2xl"
                      >
                        <div className="text-left space-y-0.5">
                          <span className="font-bold text-primary-deep text-xs block">
                            {pref.label}
                          </span>
                          <span className="text-[10px] text-slate-500">{pref.desc}</span>
                        </div>
                        <button
                          onClick={() => handleNotifToggle(pref.key as keyof typeof notifications)}
                          className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none"
                          style={{ backgroundColor: isChecked ? "#6D2E5B" : "#E2E8F0" }}
                        >
                          <span
                            className="pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out"
                            style={{
                              transform: isChecked ? "translateX(20px)" : "translateX(0px)",
                            }}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </motion.div>

              {/* Card 7: Privacy Settings */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.4 }}
                className="rounded-[32px] glass p-6 md:p-8 space-y-6"
              >
                <div className="flex items-center gap-3 border-b border-gray-100 pb-4">
                  <div className="h-10 w-10 rounded-xl bg-[#6D2E5B]/10 text-[#6D2E5B] flex items-center justify-center">
                    <Shield className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-serif font-bold text-primary-deep">
                      Privacy Settings
                    </h3>
                    <p className="text-xs text-slate-500">
                      Configure map privacy & anonymous telemetry parameters
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[
                    {
                      key: "priv_location_sharing",
                      label: "Location Sharing",
                      desc: "Allow system to query coordinates",
                    },
                    {
                      key: "priv_trusted_contacts",
                      label: "Trusted Contacts sharing",
                      desc: "Allow contacts to query active routes",
                    },
                    {
                      key: "priv_journey_history",
                      label: "Journey History",
                      desc: "Save route records for route analysis",
                    },
                    {
                      key: "priv_anonymous_reports",
                      label: "Anonymous Incident Reports",
                      desc: "Mask identity on map logs",
                    },
                    {
                      key: "priv_profile_visibility",
                      label: "Profile Visibility",
                      desc: "Enable profile visibility for safe checks",
                    },
                  ].map((pref) => {
                    const isChecked = privacy[pref.key as keyof typeof privacy];
                    return (
                      <div
                        key={pref.key}
                        className="flex items-center justify-between p-4 bg-white/40 border border-gray-100/50 rounded-2xl"
                      >
                        <div className="text-left space-y-0.5">
                          <span className="font-bold text-primary-deep text-xs block">
                            {pref.label}
                          </span>
                          <span className="text-[10px] text-slate-500">{pref.desc}</span>
                        </div>
                        <button
                          onClick={() => handlePrivacyToggle(pref.key as keyof typeof privacy)}
                          className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none"
                          style={{ backgroundColor: isChecked ? "#6D2E5B" : "#E2E8F0" }}
                        >
                          <span
                            className="pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out"
                            style={{
                              transform: isChecked ? "translateX(20px)" : "translateX(0px)",
                            }}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </motion.div>

              {/* Card 8: Subscription */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.45 }}
                className="rounded-[32px] glass p-6 md:p-8 space-y-6 relative overflow-hidden"
              >
                {/* Visual Premium Badge background glow */}
                <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-bl from-[#C97A72]/20 to-[#D9A4C8]/30 rounded-full blur-3xl pointer-events-none" />

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-[#6D2E5B] to-[#C97A72] text-white flex items-center justify-center">
                      <Sparkles className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-lg font-serif font-bold text-primary-deep">
                        Subscription Status
                      </h3>
                      <p className="text-xs text-slate-500">Tier access permissions & features</p>
                    </div>
                  </div>
                  <div className="text-left sm:text-right">
                    <span className="text-[10px] text-slate-400 uppercase font-extrabold tracking-wider block">
                      CURRENT PLAN
                    </span>
                    <span className="text-lg font-bold bg-gradient-to-r from-[#6D2E5B] to-[#C97A72] text-transparent bg-clip-text font-serif">
                      SHEield Premium Active
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {[
                    "Unlimited Journey Monitoring",
                    "AI Safe Route Calculation",
                    "Real-Time Voice Assistant",
                    "Community Safety Circle",
                    "Offline SOS Emergency Mode",
                  ].map((benefit) => (
                    <div
                      key={benefit}
                      className="flex items-center gap-2 text-xs text-slate-700 bg-white/40 p-3 rounded-xl border border-gray-100"
                    >
                      <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600 shrink-0" />
                      <span className="font-semibold">{benefit}</span>
                    </div>
                  ))}
                </div>

                <button
                  onClick={() =>
                    toast.info(
                      "Premium billing information is managed via App Store or Google Play.",
                    )
                  }
                  className="w-full bg-white hover:bg-gray-50 border border-[#D9A4C8] text-[#6D2E5B] text-xs font-semibold py-3 px-6 rounded-xl transition cursor-pointer"
                >
                  Manage Subscription Settings
                </button>
              </motion.div>

              {/* Card 9: Activity Summary */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.5 }}
                className="rounded-[32px] glass p-6 md:p-8 space-y-6"
              >
                <div className="flex items-center gap-3 border-b border-gray-100 pb-4">
                  <div className="h-10 w-10 rounded-xl bg-[#6D2E5B]/10 text-[#6D2E5B] flex items-center justify-center">
                    <Activity className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-serif font-bold text-primary-deep">
                      Activity Summary
                    </h3>
                    <p className="text-xs text-slate-500">Live safety stats and database checks</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3.5">
                  {[
                    {
                      label: "Journeys History",
                      value: dbUser.journeys?.length || "12",
                      color: "from-[#6D2E5B]/10 to-[#D9A4C8]/10",
                    },
                    {
                      label: "Safety Reports",
                      value: dbUser.reports?.length || "2",
                      color: "from-[#C97A72]/10 to-[#6D2E5B]/10",
                    },
                    {
                      label: "Emergency Contacts",
                      value: contacts.length,
                      color: "from-[#D9A4C8]/10 to-[#C97A72]/10",
                    },
                    {
                      label: "Last Journey Route",
                      value: dbUser.journeys?.[0]?.from_name?.split(",")?.[0] || "Salt Lake",
                      color: "from-emerald-50 to-teal-50",
                    },
                    {
                      label: "Total Safe Trips",
                      value: "98%",
                      color: "from-[#6D2E5B]/10 to-teal-50",
                    },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className={`rounded-2xl p-4 flex flex-col justify-between text-left border border-white/60 bg-gradient-to-br ${stat.color} shadow-sm`}
                    >
                      <span className="text-[9px] text-slate-500 uppercase font-extrabold tracking-wider leading-tight block">
                        {stat.label}
                      </span>
                      <span className="text-xl md:text-2xl font-serif font-bold text-primary-deep mt-2 block">
                        {stat.value}
                      </span>
                    </div>
                  ))}
                </div>
              </motion.div>

              {/* Danger Zone */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.55 }}
                className="rounded-[32px] border border-red-200 bg-red-50/20 p-6 md:p-8 space-y-6"
              >
                <div className="flex items-center gap-3 border-b border-red-100 pb-4">
                  <div className="h-10 w-10 rounded-xl bg-red-100 text-red-600 flex items-center justify-center">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-serif font-bold text-red-800">Danger Zone</h3>
                    <p className="text-xs text-red-600/70">Irreversible account modifications</p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="text-left space-y-1">
                    <span className="font-bold text-sm text-red-900 block">
                      Delete Account Permanently
                    </span>
                    <span className="text-xs text-slate-500 block">
                      This will delete your profiles, travel histories, reports, and reset
                      configurations.
                    </span>
                  </div>
                  <button
                    onClick={() => setShowDeleteConfirm(true)}
                    className="px-5 py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold text-xs transition cursor-pointer"
                  >
                    Delete Account
                  </button>
                </div>
              </motion.div>
            </div>
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal Overlay */}
      <AnimatePresence>
        {showDeleteConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.5 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowDeleteConfirm(false)}
              className="fixed inset-0 bg-black"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.2 }}
              className="relative w-full max-w-md bg-white rounded-3xl p-6 md:p-8 shadow-2xl z-10 border border-[#6D2E5B]/10 text-center space-y-6"
            >
              <div className="h-16 w-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto border-2 border-red-100">
                <AlertTriangle className="h-8 w-8" />
              </div>
              <div className="space-y-2">
                <h3 className="text-xl font-serif font-bold text-[#6D2E5B]">Are you sure?</h3>
                <p className="text-sm text-slate-500 leading-relaxed">
                  This action is irreversible and cannot be undone. All your database entries,
                  configurations, and premium logs will be deleted permanently.
                </p>
              </div>
              <div className="flex gap-3 text-xs font-semibold">
                <button
                  onClick={() => setShowDeleteConfirm(false)}
                  className="flex-1 py-3.5 rounded-xl border border-gray-200 text-slate-600 bg-white hover:bg-gray-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={handleDeleteAccount}
                  className="flex-1 py-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                >
                  Yes, Delete Account
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
