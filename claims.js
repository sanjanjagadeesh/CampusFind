import { protectPage, updateAuthNavigation } from "./app.js";
import { supabase } from "./supabase-config.js";
import { normalizeWhitespace, validateDescription } from "./validation.js";

document.addEventListener("DOMContentLoaded", async () => {
  const form = document.getElementById("claimForm");

  if (!form) {
    console.error("Claim form not found.");
    return;
  }

  const message = document.getElementById("message");
  const submitButton = form.querySelector('button[type="submit"]');
  if (submitButton) {
    submitButton.disabled = true;
  }

  function getValue(id) {
    const field = document.getElementById(id);
    return field ? field.value.trim() : "";
  }

  function showMessage(text, success = false) {
    if (!message) {
      return;
    }

    message.textContent = text;
    message.style.color = success ? "green" : "red";
  }

  function lockForm(text) {
    showMessage(text);
    if (submitButton) {
      submitButton.disabled = true;
    }
  }

  const params = new URLSearchParams(window.location.search);
  const initialItemId = getValue("itemId") || params.get("item_id") || params.get("id");
  const itemField = document.getElementById("itemId");

  if (itemField && initialItemId) {
    itemField.value = initialItemId;
  }

  const nextTarget = initialItemId
    ? `claim.html?item_id=${encodeURIComponent(initialItemId)}`
    : "claim.html";

  const signedInUser = await protectPage(nextTarget);
  if (!signedInUser) {
    return;
  }

  await updateAuthNavigation();

  if (!initialItemId) {
    lockForm("Item ID is missing. Please open the claim page from Browse Items.");
    return;
  }

  const { data: openItem, error: openItemError } = await supabase
    .from("items")
    .select("id, item_name, item_type, status, reported_by")
    .eq("id", initialItemId)
    .single();

  const claimItem = document.getElementById("claimItem");

  if (openItemError || !openItem) {
    lockForm("This item could not be found.");
    return;
  }

  if (claimItem) {
    claimItem.textContent = "Item: " + (openItem.item_name || "Untitled item");
  }

  if (openItem.item_type !== "found") {
    lockForm("Only found items can be claimed.");
    return;
  }

  if (openItem.status !== "active") {
    lockForm("This item is not open for a new claim.");
    return;
  }

  if (openItem.reported_by === signedInUser.id) {
    lockForm("You cannot claim an item you reported.");
    return;
  }

  const { data: existingClaims, error: existingError } = await supabase
    .from("claims")
    .select("id, status")
    .eq("item_id", initialItemId)
    .eq("claimant_id", signedInUser.id);

  if (!existingError && (existingClaims || []).some((c) =>
    ["submitted", "under_review", "more_evidence_required", "approved"].includes(c.status)
  )) {
    lockForm("You have already submitted a claim for this item.");
    return;
  }

  if (submitButton) {
    submitButton.disabled = false;
  }

  let isSubmitting = false;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (isSubmitting) {
      return;
    }

    isSubmitting = true;
    submitButton.disabled = true;
    submitButton.textContent = "Submitting...";
    showMessage("Submitting your claim...");

    let submitted = false;

    try {
      const {
        data: { user },
        error: authError
      } = await supabase.auth.getUser();

      if (authError || !user) {
        throw new Error("Please log in before submitting a claim.");
      }

      const itemId = getValue("itemId") || params.get("item_id") || params.get("id");
      if (!itemId) {
        throw new Error("Item ID is missing. Please open the claim page from Browse Items.");
      }

      const claimantDescription = normalizeWhitespace(getValue("itemDescription"));
      const distinctiveMarks = normalizeWhitespace(getValue("uniqueDetails"));
      const accessoriesDetails = normalizeWhitespace(getValue("contents"));
      const purchaseDetails = normalizeWhitespace(getValue("purchaseDetails"));
      const proof = normalizeWhitespace(getValue("proof"));

      const descCheck = validateDescription(claimantDescription);
      if (!descCheck.valid) {
        throw new Error(descCheck.error);
      }

      if (!distinctiveMarks || distinctiveMarks.length < 3) {
        throw new Error("Please describe the unique features of your item.");
      }

      if (!accessoriesDetails || accessoriesDetails.length < 3) {
        throw new Error("Please describe what was inside or attached to the item.");
      }

      if (!purchaseDetails || purchaseDetails.length < 5) {
        throw new Error("Please mention when and where you last had the item.");
      }

      const additionalInformation = [
        "Last seen details: " + purchaseDetails,
        "Additional ownership evidence: " + (proof || "Not provided")
      ].join("\n");

      const { data: savedClaim, error } = await supabase.rpc("submit_ownership_claim", {
        p_item_id: itemId,
        p_claimant_description: claimantDescription,
        p_distinctive_marks: distinctiveMarks,
        p_accessories_details: accessoriesDetails,
        p_additional_information: additionalInformation,
        p_evidence_storage_paths: []
      });

      if (error) {
        throw error;
      }

      if (!savedClaim?.id) {
        throw new Error("Claim submission did not return a saved record.");
      }

      showMessage(
        "Your ownership claim has been submitted successfully. You can track its status from your dashboard.",
        true
      );

      const postSubmitLink = document.getElementById("postSubmitActions");
      if (postSubmitLink) {
        postSubmitLink.hidden = false;
      }

      form.reset();
      submitButton.textContent = "Submitted";
      submitted = true;
    } catch (error) {
      console.error("Claim submission error:", error);
      showMessage(error.message || "Unable to submit your claim.");
    } finally {
      isSubmitting = false;
      if (!submitted) {
        submitButton.disabled = false;
        submitButton.textContent = "Submit Claim";
      }
    }
  });
});
