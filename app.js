import {
  PUBLIC_PHOTOS_BUCKET,
  getProfileByUserId,
  isAdminProfile,
  supabase
} from "./supabase-config.js";

// Check whether a user is logged in
export async function checkLogin() {
  const {
    data: { user },
    error
  } = await supabase.auth.getUser();

  if (error || !user) {
    return null;
  }

  return user;
}

// Fetch the authenticated user and their database profile
export async function getCurrentUserAndProfile() {
  const user = await checkLogin();

  if (!user) {
    return { user: null, profile: null };
  }

  try {
    const profile = await getProfileByUserId(user.id);
    return { user, profile };
  } catch {
    return { user, profile: null };
  }
}

// Log out the current user
export async function logoutUser() {
  const { error } = await supabase.auth.signOut();

  if (error) {
    console.error("Logout failed:", error.message);
    alert("Unable to log out. Please try again.");
    return;
  }

  window.location.href = "login.html";
}

// Protect pages that require login and preserve the current destination
export async function protectPage(nextPage) {
  const user = await checkLogin();

  if (!user) {
    const currentPage = nextPage || `${window.location.pathname.split("/").pop() || "dashboard.html"}${window.location.search}`;
    const safeNext = safeNextPage(currentPage);
    window.location.href = `login.html?next=${encodeURIComponent(safeNext)}`;
    return null;
  }

  return user;
}

// Attach logout functionality to a button
export function setupLogout(buttonId = "logoutBtn") {
  const button = document.getElementById(buttonId);

  if (button && !button.dataset.logoutBound) {
    button.dataset.logoutBound = "true";
    button.addEventListener("click", logoutUser);
  }
}

// Keep navigation links consistent across pages based on real auth state
export async function updateAuthNavigation() {
  const nav = document.querySelector("header nav");

  if (!nav) {
    return { user: null, profile: null };
  }

  const { user, profile } = await getCurrentUserAndProfile();
  const loginLink = nav.querySelector('a[href="login.html"]');
  const registerLink = nav.querySelector('a[href="register.html"]');
  const profileLink = nav.querySelector('a[href="profile.html"]');
  const adminLink = nav.querySelector('a[href="admin.html"]');
  const logoutBtn = document.getElementById("logoutBtn");

  if (user) {
    if (loginLink) {
      loginLink.textContent = "Dashboard";
      loginLink.href = "dashboard.html";
    }

    if (registerLink) {
      registerLink.textContent = "Logout";
      registerLink.href = "#";
      registerLink.addEventListener("click", (event) => {
        event.preventDefault();
        logoutUser();
      });
    }

    if (profileLink) {
      profileLink.hidden = false;
    }

    if (adminLink) {
      adminLink.hidden = !isAdminProfile(profile);
    }

    if (logoutBtn) {
      logoutBtn.hidden = false;
      setupLogout("logoutBtn");
    }
  } else {
    if (profileLink) {
      profileLink.hidden = true;
    }

    if (adminLink) {
      adminLink.hidden = true;
    }

    if (logoutBtn) {
      logoutBtn.hidden = true;
    }
  }

  return { user, profile };
}

// Keep redirects inside this site
export function safeNextPage(value, fallback = "dashboard.html") {
  if (!value || !/^[a-z0-9-]+\.html(\?[a-z0-9_=&%.-]*)?$/i.test(value)) {
    return fallback;
  }

  return value;
}

export function formatDate(value) {
  if (!value) {
    return "Not available";
  }

  const raw = String(value);
  const date = raw.length <= 10
    ? new Date(`${raw}T00:00:00`)
    : new Date(raw);

  return Number.isNaN(date.getTime())
    ? "Not available"
    : date.toLocaleDateString();
}

export function formatDateTime(value) {
  if (!value) {
    return "Not available";
  }

  const date = new Date(String(value));
  return Number.isNaN(date.getTime())
    ? "Not available"
    : date.toLocaleString();
}

export function formatStatus(value) {
  const text = String(value || "Unknown").replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function statusClass(value) {
  const key = String(value || "unknown")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  return `status status-${key || "unknown"}`;
}

export function todayLocal() {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

export function getPublicPhotoUrl(storagePath) {
  if (!storagePath) {
    return null;
  }

  if (/^https?:\/\//i.test(storagePath)) {
    return storagePath;
  }

  const { data } = supabase.storage
    .from(PUBLIC_PHOTOS_BUCKET)
    .getPublicUrl(storagePath);

  return data?.publicUrl || null;
}

export function getPrimaryItemPhotoUrl(item) {
  const photos = Array.isArray(item?.item_photos) ? item.item_photos : [];

  if (!photos.length) {
    return null;
  }

  const primary = photos.find((photo) => photo.is_primary) || photos[0];
  return getPublicPhotoUrl(primary?.storage_path);
}
