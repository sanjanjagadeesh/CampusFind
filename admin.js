import {
  formatDate,
  formatDateTime,
  formatStatus,
  protectPage,
  setupLogout,
  statusClass
} from "./app.js";
import { ITEM_STATUSES, assertItemStatus } from "./item-statuses.js";
import { supabase, verifyAdminRole } from "./supabase-config.js";

const FINALIZED_CLAIM_STATUSES = ["approved", "rejected", "withdrawn", "disputed"];

// ========================================
// 1. DATABASE FUNCTIONS
// ========================================

// Fetch all reported items with reporter profile
export async function getAllItemsForAdmin() {
  const { data, error } = await supabase
    .from("items")
    .select(`
      id,
      reported_by,
      item_name,
      category,
      description,
      brand,
      colour,
      location,
      item_type,
      event_date,
      approximate_time,
      status,
      created_at,
      reporter:profiles!items_reported_by_fkey (
        id,
        full_name,
        college_email
      )
    `)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data || [];
}

// Fetch all ownership claims with item and profile relations
export async function getAllClaimsForAdmin() {
  const { data, error } = await supabase
    .from("claims")
    .select(`
      id,
      item_id,
      claimant_id,
      claimant_description,
      distinctive_marks,
      accessories_details,
      additional_information,
      evidence_storage_paths,
      status,
      admin_notes,
      rejection_reason,
      reviewed_by,
      reviewed_at,
      created_at,
      items (
        id,
        item_name,
        item_type,
        status
      ),
      claimant:profiles!claims_claimant_id_fkey (
        id,
        full_name,
        college_email
      ),
      reviewer:profiles!claims_reviewed_by_fkey (
        id,
        full_name,
        college_email
      )
    `)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data || [];
}

// Fetch recent audit logs
export async function getAuditLogs() {
  const { data, error } = await supabase
    .from("audit_logs")
    .select(`
      id,
      actor_id,
      action,
      target_table,
      target_id,
      details,
      created_at,
      actor:profiles!audit_logs_actor_id_fkey (
        id,
        full_name,
        college_email
      )
    `)
    .order("created_at", { ascending: false })
    .limit(25);

  if (error) throw error;
  return data || [];
}

// Update item status via atomic admin RPC
export async function updateItemStatus(itemId, newStatus) {
  assertItemStatus(newStatus);

  const { data, error } = await supabase.rpc("admin_update_item_status", {
    p_item_id: itemId,
    p_new_status: newStatus
  });

  if (error) throw error;
  return data;
}

// Approve or reject ownership claim via atomic admin RPC
export async function reviewClaimDecision(claimId, decision, adminNotes = "", rejectionReason = null) {
  const allowedDecisions = ["approved", "rejected"];
  if (!allowedDecisions.includes(decision)) {
    throw new Error("Invalid claim decision.");
  }

  const { data, error } = await supabase.rpc("admin_review_claim", {
    p_claim_id: claimId,
    p_decision: decision,
    p_admin_notes: adminNotes || null,
    p_rejection_reason: rejectionReason || null
  });

  if (error) throw error;
  return data;
}

// ========================================
// 2. HELPER FUNCTIONS
// ========================================

function createCell(value) {
  const td = document.createElement("td");

  if (value === null || value === undefined || value === "") {
    td.textContent = "-";
  } else if (Array.isArray(value)) {
    td.textContent = value.length ? value.join(", ") : "-";
  } else if (typeof value === "object") {
    td.textContent = JSON.stringify(value);
  } else {
    td.textContent = String(value);
  }

  return td;
}

function createStatusCell(status) {
  const td = document.createElement("td");
  const badge = document.createElement("span");
  badge.className = statusClass(status);
  badge.textContent = formatStatus(status);
  td.appendChild(badge);
  return td;
}

function createProfileDisplay(profile, fallbackId) {
  if (!profile) {
    return fallbackId || "-";
  }

  const name = profile.full_name || "Unnamed";
  const email = profile.college_email ? ` (${profile.college_email})` : "";
  return `${name}${email}`;
}

function createTable(headers, records, rowBuilder) {
  const table = document.createElement("table");

  const thead = document.createElement("thead");
  const headerRow = document.createElement("tr");

  headers.forEach((header) => {
    const th = document.createElement("th");
    th.textContent = header;
    headerRow.appendChild(th);
  });

  thead.appendChild(headerRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");

  records.forEach((record) => {
    const row = document.createElement("tr");
    rowBuilder(row, record);
    tbody.appendChild(row);
  });

  table.appendChild(tbody);

  return table;
}

function createButton(text, action, id, className = "") {
  const button = document.createElement("button");

  button.type = "button";
  button.textContent = text;
  button.dataset.action = action;
  button.dataset.id = id;

  if (className) {
    button.className = className;
  }

  return button;
}

function showMessage(text, isError = false) {
  const message = document.getElementById("adminMessage");
  if (!message) return;

  message.textContent = text;
  message.style.color = isError ? "#842029" : "#146c43";
  message.style.backgroundColor = isError ? "#f8d7da" : "#d1e7dd";
}

// ========================================
// 3. DISPLAY REPORTED ITEMS
// ========================================

function renderItems(container, items) {
  if (!items.length) {
    container.textContent = "No reported items found.";
    return;
  }

  const headers = [
    "Item Name",
    "Category",
    "Description",
    "Location",
    "Type",
    "Event Date",
    "Reporter",
    "Status",
    "Created At",
    "Admin Actions"
  ];

  const table = createTable(headers, items, (row, item) => {
    const nameCell = document.createElement("td");
    const detailsLink = document.createElement("a");
    detailsLink.href = `item-details.html?id=${encodeURIComponent(item.id)}`;
    detailsLink.textContent = item.item_name || "Untitled item";
    nameCell.appendChild(detailsLink);
    row.appendChild(nameCell);

    [
      item.category,
      item.description,
      item.location,
      formatStatus(item.item_type),
      formatDate(item.event_date),
      createProfileDisplay(item.reporter, item.reported_by)
    ].forEach((value) => {
      row.appendChild(createCell(value));
    });

    row.appendChild(createStatusCell(item.status));
    row.appendChild(createCell(formatDate(item.created_at)));

    const actionCell = document.createElement("td");

    const statusSelect = document.createElement("select");
    statusSelect.dataset.itemStatus = item.id;
    statusSelect.setAttribute("aria-label", `Status for ${item.item_name}`);

    if (item.status && !ITEM_STATUSES.includes(item.status)) {
      const current = document.createElement("option");
      current.value = item.status;
      current.textContent = item.status;
      current.selected = true;
      current.disabled = true;
      statusSelect.appendChild(current);
    }

    ITEM_STATUSES.forEach((status) => {
      const option = document.createElement("option");
      option.value = status;
      option.textContent = status;
      option.selected = item.status === status;
      statusSelect.appendChild(option);
    });

    const saveButton = createButton("Update Status", "update-item", item.id);
    actionCell.append(statusSelect, document.createTextNode(" "), saveButton);

    if (item.status !== "removed") {
      const removeButton = createButton("Remove", "remove-item", item.id, "btn-danger");
      actionCell.append(document.createTextNode(" "), removeButton);
    }

    row.appendChild(actionCell);
  });

  container.replaceChildren(table);
}

// ========================================
// 4. DISPLAY OWNERSHIP CLAIMS
// ========================================

function renderClaims(container, claims) {
  if (!claims.length) {
    container.textContent = "No ownership claims found.";
    return;
  }

  const headers = [
    "Item",
    "Claimant",
    "Claimant Description",
    "Distinctive Marks",
    "Accessories",
    "Additional Information",
    "Evidence",
    "Status",
    "Review Info",
    "Admin Notes",
    "Actions"
  ];

  const table = createTable(headers, claims, (row, claim) => {
    const itemCell = document.createElement("td");
    const itemLink = document.createElement("a");
    itemLink.href = `item-details.html?id=${encodeURIComponent(claim.item_id)}`;
    itemLink.textContent = claim.items?.item_name || claim.item_id;
    itemCell.appendChild(itemLink);
    row.appendChild(itemCell);

    [
      createProfileDisplay(claim.claimant, claim.claimant_id),
      claim.claimant_description,
      claim.distinctive_marks,
      claim.accessories_details,
      claim.additional_information,
      claim.evidence_storage_paths
    ].forEach((value) => {
      row.appendChild(createCell(value));
    });

    row.appendChild(createStatusCell(claim.status));

    const reviewText = claim.reviewed_at
      ? `${createProfileDisplay(claim.reviewer, claim.reviewed_by)} on ${formatDateTime(claim.reviewed_at)}`
      : "Pending review";
    row.appendChild(createCell(reviewText));

    const isFinalized = FINALIZED_CLAIM_STATUSES.includes(claim.status);

    const notesCell = document.createElement("td");
    const notesInput = document.createElement("textarea");
    notesInput.placeholder = "Enter admin notes";
    notesInput.value = claim.admin_notes || "";
    notesInput.dataset.notesId = claim.id;
    notesInput.disabled = isFinalized;
    notesCell.appendChild(notesInput);
    row.appendChild(notesCell);

    const actionCell = document.createElement("td");

    if (!isFinalized) {
      const approveButton = createButton("Approve", "approve-claim", claim.id);
      const rejectButton = createButton("Reject", "reject-claim", claim.id, "btn-danger");
      actionCell.append(approveButton, document.createTextNode(" "), rejectButton);
    } else {
      actionCell.textContent = `Finalized (${formatStatus(claim.status)})`;
    }

    row.appendChild(actionCell);
  });

  container.replaceChildren(table);
}

// ========================================
// 5. DISPLAY AUDIT LOGS
// ========================================

function renderAuditLogs(container, logs) {
  if (!logs.length) {
    container.textContent = "No audit log entries found.";
    return;
  }

  const headers = ["Timestamp", "Admin", "Action", "Target", "Details"];

  const table = createTable(headers, logs, (row, log) => {
    row.appendChild(createCell(formatDateTime(log.created_at)));
    row.appendChild(createCell(createProfileDisplay(log.actor, log.actor_id)));
    row.appendChild(createCell(formatStatus(log.action)));
    row.appendChild(createCell(`${log.target_table || "-"} (${log.target_id || "-"})`));
    row.appendChild(createCell(log.details));
  });

  container.replaceChildren(table);
}

// ========================================
// 6. ACTION HANDLERS
// ========================================

async function handleItemUpdate(itemId, newStatusOverride = null, triggerButton = null) {
  const select = document.querySelector(`[data-item-status="${CSS.escape(itemId)}"]`);
  const newStatus = newStatusOverride || select?.value;

  if (!newStatus) return;

  const confirmText =
    newStatus === "removed"
      ? "Mark this report as removed?"
      : `Change item status to "${newStatus}"?`;

  if (!confirm(confirmText)) {
    return;
  }

  if (triggerButton) {
    triggerButton.disabled = true;
  }

  try {
    showMessage("Updating item status...");
    await updateItemStatus(itemId, newStatus);
    showMessage(`Item status updated to "${newStatus}" successfully.`);
    await loadAdminDashboard();
  } catch (error) {
    console.error("Item update error:", error);
    showMessage("Unable to update item: " + error.message, true);
  } finally {
    if (triggerButton) {
      triggerButton.disabled = false;
    }
  }
}

async function handleClaimDecision(claimId, decision, triggerButton = null) {
  const notesInput = document.querySelector(`[data-notes-id="${CSS.escape(claimId)}"]`);
  const notes = notesInput?.value.trim() || "";

  const confirmMessage =
    decision === "approved"
      ? "Approve this ownership claim and mark its item as returned?"
      : "Are you sure you want to reject this ownership claim?";

  if (!confirm(confirmMessage)) {
    return;
  }

  if (triggerButton) {
    triggerButton.disabled = true;
  }

  try {
    showMessage(
      decision === "approved"
        ? "Approving ownership claim..."
        : "Rejecting ownership claim..."
    );

    const rejectionReason =
      decision === "rejected"
        ? notes || "Rejected after administrator review."
        : null;

    await reviewClaimDecision(claimId, decision, notes, rejectionReason);

    showMessage(
      decision === "approved"
        ? "Ownership claim approved successfully. Item marked as returned."
        : "Ownership claim rejected successfully."
    );

    await loadAdminDashboard();
  } catch (error) {
    console.error("Claim review error:", error);
    showMessage("Unable to process claim: " + error.message, true);
  } finally {
    if (triggerButton) {
      triggerButton.disabled = false;
    }
  }
}

// ========================================
// 7. LOAD ADMIN DASHBOARD
// ========================================

async function loadAdminDashboard() {
  const itemsContainer = document.getElementById("adminItems");
  const claimsContainer = document.getElementById("adminClaims");
  const auditContainer = document.getElementById("adminAuditLogs");

  if (!itemsContainer || !claimsContainer) {
    console.error("Admin dashboard elements not found.");
    return;
  }

  showMessage("Loading dashboard data...");

  try {
    const [items, claims, logs] = await Promise.all([
      getAllItemsForAdmin(),
      getAllClaimsForAdmin(),
      auditContainer ? getAuditLogs() : Promise.resolve([])
    ]);

    const totalEl = document.getElementById("adminTotalItems");
    const activeEl = document.getElementById("adminActiveItems");
    const pendingEl = document.getElementById("adminPendingClaims");
    const returnedEl = document.getElementById("adminReturnedItems");

    if (totalEl) totalEl.textContent = items.length;
    if (activeEl) {
      activeEl.textContent = items.filter((item) => item.status === "active").length;
    }
    if (pendingEl) {
      pendingEl.textContent = claims.filter(
        (claim) => !FINALIZED_CLAIM_STATUSES.includes(claim.status)
      ).length;
    }
    if (returnedEl) {
      returnedEl.textContent = items.filter((item) => item.status === "returned").length;
    }

    renderItems(itemsContainer, items);
    renderClaims(claimsContainer, claims);
    if (auditContainer) {
      renderAuditLogs(auditContainer, logs);
    }

    showMessage("Dashboard data loaded successfully.");
  } catch (error) {
    console.error("Admin dashboard error:", error);
    showMessage("Unable to load dashboard: " + error.message, true);
    itemsContainer.textContent = "Unable to load reported items.";
    claimsContainer.textContent = "Unable to load ownership claims.";
    if (auditContainer) {
      auditContainer.textContent = "Unable to load audit logs.";
    }
  }
}

// ========================================
// 8. INITIALIZATION & EVENT LISTENERS
// ========================================

document.addEventListener("DOMContentLoaded", async () => {
  setupLogout("adminLogoutBtn");

  const user = await protectPage("admin.html");
  if (!user) {
    return;
  }

  const adminSections = document.getElementById("adminSections");

  try {
    const { isAdmin, profile } = await verifyAdminRole(user);

    if (!isAdmin) {
      showMessage(
        "Access denied. This page is only available to administrators.",
        true
      );
      if (adminSections) {
        adminSections.hidden = true;
      }
      return;
    }

    const adminUser = document.getElementById("adminUser");
    if (adminUser) {
      const displayName = profile?.full_name || user.email;
      adminUser.textContent = `Logged in as ${displayName} (${user.email}) — Role: Admin`;
    }

    if (adminSections) {
      adminSections.hidden = false;
    }
  } catch (error) {
    console.error("Admin verification error:", error);
    showMessage("Unable to verify administrator permissions: " + error.message, true);
    return;
  }

  const itemsContainer = document.getElementById("adminItems");
  const claimsContainer = document.getElementById("adminClaims");

  if (itemsContainer) {
    itemsContainer.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;

      if (button.dataset.action === "update-item") {
        handleItemUpdate(button.dataset.id, null, button);
      } else if (button.dataset.action === "remove-item") {
        handleItemUpdate(button.dataset.id, "removed", button);
      }
    });
  }

  if (claimsContainer) {
    claimsContainer.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;

      const claimId = button.dataset.id;

      if (button.dataset.action === "approve-claim") {
        handleClaimDecision(claimId, "approved", button);
      } else if (button.dataset.action === "reject-claim") {
        handleClaimDecision(claimId, "rejected", button);
      }
    });
  }

  loadAdminDashboard();
});
