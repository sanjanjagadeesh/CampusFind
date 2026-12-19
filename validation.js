// Shared validation helpers for CampusFind forms

const DISALLOWED_SYMBOLS = /[@#$%^*~`{}|<>+=₹\\]/;
const DISALLOWED_DESCRIPTION_CLUSTERS = /[@#$%^*~`{}|<>+=₹\\]{2,}/;
const REPEATED_CHAR_SPAM = /(.)\1{4,}/i;
const CONSONANT_MASH = /[bcdfghjklmnpqrstvwxz]{7,}/i;
const ALTERNATING_ALPHANUM_MASH = /(?:\d+[a-z]+){3,}|(?:[a-z]+\d+){3,}/i;

export function normalizeWhitespace(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

export function validateItemName(value) {
  const clean = normalizeWhitespace(value);
  if (!clean) {
    return { valid: false, value: clean, error: "Please enter the item name." };
  }
  if (clean.length < 2 || clean.length > 80) {
    return { valid: false, value: clean, error: "Item name must be between 2 and 80 characters." };
  }
  if (!/[a-zA-Z]{2,}/.test(clean)) {
    return {
      valid: false,
      value: clean,
      error: "Item name must include meaningful words (for example: Black Wallet, iPhone 13)."
    };
  }
  if (
    DISALLOWED_SYMBOLS.test(clean) ||
    REPEATED_CHAR_SPAM.test(clean) ||
    CONSONANT_MASH.test(clean) ||
    ALTERNATING_ALPHANUM_MASH.test(clean)
  ) {
    return {
      valid: false,
      value: clean,
      error: "Item name cannot contain random symbols or meaningless character sequences."
    };
  }
  return { valid: true, value: clean, error: "" };
}

export function validateCategory(value, allowedCategories) {
  const clean = normalizeWhitespace(value);
  if (!clean || !allowedCategories.includes(clean)) {
    return { valid: false, value: clean, error: "Please select a valid category from the list." };
  }
  return { valid: true, value: clean, error: "" };
}

export function validateDescription(value) {
  const clean = normalizeWhitespace(value);
  if (!clean) {
    return { valid: false, value: clean, error: "Please enter a description of the item." };
  }
  if (clean.length < 10) {
    return {
      valid: false,
      value: clean,
      error: "Description must be at least 10 characters with meaningful details."
    };
  }
  if (clean.length > 1500) {
    return {
      valid: false,
      value: clean,
      error: "Description must not exceed 1500 characters."
    };
  }

  const words = clean.split(" ").filter(Boolean);
  const letterCount = (clean.match(/[a-zA-Z]/g) || []).length;
  const symbolCount = (clean.match(/[^a-zA-Z0-9\s.,'"()/:;-]/g) || []).length;

  if (words.length < 2 || letterCount < 6 || !/[a-zA-Z]{2,}/.test(clean)) {
    return {
      valid: false,
      value: clean,
      error: "Please describe the item using meaningful words (at least 2 words)."
    };
  }

  if (
    DISALLOWED_DESCRIPTION_CLUSTERS.test(clean) ||
    REPEATED_CHAR_SPAM.test(clean) ||
    CONSONANT_MASH.test(clean) ||
    ALTERNATING_ALPHANUM_MASH.test(clean) ||
    symbolCount / clean.length > 0.2
  ) {
    return {
      valid: false,
      value: clean,
      error: "Description appears to contain random characters or symbols. Please write a clear description."
    };
  }

  return { valid: true, value: clean, error: "" };
}

export function validateBrand(value) {
  const clean = normalizeWhitespace(value);
  if (!clean) {
    return { valid: true, value: null, error: "" };
  }
  if (clean.length < 2 || clean.length > 50) {
    return { valid: false, value: clean, error: "Brand must be between 2 and 50 characters." };
  }
  if (!/[a-zA-Z]/.test(clean) || DISALLOWED_SYMBOLS.test(clean) || REPEATED_CHAR_SPAM.test(clean)) {
    return {
      valid: false,
      value: clean,
      error: "Please enter a valid brand name (for example: Samsung, Wildcraft, Casio)."
    };
  }
  return { valid: true, value: clean, error: "" };
}

export function validateColour(value) {
  const clean = normalizeWhitespace(value);
  if (!clean) {
    return { valid: true, value: null, error: "" };
  }
  if (clean.length < 2 || clean.length > 30) {
    return { valid: false, value: clean, error: "Colour must be between 2 and 30 characters." };
  }
  if (!/^[a-zA-Z][a-zA-Z\s,/-]*$/.test(clean) || !/[a-zA-Z]{2,}/.test(clean)) {
    return {
      valid: false,
      value: clean,
      error: "Colour must contain valid colour words (for example: Black, Navy Blue)."
    };
  }
  return { valid: true, value: clean, error: "" };
}

export function validateLocation(value) {
  const clean = normalizeWhitespace(value);
  if (!clean) {
    return { valid: false, value: clean, error: "Please enter the campus location." };
  }
  if (clean.length < 3 || clean.length > 100) {
    return { valid: false, value: clean, error: "Location must be between 3 and 100 characters." };
  }
  if (!/[a-zA-Z]{3,}/.test(clean)) {
    return {
      valid: false,
      value: clean,
      error: "Please enter a realistic campus location (for example: College Library, CS Lab 2, Canteen)."
    };
  }
  if (
    DISALLOWED_SYMBOLS.test(clean) ||
    REPEATED_CHAR_SPAM.test(clean) ||
    CONSONANT_MASH.test(clean) ||
    ALTERNATING_ALPHANUM_MASH.test(clean)
  ) {
    return {
      valid: false,
      value: clean,
      error: "Location cannot contain random symbols or meaningless characters."
    };
  }
  return { valid: true, value: clean, error: "" };
}

export function validatePastOrTodayDate(value, todayStr, minYear = 2020) {
  const clean = normalizeWhitespace(value);
  if (!clean) {
    return { valid: false, value: clean, error: "Please select a valid date." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return { valid: false, value: clean, error: "Please enter a valid date in YYYY-MM-DD format." };
  }

  const [year, month, day] = clean.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  const isRealCalendarDate =
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day;

  if (!isRealCalendarDate || year < minYear) {
    return {
      valid: false,
      value: clean,
      error: `Please enter a real date from ${minYear} onward.`
    };
  }

  if (clean > todayStr) {
    return {
      valid: false,
      value: clean,
      error: "The date cannot be in the future."
    };
  }

  return { valid: true, value: clean, error: "" };
}

export function validateTime(value) {
  const clean = normalizeWhitespace(value);
  if (!clean) {
    return { valid: false, value: clean, error: "Please enter the approximate time." };
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(clean)) {
    return { valid: false, value: clean, error: "Please enter a valid 24-hour time (HH:MM)." };
  }
  return { valid: true, value: clean, error: "" };
}

export function validateFullName(value) {
  const clean = normalizeWhitespace(value);
  if (!clean) {
    return { valid: false, value: clean, error: "Please enter your full name." };
  }
  if (clean.length < 2 || clean.length > 80) {
    return { valid: false, value: clean, error: "Full name must be between 2 and 80 characters." };
  }
  if (!/[a-zA-Z]{2,}/.test(clean) || /[0-9]/.test(clean) || DISALLOWED_SYMBOLS.test(clean) || REPEATED_CHAR_SPAM.test(clean)) {
    return {
      valid: false,
      value: clean,
      error: "Full name must contain valid letters without numbers or random symbols."
    };
  }
  return { valid: true, value: clean, error: "" };
}

export function validateStudentId(value, { required = false } = {}) {
  const clean = normalizeWhitespace(value);
  if (!clean) {
    return required
      ? { valid: false, value: clean, error: "Please enter your student ID." }
      : { valid: true, value: null, error: "" };
  }
  if (clean.length < 2 || clean.length > 30 || !/^[A-Za-z0-9][A-Za-z0-9/_-]*$/.test(clean)) {
    return {
      valid: false,
      value: clean,
      error: "Student ID must be 2 to 30 alphanumeric characters (letters, numbers, -, _, /)."
    };
  }
  return { valid: true, value: clean, error: "" };
}

export function validateEmail(value) {
  const clean = normalizeWhitespace(value).toLowerCase();
  if (!clean) {
    return { valid: false, value: clean, error: "Please enter your email address." };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
    return { valid: false, value: clean, error: "Please enter a valid email address." };
  }
  return { valid: true, value: clean, error: "" };
}

export function validatePhone(value, { required = false } = {}) {
  const clean = normalizeWhitespace(value);
  if (!clean) {
    return required
      ? { valid: false, value: clean, error: "Please enter your phone number." }
      : { valid: true, value: null, error: "" };
  }
  if (!/^[+\d\s()-]+$/.test(clean)) {
    return { valid: false, value: clean, error: "Phone number may contain only digits, spaces, +, -, and parentheses." };
  }
  const digits = clean.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15 || /^(\d)\1+$/.test(digits)) {
    return { valid: false, value: clean, error: "Please enter a valid phone number (10 to 15 digits)." };
  }
  return { valid: true, value: clean, error: "" };
}

export function validateOptionalLabel(value, labelName) {
  const clean = normalizeWhitespace(value);
  if (!clean) {
    return { valid: true, value: null, error: "" };
  }
  if (
    clean.length < 2 ||
    clean.length > 80 ||
    !/[a-zA-Z]{2,}/.test(clean) ||
    DISALLOWED_SYMBOLS.test(clean) ||
    REPEATED_CHAR_SPAM.test(clean)
  ) {
    return {
      valid: false,
      value: clean,
      error: `${labelName} must contain meaningful words without random symbols.`
    };
  }
  return { valid: true, value: clean, error: "" };
}

export function setFieldError(fieldId, errorText) {
  const field = document.getElementById(fieldId);
  const errorEl = document.getElementById(`${fieldId}Error`);

  if (field) {
    if (errorText) {
      field.classList.add("input-invalid");
      field.setAttribute("aria-invalid", "true");
    } else {
      field.classList.remove("input-invalid");
      field.removeAttribute("aria-invalid");
    }
  }

  if (errorEl) {
    errorEl.textContent = errorText || "";
  }
}

export function clearFieldError(fieldId) {
  setFieldError(fieldId, "");
}

export function clearFormErrors(form) {
  if (!form) {
    return;
  }

  form.querySelectorAll(".input-invalid").forEach((el) => {
    el.classList.remove("input-invalid");
    el.removeAttribute("aria-invalid");
  });

  form.querySelectorAll(".field-error").forEach((el) => {
    el.textContent = "";
  });
}
