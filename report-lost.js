import { initItemReportForm } from "./items.js";

initItemReportForm({
  formId: "reportLostForm",
  defaultItemType: "lost",
  submitButtonText: "Submit Lost Item Report",
  successMessage: "Your lost item report was submitted successfully."
});
