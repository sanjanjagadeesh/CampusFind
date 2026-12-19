import {
  escapeHTML,
  formatDate,
  formatStatus,
  getPrimaryItemPhotoUrl,
  protectPage,
  setupLogout,
  statusClass
} from "./app.js";
import { getProfileByUserId, isAdminProfile, supabase } from "./supabase-config.js";

document.addEventListener("DOMContentLoaded", async () => {
  setupLogout("logoutBtn");

  const welcomeMessage = document.getElementById("welcomeMessage");
  const profileName = document.getElementById("profileName");
  const userEmail = document.getElementById("userEmail");
  const studentIdRow = document.getElementById("studentIdRow");
  const profileStudentId = document.getElementById("profileStudentId");
  const phoneRow = document.getElementById("phoneRow");
  const profilePhone = document.getElementById("profilePhone");
  const departmentRow = document.getElementById("departmentRow");
  const profileDepartment = document.getElementById("profileDepartment");
  const profileRole = document.getElementById("profileRole");
  const adminNavLink = document.getElementById("adminNavLink");
  const adminQuickAction = document.getElementById("adminQuickAction");
  const lostCount = document.getElementById("lostCount");
  const foundCount = document.getElementById("foundCount");
  const claimCount = document.getElementById("claimCount");
  const myItems = document.getElementById("myItems");
  const myClaims = document.getElementById("myClaims");
  const dashboardMessage = document.getElementById("dashboardMessage");

  function showMessage(message) {
    if (dashboardMessage) {
      dashboardMessage.textContent = message;
    }
  }

  const user = await protectPage("dashboard.html");
  if (!user) {
    return;
  }

  let profile = null;
  try {
    profile = await getProfileByUserId(user.id);
  } catch (profileError) {
    console.error("Profile loading error:", profileError);
    showMessage("Could not load your profile details.");
  }

  const displayName =
    profile?.full_name || user.user_metadata?.full_name || user.email;
  const displayEmail = profile?.college_email || user.email;
  const studentId = profile?.student_id || user.user_metadata?.student_id;
  const phone = profile?.phone || user.user_metadata?.phone;

  if (welcomeMessage) {
    welcomeMessage.textContent = `Welcome, ${displayName}`;
  }
  if (profileName) {
    profileName.textContent = displayName;
  }
  if (userEmail) {
    userEmail.textContent = displayEmail;
  }
  if (studentId && studentIdRow && profileStudentId) {
    profileStudentId.textContent = studentId;
    studentIdRow.hidden = false;
  }
  if (phone && phoneRow && profilePhone) {
    profilePhone.textContent = phone;
    phoneRow.hidden = false;
  }
  if (profile?.department && departmentRow && profileDepartment) {
    profileDepartment.textContent = profile.department;
    departmentRow.hidden = false;
  }
  if (profileRole) {
    profileRole.textContent = formatStatus(profile?.role || "student");
  }

  const isAdmin = isAdminProfile(profile);
  if (adminNavLink) {
    adminNavLink.hidden = !isAdmin;
  }
  if (adminQuickAction) {
    adminQuickAction.hidden = !isAdmin;
  }

  // Load items reported by this user
  const { data: items, error: itemsError } = await supabase
    .from("items")
    .select(`
      id,
      item_name,
      item_type,
      category,
      location,
      status,
      created_at,
      item_photos (
        id,
        storage_path,
        is_primary
      )
    `)
    .eq("reported_by", user.id)
    .order("created_at", { ascending: false });

  if (itemsError) {
    console.error("Items loading error:", itemsError);
    showMessage("Could not load your reported items. Please check your connection and permissions.");
    if (myItems) {
      myItems.textContent = "Unable to load your reported items.";
    }
  } else {
    const userItems = items || [];

    if (lostCount) {
      lostCount.textContent =
        userItems.filter((item) => item.item_type === "lost").length;
    }

    if (foundCount) {
      foundCount.textContent =
        userItems.filter((item) => item.item_type === "found").length;
    }

    if (myItems) {
      if (userItems.length === 0) {
        myItems.textContent = "You have not reported any items yet.";
      } else {
        myItems.innerHTML = userItems
          .map((item) => {
            const photoUrl = getPrimaryItemPhotoUrl(item);
            const photoHtml = photoUrl
              ? `<img src="${escapeHTML(photoUrl)}" alt="${escapeHTML(item.item_name)}">`
              : "";

            return `
              <article class="item-card">
                ${photoHtml}
                <h3>${escapeHTML(item.item_name)}</h3>
                <p>Type: ${escapeHTML(formatStatus(item.item_type))}</p>
                <p>Category: ${escapeHTML(item.category || "Not specified")}</p>
                <p>Location: ${escapeHTML(item.location || "Not specified")}</p>
                <p>Status: <span class="${statusClass(item.status)}">${escapeHTML(formatStatus(item.status))}</span></p>
                <p>Reported: ${escapeHTML(formatDate(item.created_at))}</p>
                <a href="item-details.html?id=${encodeURIComponent(item.id)}">
                  View details
                </a>
              </article>
            `;
          })
          .join("");
      }
    }
  }

  // Load claims submitted by this user with item name and review notes
  const { data: claims, error: claimsError } = await supabase
    .from("claims")
    .select(`
      id,
      item_id,
      status,
      admin_notes,
      rejection_reason,
      reviewed_at,
      created_at,
      items (
        id,
        item_name,
        item_type,
        status
      )
    `)
    .eq("claimant_id", user.id)
    .order("created_at", { ascending: false });

  if (claimsError) {
    console.error("Claims loading error:", claimsError);
    if (myClaims) {
      myClaims.textContent = "Could not load your claims.";
    }
  } else {
    const userClaims = claims || [];

    if (claimCount) {
      claimCount.textContent = userClaims.length;
    }

    if (myClaims) {
      if (userClaims.length === 0) {
        myClaims.textContent = "You have not submitted any claims yet.";
      } else {
        myClaims.innerHTML = userClaims
          .map((claim) => {
            const itemTitle = claim.items?.item_name || "Claimed item";
            const notesHtml = claim.admin_notes
              ? `<p><strong>Admin Notes:</strong> ${escapeHTML(claim.admin_notes)}</p>`
              : "";
            const rejectionHtml =
              claim.status === "rejected" && claim.rejection_reason
                ? `<p><strong>Reason:</strong> ${escapeHTML(claim.rejection_reason)}</p>`
                : "";

            return `
              <article class="claim-card">
                <h3>${escapeHTML(itemTitle)}</h3>
                <p>Status: <span class="${statusClass(claim.status)}">${escapeHTML(formatStatus(claim.status))}</span></p>
                <p>Submitted: ${escapeHTML(formatDate(claim.created_at))}</p>
                ${notesHtml}
                ${rejectionHtml}
                <a href="item-details.html?id=${encodeURIComponent(claim.item_id)}">
                  View item
                </a>
              </article>
            `;
          })
          .join("");
      }
    }
  }
});
