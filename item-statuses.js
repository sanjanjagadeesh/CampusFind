export const ITEM_STATUSES = Object.freeze([
  "active",
  "under_claim_review",
  "returned",
  "closed",
  "removed"
]);

export function assertItemStatus(status) {
  if (!ITEM_STATUSES.includes(status)) {
    throw new Error("Invalid item status.");
  }
}
