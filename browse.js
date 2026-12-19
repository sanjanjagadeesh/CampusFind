import {
  formatDate,
  formatStatus,
  getPrimaryItemPhotoUrl,
  statusClass,
  updateAuthNavigation
} from "./app.js";
import { getActiveItems } from "./items.js";
import { supabase } from "./supabase-config.js";

const itemsContainer = document.getElementById("itemsContainer");
const message = document.getElementById("message");

const searchInput = document.getElementById("searchInput");
const typeFilter = document.getElementById("typeFilter");
const categoryFilter = document.getElementById("categoryFilter");

let allItems = [];
let currentUser = null;
let claimedItemIds = new Set();

async function loadUserClaims(userId) {
  if (!userId) {
    claimedItemIds = new Set();
    return;
  }

  const { data, error } = await supabase
    .from("claims")
    .select("item_id, status")
    .eq("claimant_id", userId)
    .in("status", ["submitted", "under_review", "more_evidence_required", "approved"]);

  if (error) {
    console.error("Could not load user claim statuses:", error.message);
    return;
  }

  claimedItemIds = new Set((data || []).map((row) => row.item_id));
}

async function loadItems() {
  message.textContent = "Loading items...";

  const [{ user }, { items, error }] = await Promise.all([
    updateAuthNavigation(),
    getActiveItems()
  ]);

  currentUser = user;
  await loadUserClaims(user?.id);

  if (error) {
    message.textContent = "Unable to load items. Please try again.";
    return;
  }

  allItems = items;
  filterItems();
}

function createClaimControl(item) {
  if (item.item_type !== "found") {
    return null;
  }

  if (item.status !== "active") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-secondary";
    btn.disabled = true;
    btn.textContent = "Not Open for Claims";
    return btn;
  }

  if (currentUser && currentUser.id === item.reported_by) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-secondary";
    btn.disabled = true;
    btn.textContent = "Reported by You";
    return btn;
  }

  if (claimedItemIds.has(item.id)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-secondary";
    btn.disabled = true;
    btn.textContent = "Claim Submitted";
    return btn;
  }

  const claimLink = document.createElement("a");
  claimLink.className = "btn claim-button-inline";

  if (!currentUser) {
    const next = `claim.html?item_id=${encodeURIComponent(item.id)}`;
    claimLink.href = `login.html?next=${encodeURIComponent(next)}`;
    claimLink.textContent = "Login to Claim";
  } else {
    claimLink.href = `claim.html?item_id=${encodeURIComponent(item.id)}`;
    claimLink.textContent = "Claim Item";
  }

  return claimLink;
}

function displayItems(items) {
  itemsContainer.replaceChildren();

  if (items.length === 0) {
    message.textContent = "No matching items found.";
    return;
  }

  message.textContent = `${items.length} item(s) found.`;

  items.forEach((item) => {
    const card = document.createElement("article");
    card.className = "item-card";

    const photoUrl = getPrimaryItemPhotoUrl(item);
    if (photoUrl) {
      const image = document.createElement("img");
      image.src = photoUrl;
      image.alt = item.item_name || "Item photo";
      card.appendChild(image);
    }

    const heading = document.createElement("h3");
    heading.textContent = item.item_name || "Untitled item";

    const type = document.createElement("p");
    type.className = `item-type ${item.item_type || ""}`;
    type.textContent = formatStatus(item.item_type);

    const description = document.createElement("p");
    description.className = "item-description";
    description.textContent = item.description || "No description provided.";

    const category = document.createElement("p");
    category.textContent = `Category: ${item.category || "Not specified"}`;

    const location = document.createElement("p");
    location.textContent = `Location: ${item.location || "Not specified"}`;

    const date = document.createElement("p");
    date.textContent = `Date: ${formatDate(item.event_date)}`;

    const status = document.createElement("p");
    const statusBadge = document.createElement("span");
    statusBadge.className = statusClass(item.status);
    statusBadge.textContent = formatStatus(item.status);
    status.append("Status: ", statusBadge);

    const actions = document.createElement("div");
    actions.className = "item-card-actions";

    const detailsLink = document.createElement("a");
    detailsLink.href = `item-details.html?id=${encodeURIComponent(item.id)}`;
    detailsLink.textContent = "View Details";
    actions.appendChild(detailsLink);

    const claimControl = createClaimControl(item);
    if (claimControl) {
      actions.appendChild(claimControl);
    }

    card.append(heading, type, description, category, location, date, status, actions);
    itemsContainer.appendChild(card);
  });
}

function filterItems() {
  const keyword = searchInput.value.trim().toLowerCase();
  const selectedType = typeFilter.value;
  const selectedCategory = categoryFilter.value;

  const filteredItems = allItems.filter((item) => {
    const searchable = [
      item.item_name,
      item.description,
      item.location,
      item.brand,
      item.colour
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    const matchesSearch = !keyword || searchable.includes(keyword);
    const matchesType = selectedType === "all" || item.item_type === selectedType;
    const matchesCategory = selectedCategory === "all" || item.category === selectedCategory;

    return matchesSearch && matchesType && matchesCategory;
  });

  displayItems(filteredItems);
}

const requestedType = new URLSearchParams(window.location.search).get("type");

if (requestedType === "lost" || requestedType === "found") {
  typeFilter.value = requestedType;
}

searchInput.addEventListener("input", filterItems);
typeFilter.addEventListener("change", filterItems);
categoryFilter.addEventListener("change", filterItems);

loadItems();
