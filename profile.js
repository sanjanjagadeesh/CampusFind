import {
  formatDate,
  formatStatus,
  protectPage,
  setupLogout
} from "./app.js";
import { getProfileByUserId, isAdminProfile, supabase } from "./supabase-config.js";
import {
  clearFieldError,
  clearFormErrors,
  setFieldError,
  validateEmail,
  validateFullName,
  validateOptionalLabel,
  validatePhone,
  validateStudentId
} from "./validation.js";

let currentUser = null;
let currentProfile = null;

function showBanner(elementId, text, type = "info") {
  const el = document.getElementById(elementId);
  if (!el) return;

  el.textContent = text;
  el.className = `status-banner ${type}`;
  el.hidden = !text;
}

function getEffectiveProfileState() {
  return {
    fullName:
      currentProfile?.full_name ||
      currentUser?.user_metadata?.full_name ||
      "CampusFind User",
    studentId:
      currentProfile?.student_id ||
      currentUser?.user_metadata?.student_id ||
      "",
    email: currentProfile?.college_email || currentUser?.email || "",
    phone: currentProfile?.phone || currentUser?.user_metadata?.phone || "",
    department: currentProfile?.department || "",
    course: currentProfile?.course || "",
    role: currentProfile?.role || "student",
    createdAt: currentProfile?.created_at || currentUser?.created_at || null
  };
}

function renderProfileView() {
  const state = getEffectiveProfileState();

  document.getElementById("viewFullName").textContent = state.fullName || "-";
  document.getElementById("viewStudentId").textContent = state.studentId || "Not provided";
  document.getElementById("viewEmail").textContent = state.email || "-";
  document.getElementById("viewPhone").textContent = state.phone || "Not provided";
  document.getElementById("viewDepartment").textContent = state.department || "Not provided";
  document.getElementById("viewCourse").textContent = state.course || "Not provided";
  document.getElementById("viewRole").textContent = formatStatus(state.role);
  document.getElementById("viewCreatedAt").textContent = formatDate(state.createdAt);
}

function populateEditForm() {
  const state = getEffectiveProfileState();

  document.getElementById("editFullName").value = state.fullName || "";
  document.getElementById("editStudentId").value = state.studentId || "";
  document.getElementById("editPhone").value = state.phone || "";
  document.getElementById("editDepartment").value = state.department || "";
  document.getElementById("editCourse").value = state.course || "";
  document.getElementById("readonlyEmail").value = state.email || "";
}

function setEditMode(editing) {
  const editForm = document.getElementById("editProfileForm");
  const profileView = document.getElementById("profileView");
  const editBtn = document.getElementById("editProfileBtn");

  if (editing) {
    populateEditForm();
    clearFormErrors(editForm);
    editForm.hidden = false;
    profileView.hidden = true;
    editBtn.hidden = true;
    document.getElementById("editFullName")?.focus();
  } else {
    clearFormErrors(editForm);
    editForm.hidden = true;
    profileView.hidden = false;
    editBtn.hidden = false;
  }
}

async function refreshProfileState() {
  const { data: { user } } = await supabase.auth.getUser();
  if (user) {
    currentUser = user;
  }

  currentProfile = await getProfileByUserId(currentUser.id);
  const adminNavLink = document.getElementById("adminNavLink");
  if (adminNavLink) {
    adminNavLink.hidden = !isAdminProfile(currentProfile);
  }

  renderProfileView();
}

document.addEventListener("DOMContentLoaded", async () => {
  setupLogout("logoutBtn");

  currentUser = await protectPage("profile.html");
  if (!currentUser) {
    return;
  }

  try {
    await refreshProfileState();
  } catch (error) {
    console.error("Failed to load profile:", error);
    showBanner("profileMessage", "Unable to load your profile: " + error.message, "error");
    renderProfileView();
  }

  const editBtn = document.getElementById("editProfileBtn");
  const cancelBtn = document.getElementById("cancelProfileBtn");
  const editForm = document.getElementById("editProfileForm");
  const passwordForm = document.getElementById("changePasswordForm");
  const emailForm = document.getElementById("changeEmailForm");

  editBtn?.addEventListener("click", () => {
    showBanner("profileMessage", "");
    setEditMode(true);
  });

  cancelBtn?.addEventListener("click", () => {
    showBanner("profileMessage", "");
    setEditMode(false);
  });

  const editFieldValidators = {
    editFullName: () => validateFullName(document.getElementById("editFullName")?.value),
    editStudentId: () => validateStudentId(document.getElementById("editStudentId")?.value, { required: false }),
    editPhone: () => validatePhone(document.getElementById("editPhone")?.value, { required: false }),
    editDepartment: () => validateOptionalLabel(document.getElementById("editDepartment")?.value, "Department"),
    editCourse: () => validateOptionalLabel(document.getElementById("editCourse")?.value, "Course")
  };

  Object.keys(editFieldValidators).forEach((fieldId) => {
    const el = document.getElementById(fieldId);
    if (!el) return;

    el.addEventListener("blur", () => {
      const res = editFieldValidators[fieldId]();
      setFieldError(fieldId, res.valid ? "" : res.error);
    });

    el.addEventListener("input", () => {
      if (el.classList.contains("input-invalid")) {
        const res = editFieldValidators[fieldId]();
        if (res.valid) {
          clearFieldError(fieldId);
        }
      }
    });
  });

  let isSavingProfile = false;

  editForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isSavingProfile) return;

    clearFormErrors(editForm);

    const results = {
      fullName: editFieldValidators.editFullName(),
      studentId: editFieldValidators.editStudentId(),
      phone: editFieldValidators.editPhone(),
      department: editFieldValidators.editDepartment(),
      course: editFieldValidators.editCourse()
    };

    const fieldMap = [
      ["editFullName", results.fullName],
      ["editStudentId", results.studentId],
      ["editPhone", results.phone],
      ["editDepartment", results.department],
      ["editCourse", results.course]
    ];

    let firstInvalid = null;
    for (const [id, res] of fieldMap) {
      if (!res.valid) {
        setFieldError(id, res.error);
        if (!firstInvalid) firstInvalid = id;
      }
    }

    if (firstInvalid) {
      document.getElementById(firstInvalid)?.focus();
      showBanner("profileMessage", "Please fix the highlighted profile fields.", "error");
      return;
    }

    const saveBtn = document.getElementById("saveProfileBtn");
    isSavingProfile = true;
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    showBanner("profileMessage", "Saving your profile changes...", "info");

    try {
      const { data: { user: activeUser }, error: authErr } = await supabase.auth.getUser();
      if (authErr || !activeUser) {
        await protectPage("profile.html");
        return;
      }

      const updatePayload = {
        full_name: results.fullName.value,
        student_id: results.studentId.value,
        phone: results.phone.value,
        department: results.department.value,
        course: results.course.value
      };

      const { data: updatedProfile, error: updateError } = await supabase
        .from("profiles")
        .update(updatePayload)
        .eq("id", activeUser.id)
        .select("id, full_name, college_email, student_id, phone, department, course, role, created_at, updated_at")
        .single();

      if (updateError) {
        if (/(student_id|phone)/i.test(updateError.message || "")) {
          throw new Error(
            "Database profile columns (student_id, phone) are missing. Please run supabase/migration_validation_and_profile.sql in Supabase SQL Editor."
          );
        }
        throw updateError;
      }

      // Keep auth user metadata synced so header/dashboard greetings reflect changes across sessions
      const { data: authMetaData, error: metaError } = await supabase.auth.updateUser({
        data: {
          full_name: results.fullName.value,
          student_id: results.studentId.value || "",
          phone: results.phone.value || "",
          department: results.department.value || "",
          course: results.course.value || ""
        }
      });

      if (metaError) {
        console.error("Metadata sync warning:", metaError.message);
      } else if (authMetaData?.user) {
        currentUser = authMetaData.user;
      }

      currentProfile = updatedProfile;
      renderProfileView();
      setEditMode(false);
      showBanner("profileMessage", "Your profile has been updated successfully.", "success");
    } catch (error) {
      console.error("Profile update error:", error);
      showBanner("profileMessage", "Could not update profile: " + error.message, "error");
    } finally {
      isSavingProfile = false;
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Changes";
    }
  });

  let isUpdatingPassword = false;

  passwordForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isUpdatingPassword) return;

    clearFormErrors(passwordForm);

    const currentPassword = document.getElementById("currentPassword").value;
    const newPassword = document.getElementById("newPassword").value;
    const confirmNewPassword = document.getElementById("confirmNewPassword").value;

    let hasError = false;
    if (!currentPassword) {
      setFieldError("currentPassword", "Please enter your current password.");
      hasError = true;
    }
    if (newPassword.length < 8) {
      setFieldError("newPassword", "New password must contain at least 8 characters.");
      hasError = true;
    }
    if (newPassword !== confirmNewPassword) {
      setFieldError("confirmNewPassword", "New passwords do not match.");
      hasError = true;
    }
    if (!hasError && currentPassword === newPassword) {
      setFieldError("newPassword", "New password must be different from your current password.");
      hasError = true;
    }

    if (hasError) {
      showBanner("passwordMessage", "Please check the password fields above.", "error");
      return;
    }

    const changeBtn = document.getElementById("changePasswordBtn");
    isUpdatingPassword = true;
    changeBtn.disabled = true;
    changeBtn.textContent = "Updating...";
    showBanner("passwordMessage", "Verifying current password and updating...", "info");

    try {
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: currentUser.email,
        password: currentPassword
      });

      if (verifyError) {
        setFieldError("currentPassword", "Current password is incorrect.");
        throw new Error("Current password is incorrect.");
      }

      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword
      });

      if (updateError) {
        throw updateError;
      }

      passwordForm.reset();
      showBanner("passwordMessage", "Password changed successfully.", "success");
    } catch (error) {
      console.error("Password change error:", error);
      showBanner("passwordMessage", "Could not change password: " + error.message, "error");
    } finally {
      isUpdatingPassword = false;
      changeBtn.disabled = false;
      changeBtn.textContent = "Update Password";
    }
  });

  let isUpdatingEmail = false;

  emailForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isUpdatingEmail) return;

    clearFormErrors(emailForm);
    const emailRes = validateEmail(document.getElementById("newEmail").value);
    if (!emailRes.valid) {
      setFieldError("newEmail", emailRes.error);
      showBanner("emailMessage", emailRes.error, "error");
      return;
    }

    const currentEmail = (currentProfile?.college_email || currentUser?.email || "").toLowerCase();
    if (emailRes.value === currentEmail) {
      setFieldError("newEmail", "Please enter a different email address.");
      showBanner("emailMessage", "That is already your current registered email.", "error");
      return;
    }

    const emailBtn = document.getElementById("changeEmailBtn");
    isUpdatingEmail = true;
    emailBtn.disabled = true;
    emailBtn.textContent = "Sending...";
    showBanner("emailMessage", "Sending verification email...", "info");

    try {
      const redirectUrl = new URL("profile.html", window.location.href).href;
      const { error } = await supabase.auth.updateUser(
        { email: emailRes.value },
        { emailRedirectTo: redirectUrl }
      );

      if (error) {
        throw error;
      }

      emailForm.reset();
      showBanner(
        "emailMessage",
        `Verification link sent to ${emailRes.value}. Confirm the link in your inbox to complete the email update.`,
        "success"
      );
    } catch (error) {
      console.error("Email update error:", error);
      showBanner("emailMessage", "Could not initiate email update: " + error.message, "error");
    } finally {
      isUpdatingEmail = false;
      emailBtn.disabled = false;
      emailBtn.textContent = "Send Email Change Confirmation";
    }
  });
});
