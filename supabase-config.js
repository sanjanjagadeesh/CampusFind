import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL = "https://hccgzvlhddpaiaajkhrc.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_MJJ_4SNN1XeJ5k-CeNydeA_pZI8qbS6";

export const PUBLIC_PHOTOS_BUCKET = "campusfind-public-photos";
export const PRIVATE_EVIDENCE_BUCKET = "campusfind-private-evidence";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true
  }
});

const FULL_PROFILE_COLUMNS =
  "id, full_name, college_email, student_id, phone, department, course, role, created_at, updated_at";
const BASE_PROFILE_COLUMNS =
  "id, full_name, college_email, department, course, role, created_at, updated_at";

// Fetch the user's profile row from public.profiles
export async function getProfileByUserId(userId) {
  if (!userId) {
    return null;
  }

  let { data, error } = await supabase
    .from("profiles")
    .select(FULL_PROFILE_COLUMNS)
    .eq("id", userId)
    .maybeSingle();

  if (error && /(student_id|phone)/i.test(error.message || "")) {
    ({ data, error } = await supabase
      .from("profiles")
      .select(BASE_PROFILE_COLUMNS)
      .eq("id", userId)
      .maybeSingle());
  }

  if (error) {
    console.error("Failed to fetch user profile:", error.message);
    throw error;
  }

  return data;
}

// Verify admin role from the actual database profile record (never trust frontend metadata)
export function isAdminProfile(profile) {
  return profile?.role === "admin";
}

export async function verifyAdminRole(user) {
  if (!user?.id) {
    return { isAdmin: false, profile: null };
  }

  const profile = await getProfileByUserId(user.id);
  return {
    isAdmin: isAdminProfile(profile),
    profile
  };
}
