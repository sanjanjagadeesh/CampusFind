import {
  formatDate,
  formatStatus,
  getPrimaryItemPhotoUrl,
  statusClass,
  updateAuthNavigation
} from "./app.js";
import { getItemById } from "./items.js";
import { supabase } from "./supabase-config.js";

const message = document.getElementById("message");
const itemDetails = document.getElementById("itemDetails");

const params = new URLSearchParams(window.location.search);
const itemId = params.get("id");

function showRow(rowId, valueId, value) {
  const row = document.getElementById(rowId);
  const valueElement = document.getElementById(valueId);

  if (!row || !valueElement || !value) {
    return;
  }

  valueElement.textContent = value;
  row.hidden = false;
}

async function hasExistingClaim(itemUuid, userId) {
  if (!userId) {
    return false;
  }

  const { data, error } = await supabase
    .from("claims")
    .select("id, status")
    .eq("item_id", itemUuid)
    .eq("claimant_id", userId)
    .in("status", ["submitted", "under_review", "more_evidence_required", "approved"]);

  if (error) {
    console.error("Could not check existing claims:", error.message);
    return false;
  }

  return (data || []).length > 0;
}

async function loadItemDetails() {
  const { user } = await updateAuthNavigation();

  if (!itemId) {
    message.textContent = "No item was selected.";
    return;
  }

  message.textContent = "Loading item details...";

  const { item, error } = await getItemById(itemId);

  if (error || !item) {
    message.textContent =
      "Unable to find this item. It may have been removed or is unavailable.";
    return;
  }

  document.getElementById("itemName").textContent = item.item_name || "Untitled item";
  document.getElementById("itemType").textContent = formatStatus(item.item_type);
  document.getElementById("itemCategory").textContent = item.category || "Not specified";
  document.getElementById("itemDescription").textContent = item.description || "Not specified";
  document.getElementById("itemLocation").textContent = item.location || "Not specified";
  document.getElementById("itemDate").textContent = formatDate(item.event_date);

  const itemStatus = document.getElementById("itemStatus");
  itemStatus.textContent = formatStatus(item.status);
  itemStatus.className = statusClass(item.status);

  showRow("brandRow", "itemBrand", item.brand);
  showRow("colourRow", "itemColour", item.colour);
  showRow("timeRow", "itemTime", item.approximate_time);

  const photo = document.getElementById("itemPhoto");
  const photoUrl = getPrimaryItemPhotoUrl(item);

  if (photoUrl && photo) {
    photo.src = photoUrl;
    photo.alt = item.item_name || "Item photo";
    photo.hidden = false;
  }

  const claimButton = document.getElementById("claimButton");
  const alreadyClaimed = await hasExistingClaim(item.id, user?.id);

  const canClaim =
    item.item_type === "found" &&
    item.status === "active" &&
    user?.id !== item.reported_by &&
    !alreadyClaimed;

  if (!canClaim) {
    claimButton.hidden = true;

    if (item.item_type !== "found") {
      message.textContent = "Only found items can be claimed.";
    } else if (item.status !== "active") {
      message.textContent = "This item is not open for a new claim.";
    } else if (user && user.id === item.reported_by) {
      message.textContent = "You reported this item.";
    } else if (alreadyClaimed) {
      message.textContent = "You have already submitted a claim for this item.";
    } else {
      message.textContent = "";
    }
  } else if (!user) {
    const nextPage = `claim.html?item_id=${encodeURIComponent(item.id)}`;
    claimButton.href = `login.html?next=${encodeURIComponent(nextPage)}`;
    claimButton.textContent = "Login to Claim This Item";
    claimButton.hidden = false;
    message.textContent = "";
  } else {
    claimButton.href = `claim.html?item_id=${encodeURIComponent(item.id)}`;
    claimButton.textContent = "Claim This Item";
    claimButton.hidden = false;
    message.textContent = "";
  }

  itemDetails.hidden = false;
}

loadItemDetails();
