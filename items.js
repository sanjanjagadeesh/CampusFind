import { protectPage, todayLocal, updateAuthNavigation } from "./app.js";
import { supabase } from "./supabase-config.js";
import { attachPublicPhoto, validateItemPhoto } from "./upload.js";
import {
  clearFieldError,
  clearFormErrors,
  setFieldError,
  validateBrand,
  validateCategory,
  validateColour,
  validateDescription,
  validateItemName,
  validateLocation,
  validatePastOrTodayDate,
  validateTime
} from "./validation.js";

export const CATEGORIES = [
  "Electronics",
  "ID Card",
  "Books",
  "Wallet",
  "Clothing",
  "Other"
];

export const ITEM_TYPES = ["lost", "found"];

const ITEM_COLUMNS = `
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
    item_photos (
        id,
        storage_path,
        is_primary
    )
`;

async function fetchItems(columns, filters = {}) {
  let query = supabase
    .from("items")
    .select(columns)
    .order("created_at", { ascending: false });

  if (filters.itemType) {
    query = query.eq("item_type", filters.itemType);
  }

  if (filters.status) {
    query = query.eq("status", filters.status);
  }

  return query;
}

// Active reports shown on the browse page
export async function getActiveItems() {
  const { data, error } = await fetchItems(ITEM_COLUMNS, { status: "active" });

  if (error) {
    console.error("Error fetching items:", error.message);
    return { items: [], error };
  }

  return { items: data || [], error: null };
}

// Get one item by ID with photos
export async function getItemById(id) {
  const { data, error } = await supabase
    .from("items")
    .select(ITEM_COLUMNS)
    .eq("id", id)
    .single();

  if (error) {
    console.error("Error fetching item:", error.message);
    return { item: null, error };
  }

  return { item: data, error: null };
}

function validateReportFields(defaultItemType) {
  const itemTypeEl = document.getElementById("itemType");
  const titleEl = document.getElementById("title");
  const categoryEl = document.getElementById("category");
  const descriptionEl = document.getElementById("description");
  const brandEl = document.getElementById("brand");
  const colourEl = document.getElementById("colour");
  const locationEl = document.getElementById("location");
  const dateEl = document.getElementById("date");
  const timeEl = document.getElementById("approximateTime");
  const photoEl = document.getElementById("photo");

  const itemType = itemTypeEl ? itemTypeEl.value : defaultItemType;
  const checks = [
    { id: "title", res: validateItemName(titleEl?.value) },
    { id: "category", res: validateCategory(categoryEl?.value, CATEGORIES) },
    { id: "description", res: validateDescription(descriptionEl?.value) },
    { id: "brand", res: validateBrand(brandEl?.value) },
    { id: "colour", res: validateColour(colourEl?.value) },
    { id: "location", res: validateLocation(locationEl?.value) },
    { id: "date", res: validatePastOrTodayDate(dateEl?.value, todayLocal()) },
    { id: "approximateTime", res: validateTime(timeEl?.value) }
  ];

  let firstInvalidId = null;

  if (!ITEM_TYPES.includes(itemType)) {
    setFieldError("itemType", "Please choose either Lost Item or Found Item.");
    firstInvalidId = "itemType";
  }

  for (const check of checks) {
    if (!check.res.valid) {
      setFieldError(check.id, check.res.error);
      if (!firstInvalidId) {
        firstInvalidId = check.id;
      }
    } else {
      clearFieldError(check.id);
    }
  }

  const photo = photoEl?.files?.[0] || null;
  try {
    validateItemPhoto(photo);
    clearFieldError("photo");
  } catch (photoError) {
    setFieldError("photo", photoError.message);
    if (!firstInvalidId) {
      firstInvalidId = "photo";
    }
  }

  if (firstInvalidId) {
    document.getElementById(firstInvalidId)?.focus();
    return { valid: false };
  }

  const values = Object.fromEntries(checks.map((c) => [c.id, c.res.value]));

  return {
    valid: true,
    photo,
    itemData: {
      item_name: values.title,
      category: values.category,
      description: values.description,
      brand: values.brand,
      colour: values.colour,
      location: values.location,
      item_type: itemType,
      event_date: values.date,
      approximate_time: values.approximateTime,
      status: "active"
    }
  };
}

// Shared report form handler for Lost and Found pages
export async function initItemReportForm({
  formId,
  defaultItemType,
  submitButtonText,
  successMessage
}) {
  const form = document.getElementById(formId);
  const message = document.getElementById("message");

  if (!form) {
    return;
  }

  // Use custom JS validation instead of silent browser popups so every field shows clear inline feedback
  form.noValidate = true;

  const submitButton = form.querySelector('button[type="submit"]');
  if (submitButton) {
    submitButton.disabled = true;
  }

  const dateField = document.getElementById("date");
  if (dateField) {
    dateField.max = todayLocal();
    dateField.min = "2020-01-01";
  }

  const fieldValidators = {
    title: () => validateItemName(document.getElementById("title")?.value),
    category: () => validateCategory(document.getElementById("category")?.value, CATEGORIES),
    description: () => validateDescription(document.getElementById("description")?.value),
    brand: () => validateBrand(document.getElementById("brand")?.value),
    colour: () => validateColour(document.getElementById("colour")?.value),
    location: () => validateLocation(document.getElementById("location")?.value),
    date: () => validatePastOrTodayDate(document.getElementById("date")?.value, todayLocal()),
    approximateTime: () => validateTime(document.getElementById("approximateTime")?.value)
  };

  Object.keys(fieldValidators).forEach((fieldId) => {
    const el = document.getElementById(fieldId);
    if (!el) return;

    const validateSingleField = () => {
      const res = fieldValidators[fieldId]();
      setFieldError(fieldId, res.valid ? "" : res.error);
    };

    el.addEventListener("blur", validateSingleField);
    el.addEventListener("change", validateSingleField);

    el.addEventListener("input", () => {
      if (el.classList.contains("input-invalid")) {
        const res = fieldValidators[fieldId]();
        if (res.valid) {
          clearFieldError(fieldId);
        }
      }
    });
  });

  const photoInput = document.getElementById("photo");
  if (photoInput) {
    photoInput.addEventListener("change", () => {
      try {
        validateItemPhoto(photoInput.files?.[0]);
        clearFieldError("photo");
      } catch (err) {
        setFieldError("photo", err.message);
      }
    });
  }

  let isSubmitting = false;
  let authReady = false;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!authReady || isSubmitting) {
      return;
    }

    clearFormErrors(form);
    const validation = validateReportFields(defaultItemType);
    if (!validation.valid) {
      message.textContent = "Please fix the highlighted errors before submitting.";
      message.style.color = "red";
      return;
    }

    isSubmitting = true;
    submitButton.disabled = true;
    submitButton.textContent = "Submitting...";
    message.style.color = "";
    message.textContent = "Submitting your report...";

    try {
      const {
        data: { user: currentUser },
        error: authError
      } = await supabase.auth.getUser();

      if (authError || !currentUser) {
        await protectPage();
        return;
      }

      const payload = {
        ...validation.itemData,
        reported_by: currentUser.id
      };

      const { data, error } = await supabase
        .from("items")
        .insert(payload)
        .select("id")
        .single();

      if (error) {
        throw error;
      }

      let note = successMessage;

      if (validation.photo && data?.id) {
        try {
          const photoResult = await attachPublicPhoto(data.id, validation.photo);
          if (!photoResult.saved) {
            note += " The report was saved, but the photo could not be stored: " + photoResult.reason;
          }
        } catch (photoError) {
          console.error("Photo upload error:", photoError.message);
          note += " The report was saved, but the photo could not be uploaded: " + photoError.message;
        }
      }

      message.textContent = note;
      message.style.color = "green";
      form.reset();
      clearFormErrors(form);

      const itemTypeField = document.getElementById("itemType");
      if (itemTypeField) {
        itemTypeField.value = defaultItemType;
      }
    } catch (error) {
      console.error("Item report error:", error);
      message.textContent = error.message || "Unable to submit the report.";
      message.style.color = "red";
    } finally {
      isSubmitting = false;
      submitButton.disabled = false;
      submitButton.textContent = submitButtonText;
    }
  });

  const user = await protectPage();
  if (!user) {
    return;
  }

  await updateAuthNavigation();
  authReady = true;
  if (submitButton) {
    submitButton.disabled = false;
  }
}
