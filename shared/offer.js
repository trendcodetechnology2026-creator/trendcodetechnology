export function normalizeOfferType(value) {
  return String(value || "").trim().toLowerCase() === "work" ? "work" : "intern";
}

export function parseMonthsValue(value, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.min(36, Math.round(value)));
  }
  const match = String(value ?? "").match(/\d+/);
  if (!match) return fallback;
  const parsed = parseInt(match[0], 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.min(36, parsed));
}

export function formatMonthsLabel(months, zeroLabel = "No Probation") {
  const n = parseMonthsValue(months, 0);
  if (n <= 0) return zeroLabel;
  return `${n} ${n === 1 ? "Month" : "Months"}`;
}

export function addMonthsToIsoDate(isoDate, months) {
  if (!isoDate) return "";
  const m = parseMonthsValue(months, 0);
  const parts = String(isoDate).slice(0, 10).split("-").map(Number);
  if (parts.length !== 3 || parts.some((x) => !Number.isFinite(x))) return "";
  const [year, month, day] = parts;
  const target = new Date(Date.UTC(year, month - 1 + m, 1));
  const maxDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, maxDay));
  return target.toISOString().slice(0, 10);
}

export function formatMonthlyCompensationToLpa(rawValue) {
  const str = String(rawValue || "").trim();
  if (!str) return "";
  if (/\b(lpa|annum|year|yr)\b/i.test(str)) return str;

  const cleaned = str
    .replace(/₹/g, "")
    .replace(/\b(rs\.?|inr|per\s*month|\/\s*month|\/\s*mo|p\.?m\.?)\b/gi, "")
    .replace(/,/g, "")
    .trim();

  if (!/^\d+(\.\d+)?$/.test(cleaned)) return str;
  const monthly = Number(cleaned);
  if (!Number.isFinite(monthly) || monthly <= 0) return str;

  const lpa = Number(((monthly * 12) / 100000).toFixed(2));
  const monthlyFormatted = monthly.toLocaleString("en-IN");
  return `₹${lpa} LPA (₹${monthlyFormatted}/month)`;
}

export function buildDefaultProbationContent({
  offerType = "work",
  probationMonths = 3,
  startDateDisplay = "",
  probationEndDateDisplay = "",
} = {}) {
  const months = parseMonthsValue(probationMonths, 0);
  if (months <= 0) return "";
  const kind = normalizeOfferType(offerType);
  const label = formatMonthsLabel(months);
  const periodSpan =
    startDateDisplay && probationEndDateDisplay
      ? ` from ${startDateDisplay} to ${probationEndDateDisplay}`
      : startDateDisplay
      ? ` commencing from ${startDateDisplay}`
      : "";

  if (kind === "intern") {
    return (
      `Your internship includes a probation period of ${label}${periodSpan}. ` +
      `During this period, your performance, task delivery, and attendance will be evaluated. ` +
      `If your performance is not satisfactory during the probation period, Trend Code Technology reserves the right to discontinue the internship. ` +
      `Upon successful completion of probation, you will continue through the remainder of the internship.`
    );
  }

  return (
    `You will be on a probation period of ${label}${periodSpan}. ` +
    `During this period, your performance, attendance, and deliverables will be closely evaluated. ` +
    `If your performance is not satisfactory or does not meet company expectations during the probation period, Trend Code Technology reserves the right to terminate your employment. ` +
    `Upon successful completion of probation, your employment will be confirmed as permanent.`
  );
}

export function buildDefaultJobTerms({ compensation = "" } = {}) {
  const salaryText = formatMonthlyCompensationToLpa(compensation);
  const salaryLine = salaryText
    ? `1. Fixed Compensation: Your fixed salary/compensation package is ${salaryText}, subject to applicable statutory deductions and company payroll policies.`
    : `1. Fixed Compensation: Your fixed salary/compensation package will be as stated in this Offer Letter, subject to applicable statutory deductions and company payroll policies.`;

  return [
    salaryLine,
    `2. Mandatory 1-Month Notice Period & 2-Month Salary Freeze: Before relieving/resigning from Trend Code Technology, you must submit formal written notice and serve a mandatory one (1) month (30 days) notice period. Upon submitting notice, both the salary for the month in which notice is given and the 1-month notice period salary (2 months' salary in total) will be frozen/held, and will be released only after successful completion of the full notice period, proper work handover, and formal relieving clearance.`,
    `3. Early Exit / Incomplete Notice Policy: If you leave or discontinue service before completing the mandatory 1-month notice period (or exit without prior notice), the frozen 2 months' salary (current/preceding month and notice period month) will be forfeited and will not be paid, and your submitted original certificates and relieving documents will not be released.`,
    `4. Original Certificate Submission: Upon accepting this Job Offer Letter, you must submit your original educational and/or experience certificates to the company on or before joining for verification and safekeeping; they will be returned upon formal relieving after completing the notice period.`,
  ].join("\n");
}

export function parseOfferTermsLines(termsText) {
  return String(termsText || "")
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}
