import { safeNextPage } from "./app.js";
import { supabase, verifyAdminRole } from "./supabase-config.js";
import { validateEmail, validateFullName, validateStudentId } from "./validation.js";

const registerForm = document.getElementById("registerForm");
const loginForm = document.getElementById("loginForm");
const messageBox = document.getElementById("message");
const resendSection = document.getElementById("resendSection");
const toggleResendBtn = document.getElementById("toggleResendBtn");
const resendEmailInput = document.getElementById("resendEmail");
const resendBtn = document.getElementById("resendBtn");
const forgotSection = document.getElementById("forgotSection");
const toggleForgotBtn = document.getElementById("toggleForgotBtn");
const forgotEmailInput = document.getElementById("forgotEmail");
const forgotBtn = document.getElementById("forgotBtn");
const resetPasswordSection = document.getElementById("resetPasswordSection");
const resetPasswordForm = document.getElementById("resetPasswordForm");

let isRecoveryFlow = false;

function showAuthMessage(text, type = "info") {
  if (!messageBox) {
    return;
  }

  messageBox.textContent = text;
  messageBox.className = `auth-message ${type}`;
  messageBox.hidden = !text;
}

async function resolveLandingPage(user, requestedNext) {
  let isAdmin = false;
  try {
    ({ isAdmin } = await verifyAdminRole(user));
  } catch (error) {
    console.error("Could not resolve user role:", error.message);
  }

  const defaultPage = isAdmin ? "admin.html" : "dashboard.html";
  if (!requestedNext) {
    return defaultPage;
  }

  const safeTarget = safeNextPage(requestedNext, defaultPage);
  if (/^admin\.html/i.test(safeTarget) && !isAdmin) {
    return "dashboard.html";
  }

  return safeTarget;
}

function getConfirmationRedirectUrl() {
  return new URL("login.html", window.location.href).href;
}

function showResendBox(prefillEmail = "") {
  if (resendSection) {
    resendSection.hidden = false;
  }

  if (resendEmailInput && prefillEmail) {
    resendEmailInput.value = prefillEmail;
  }
}

function showResetPasswordView() {
  isRecoveryFlow = true;
  if (loginForm) {
    loginForm.hidden = true;
  }
  if (forgotSection) {
    forgotSection.hidden = true;
  }
  if (resendSection) {
    resendSection.hidden = true;
  }
  if (resetPasswordSection) {
    resetPasswordSection.hidden = false;
  }
  showAuthMessage("Please enter a new password for your account.", "info");
}

function readUrlAuthParams() {
  const searchParams = new URLSearchParams(window.location.search);
  const hashRaw = window.location.hash.startsWith("#")
    ? window.location.hash.slice(1)
    : window.location.hash;
  const hashParams = new URLSearchParams(hashRaw);

  return {
    nextPage: searchParams.get("next"),
    registered: searchParams.get("registered"),
    email: searchParams.get("email"),
    code: searchParams.get("code"),
    tokenHash: searchParams.get("token_hash"),
    type: searchParams.get("type") || hashParams.get("type"),
    error: searchParams.get("error") || hashParams.get("error"),
    errorCode: searchParams.get("error_code") || hashParams.get("error_code"),
    errorDescription:
      searchParams.get("error_description") || hashParams.get("error_description"),
    hasAccessToken: hashParams.has("access_token")
  };
}

if (loginForm) {
  supabase.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") {
      showResetPasswordView();
    }
  });
}

async function handleConfirmationCallbackAndRedirect() {
  const params = readUrlAuthParams();

  if (params.type === "recovery") {
    isRecoveryFlow = true;
  }

  if (params.nextPage) {
    document
      .querySelectorAll('a[href="register.html"], a[href="login.html"]')
      .forEach((link) => {
        const page = link.getAttribute("href");
        link.href = `${page}?next=${encodeURIComponent(params.nextPage)}`;
      });
  }

  if (params.error || params.errorDescription) {
    const cleanDesc = (params.errorDescription || params.error || "Confirmation link is invalid or has expired.")
      .replaceAll("+", " ");
    showAuthMessage(
      `Email link failed: ${cleanDesc} You can request a new link below.`,
      "error"
    );
    showResendBox(params.email || "");
    if (window.location.hash) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    return;
  }

  if (params.tokenHash && params.type) {
    showAuthMessage("Verifying your email link...", "info");
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: params.tokenHash,
      type: params.type
    });

    if (error) {
      showAuthMessage(
        `Email link is invalid or expired: ${error.message}`,
        "error"
      );
      showResendBox(params.email || "");
      return;
    }

    if (params.type === "recovery") {
      showResetPasswordView();
      return;
    }

    if (data?.session) {
      showAuthMessage("Email confirmed! Redirecting to your dashboard...", "success");
      window.location.href = await resolveLandingPage(data.session.user, params.nextPage);
      return;
    }

    showAuthMessage("Email confirmed! You can now log in.", "success");
  }

  if (params.registered === "1" && loginForm) {
    showAuthMessage(
      "Account created! Please check your email and click the confirmation link before logging in.",
      "success"
    );
    if (params.email) {
      const emailField = document.getElementById("email");
      if (emailField) {
        emailField.value = params.email;
      }
      showResendBox(params.email);
    }
  }

  let {
    data: { user },
    error: userError
  } = await supabase.auth.getUser();

  if ((!user || userError) && params.code) {
    const { data: exchangeData, error: exchangeError } =
      await supabase.auth.exchangeCodeForSession(params.code);

    if (!exchangeError && exchangeData?.user) {
      user = exchangeData.user;
      userError = null;
    }
  }

  if (user && !userError) {
    if (isRecoveryFlow && loginForm) {
      showResetPasswordView();
      return;
    }

    if (params.hasAccessToken || params.code || params.type === "signup") {
      showAuthMessage("Email confirmed! Redirecting...", "success");
    }
    window.location.href = await resolveLandingPage(user, params.nextPage);
    return;
  }

  if (userError) {
    // Clear any stale or revoked local session to avoid login<->dashboard redirect loops
    await supabase.auth.signOut({ scope: "local" });
  }

  if (params.hasAccessToken || params.code) {
    showAuthMessage(
      "Could not complete email link verification. Please request a new link or try logging in.",
      "error"
    );
    showResendBox(params.email || "");
  }
}

if (registerForm || loginForm) {
  handleConfirmationCallbackAndRedirect();
}

if (registerForm) {
  let isSubmitting = false;

  registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (isSubmitting) {
      return;
    }

    const nameRes = validateFullName(document.getElementById("name").value);
    const studentIdRes = validateStudentId(document.getElementById("studentId").value, {
      required: true
    });
    const emailRes = validateEmail(document.getElementById("email").value);
    const password = document.getElementById("password").value;
    const confirmPassword = document.getElementById("confirmPassword").value;
    const submitButton = registerForm.querySelector('button[type="submit"]');

    if (!nameRes.valid) {
      showAuthMessage(nameRes.error, "error");
      return;
    }

    if (!studentIdRes.valid) {
      showAuthMessage(studentIdRes.error, "error");
      return;
    }

    if (!emailRes.valid) {
      showAuthMessage(emailRes.error, "error");
      return;
    }

    const fullName = nameRes.value;
    const studentId = studentIdRes.value;
    const email = emailRes.value;

    if (password.length < 8) {
      showAuthMessage("Password must contain at least 8 characters.", "error");
      return;
    }

    if (password !== confirmPassword) {
      showAuthMessage("Passwords do not match.", "error");
      return;
    }

    isSubmitting = true;
    submitButton.disabled = true;
    submitButton.textContent = "Creating Account...";
    showAuthMessage("Creating your account...", "info");

    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: getConfirmationRedirectUrl(),
          data: {
            full_name: fullName,
            student_id: studentId
          }
        }
      });

      if (error) {
        throw error;
      }

      if (
        data?.user &&
        Array.isArray(data.user.identities) &&
        data.user.identities.length === 0
      ) {
        showAuthMessage(
          "An account with this email already exists. Please log in or reset your password.",
          "error"
        );
        return;
      }

      const nextPage = new URLSearchParams(window.location.search).get("next");

      if (data?.session) {
        showAuthMessage("Registration successful! Redirecting...", "success");
        window.location.href = await resolveLandingPage(data.session.user, nextPage);
        return;
      }

      showAuthMessage(
        "Account created! Please check your email and confirm your account before logging in.",
        "success"
      );

      const loginParams = new URLSearchParams({
        registered: "1",
        email
      });
      if (nextPage) {
        loginParams.set("next", nextPage);
      }

      setTimeout(() => {
        window.location.href = `login.html?${loginParams.toString()}`;
      }, 1200);
    } catch (error) {
      console.error("Registration error:", error);
      showAuthMessage("Registration failed: " + error.message, "error");
    } finally {
      isSubmitting = false;
      submitButton.disabled = false;
      submitButton.textContent = "Create Account";
    }
  });
}

if (loginForm) {
  let isSubmitting = false;

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (isSubmitting) {
      return;
    }

    const email = document.getElementById("email").value.trim().toLowerCase();
    const password = document.getElementById("password").value;
    const submitButton = loginForm.querySelector('button[type="submit"]');

    if (!email || !password) {
      showAuthMessage("Please enter your email and password.", "error");
      return;
    }

    isSubmitting = true;
    submitButton.disabled = true;
    submitButton.textContent = "Logging in...";
    showAuthMessage("Signing in...", "info");

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password
      });

      if (error) {
        throw error;
      }

      if (!data?.session || !data?.user) {
        throw new Error("Authentication could not be completed. Please try again.");
      }

      showAuthMessage("Login successful! Redirecting...", "success");
      const nextPage = new URLSearchParams(window.location.search).get("next");
      window.location.href = await resolveLandingPage(data.user, nextPage);
    } catch (error) {
      console.error("Login error:", error);

      if (
        error?.code === "email_not_confirmed" ||
        /email not confirmed/i.test(error?.message || "")
      ) {
        showAuthMessage(
          "Your email address is not confirmed yet. Check your inbox or resend the confirmation email below.",
          "error"
        );
        showResendBox(email);
      } else {
        showAuthMessage("Login failed: " + (error?.message || "Invalid credentials."), "error");
      }

      submitButton.disabled = false;
      submitButton.textContent = "Login";
      isSubmitting = false;
    }
  });
}

if (toggleForgotBtn && forgotSection) {
  toggleForgotBtn.addEventListener("click", () => {
    forgotSection.hidden = !forgotSection.hidden;
    const loginEmail = document.getElementById("email")?.value.trim().toLowerCase();
    if (!forgotSection.hidden && forgotEmailInput && loginEmail && !forgotEmailInput.value) {
      forgotEmailInput.value = loginEmail;
    }
  });
}

if (forgotBtn && forgotEmailInput) {
  forgotBtn.addEventListener("click", async () => {
    const email = forgotEmailInput.value.trim().toLowerCase();

    if (!email) {
      showAuthMessage("Please enter your registered email address.", "error");
      return;
    }

    forgotBtn.disabled = true;
    forgotBtn.textContent = "Sending...";
    showAuthMessage("Sending password reset link...", "info");

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: getConfirmationRedirectUrl()
      });

      if (error) {
        throw error;
      }

      showAuthMessage(
        `Password reset link sent to ${email}. Please check your inbox and spam folder.`,
        "success"
      );
    } catch (error) {
      console.error("Password reset error:", error);
      showAuthMessage("Could not send password reset email: " + error.message, "error");
    } finally {
      forgotBtn.disabled = false;
      forgotBtn.textContent = "Send Password Reset Link";
    }
  });
}

if (resetPasswordForm) {
  resetPasswordForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const newPassword = document.getElementById("newPassword").value;
    const confirmNewPassword = document.getElementById("confirmNewPassword").value;
    const updateBtn = document.getElementById("updatePasswordBtn");

    if (newPassword.length < 8) {
      showAuthMessage("New password must contain at least 8 characters.", "error");
      return;
    }

    if (newPassword !== confirmNewPassword) {
      showAuthMessage("Passwords do not match.", "error");
      return;
    }

    updateBtn.disabled = true;
    updateBtn.textContent = "Updating...";
    showAuthMessage("Updating your password...", "info");

    try {
      const { data, error } = await supabase.auth.updateUser({
        password: newPassword
      });

      if (error) {
        throw error;
      }

      showAuthMessage("Password updated successfully! Redirecting...", "success");
      const nextPage = new URLSearchParams(window.location.search).get("next");
      const target = await resolveLandingPage(data?.user, nextPage);
      setTimeout(() => {
        window.location.href = target;
      }, 1000);
    } catch (error) {
      console.error("Password update error:", error);
      showAuthMessage("Could not update password: " + error.message, "error");
      updateBtn.disabled = false;
      updateBtn.textContent = "Update Password";
    }
  });
}

if (toggleResendBtn && resendSection) {
  toggleResendBtn.addEventListener("click", () => {
    resendSection.hidden = !resendSection.hidden;
    const loginEmail = document.getElementById("email")?.value.trim().toLowerCase();
    if (!resendSection.hidden && resendEmailInput && loginEmail && !resendEmailInput.value) {
      resendEmailInput.value = loginEmail;
    }
  });
}

if (resendBtn && resendEmailInput) {
  resendBtn.addEventListener("click", async () => {
    const email = resendEmailInput.value.trim().toLowerCase();

    if (!email) {
      showAuthMessage("Please enter your email address to resend confirmation.", "error");
      return;
    }

    resendBtn.disabled = true;
    resendBtn.textContent = "Sending...";
    showAuthMessage("Sending confirmation email...", "info");

    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email,
        options: {
          emailRedirectTo: getConfirmationRedirectUrl()
        }
      });

      if (error) {
        throw error;
      }

      showAuthMessage(
        `Confirmation email sent to ${email}. Please check your inbox and spam folder.`,
        "success"
      );
    } catch (error) {
      console.error("Resend confirmation error:", error);
      showAuthMessage("Could not resend confirmation email: " + error.message, "error");
    } finally {
      resendBtn.disabled = false;
      resendBtn.textContent = "Resend Confirmation Email";
    }
  });
}
