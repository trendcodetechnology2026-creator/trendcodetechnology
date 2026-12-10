import { useMemo, useRef, useState } from "react";
import AdminTablePagination, { useTablePage } from "./AdminTablePagination.jsx";
import useSpreadsheetAction from "./useSpreadsheetAction.js";

const EXPENSE_CATEGORIES = [
  { name: "Salaries & Stipends", color: "#2563eb", icon: "bi-people-fill" },
  { name: "Office Rent & Lease", color: "#7c3aed", icon: "bi-building-fill" },
  { name: "Electricity & Internet", color: "#0891b2", icon: "bi-lightning-charge-fill" },
  { name: "Software & Cloud", color: "#0d9488", icon: "bi-cloud-check-fill" },
  { name: "Marketing & Ads", color: "#db2777", icon: "bi-megaphone-fill" },
  { name: "Hardware & Equipment", color: "#ea580c", icon: "bi-pc-display" },
  { name: "Travel & Conveyance", color: "#ca8a04", icon: "bi-car-front-fill" },
  { name: "Food & Pantry", color: "#16a34a", icon: "bi-cup-hot-fill" },
  { name: "Maintenance & Repairs", color: "#4f46e5", icon: "bi-tools" },
  { name: "Vendor & Freelancer Payouts", color: "#0284c7", icon: "bi-person-badge-fill" },
  { name: "Taxes & Compliance", color: "#dc2626", icon: "bi-receipt-cutoff" },
  { name: "Miscellaneous", color: "#64748b", icon: "bi-grid-fill" },
];

const PAYMENT_MODES = ["UPI", "Bank Transfer", "Cash", "Credit/Debit Card", "Cheque"];

const CATEGORY_META = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.name, c]));

function formatINR(amount) {
  const n = Number(amount) || 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: n % 1 === 0 ? 0 : 2,
  }).format(n);
}

function formatMonthLabel(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || "All Months";
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
  });
}

function getPrevMonth(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return "";
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function parseFlexibleDate(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  if (typeof val === "number" && Number.isFinite(val) && val > 20000) {
    // Excel serial date fallback
    const utcDays = Math.floor(val - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    if (!isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  }
  const str = String(val ?? "").trim();
  if (!str) return new Date().toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  // DD-MM-YYYY or DD/MM/YYYY
  const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    const day = dmy[1].padStart(2, "0");
    const mon = dmy[2].padStart(2, "0");
    const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yr}-${mon}-${day}`;
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function matchCategory(raw) {
  const str = String(raw || "").trim();
  if (!str) return "Miscellaneous";
  const lower = str.toLowerCase();
  const exact = EXPENSE_CATEGORIES.find((c) => c.name.toLowerCase() === lower);
  if (exact) return exact.name;
  if (/salary|stipend|payroll|wages|staff/i.test(lower)) return "Salaries & Stipends";
  if (/rent|lease|office space/i.test(lower)) return "Office Rent & Lease";
  if (/electric|eb|power|internet|wifi|broadband|water/i.test(lower)) return "Electricity & Internet";
  if (/software|cloud|aws|vercel|domain|hosting|saas|subscription/i.test(lower)) return "Software & Cloud";
  if (/market|ad|meta|google ads|promo|seo/i.test(lower)) return "Marketing & Ads";
  if (/laptop|pc|hardware|monitor|printer|desk|chair|equipment/i.test(lower)) return "Hardware & Equipment";
  if (/travel|fuel|petrol|cab|auto|flight|train|conveyance/i.test(lower)) return "Travel & Conveyance";
  if (/food|tea|coffee|snack|lunch|pantry|water can/i.test(lower)) return "Food & Pantry";
  if (/repair|maint|clean|service/i.test(lower)) return "Maintenance & Repairs";
  if (/vendor|freelance|consult|payout/i.test(lower)) return "Vendor & Freelancer Payouts";
  if (/tax|gst|tds|audit|ca|compliance|legal/i.test(lower)) return "Taxes & Compliance";
  return str.slice(0, 80);
}

function matchPaymentMode(raw) {
  const lower = String(raw || "").trim().toLowerCase();
  if (!lower) return "UPI";
  if (/upi|gpay|phonepe|paytm/i.test(lower)) return "UPI";
  if (/bank|neft|imps|rtgs|transfer|netbank/i.test(lower)) return "Bank Transfer";
  if (/cash/i.test(lower)) return "Cash";
  if (/card|credit|debit|visa|master/i.test(lower)) return "Credit/Debit Card";
  if (/cheque|check/i.test(lower)) return "Cheque";
  return String(raw).trim().slice(0, 50);
}

function pickColumn(rowObj, aliases) {
  const keys = Object.keys(rowObj);
  for (const alias of aliases) {
    const found = keys.find((k) => k.trim().toLowerCase() === alias);
    if (found !== undefined && rowObj[found] !== undefined && rowObj[found] !== "") {
      return rowObj[found];
    }
  }
  for (const alias of aliases) {
    const found = keys.find((k) => k.trim().toLowerCase().includes(alias));
    if (found !== undefined && rowObj[found] !== undefined && rowObj[found] !== "") {
      return rowObj[found];
    }
  }
  return "";
}

export default function AdminFinanceManager({
  expenses = [],
  onAddExpense,
  onUpdateExpense,
  onImportExpenses,
  onDeleteExpense,
  onLockFinance,
  onChangeFinanceLock,
  deletingId = "",
}) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const currentMonthIso = todayIso.slice(0, 7);

  const [selectedMonth, setSelectedMonth] = useState(currentMonthIso);
  const [showAllMonths, setShowAllMonths] = useState(false);

  // Add / Edit form state
  const [editingId, setEditingId] = useState("");
  const [date, setDate] = useState(todayIso);
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0].name);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [paymentMode, setPaymentMode] = useState("UPI");
  const [vendor, setVendor] = useState("");
  const [notes, setNotes] = useState("");

  // Filters
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [modeFilter, setModeFilter] = useState("ALL");
  const [search, setSearch] = useState("");

  // Status & Excel import state
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const { spreadsheetBusy, runSpreadsheet } = useSpreadsheetAction(setErrorMsg);
  const [importPreview, setImportPreview] = useState(null);
  const [importing, setImporting] = useState(false);
  const [showLockModal, setShowLockModal] = useState(false);
  const [curPass, setCurPass] = useState("");
  const [newPass, setNewPass] = useState("");
  const [savingLock, setSavingLock] = useState(false);
  const fileInputRef = useRef(null);
  const formSectionRef = useRef(null);

  const resetForm = () => {
    setEditingId("");
    setDate(todayIso);
    setCategory(EXPENSE_CATEGORIES[0].name);
    setTitle("");
    setAmount("");
    setPaymentMode("UPI");
    setVendor("");
    setNotes("");
  };

  // All available months sorted descending
  const availableMonths = useMemo(() => {
    const set = new Set([currentMonthIso]);
    (expenses || []).forEach((e) => {
      const m = e.month || String(e.date || "").slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m)) set.add(m);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [expenses, currentMonthIso]);

  // Expenses scoped to selectedMonth (or all months)
  const monthScopedExpenses = useMemo(() => {
    if (showAllMonths) return expenses || [];
    return (expenses || []).filter(
      (e) => (e.month || String(e.date || "").slice(0, 7)) === selectedMonth
    );
  }, [expenses, selectedMonth, showAllMonths]);

  // Previous month comparison
  const prevMonthStats = useMemo(() => {
    if (showAllMonths) return null;
    const prevYm = getPrevMonth(selectedMonth);
    const prevRows = (expenses || []).filter(
      (e) => (e.month || String(e.date || "").slice(0, 7)) === prevYm
    );
    const prevTotal = prevRows.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    return { prevYm, prevTotal };
  }, [expenses, selectedMonth, showAllMonths]);

  // KPI calculations
  const stats = useMemo(() => {
    const scopedTotal = monthScopedExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const allTimeTotal = (expenses || []).reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const count = monthScopedExpenses.length;
    const avg = count > 0 ? scopedTotal / count : 0;
    const maxEntry = monthScopedExpenses.reduce(
      (best, e) => ((Number(e.amount) || 0) > (Number(best?.amount) || 0) ? e : best),
      null
    );

    const catMap = {};
    const modeMap = {};
    monthScopedExpenses.forEach((e) => {
      const c = e.category || "Miscellaneous";
      const m = e.paymentMode || "UPI";
      catMap[c] = (catMap[c] || 0) + (Number(e.amount) || 0);
      modeMap[m] = (modeMap[m] || 0) + (Number(e.amount) || 0);
    });

    const categories = Object.entries(catMap)
      .map(([name, total]) => ({
        name,
        total,
        pct: scopedTotal > 0 ? Math.round((total / scopedTotal) * 100) : 0,
        meta: CATEGORY_META[name] || CATEGORY_META.Miscellaneous,
      }))
      .sort((a, b) => b.total - a.total);

    const modes = Object.entries(modeMap)
      .map(([name, total]) => ({
        name,
        total,
        pct: scopedTotal > 0 ? Math.round((total / scopedTotal) * 100) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    let deltaPct = null;
    if (prevMonthStats && prevMonthStats.prevTotal > 0) {
      deltaPct = Math.round(((scopedTotal - prevMonthStats.prevTotal) / prevMonthStats.prevTotal) * 100);
    }

    return {
      scopedTotal,
      allTimeTotal,
      count,
      avg,
      maxEntry,
      topCategory: categories[0] || null,
      categories,
      modes,
      deltaPct,
    };
  }, [monthScopedExpenses, expenses, prevMonthStats]);

  // Last 8 months trend
  const monthlyTrend = useMemo(() => {
    const map = {};
    (expenses || []).forEach((e) => {
      const m = e.month || String(e.date || "").slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m)) {
        map[m] = (map[m] || 0) + (Number(e.amount) || 0);
      }
    });
    // Ensure at least last 6 months around selectedMonth are represented
    const base = /^\d{4}-\d{2}$/.test(selectedMonth) ? selectedMonth : currentMonthIso;
    const [by, bm] = base.split("-").map(Number);
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(by, bm - 1 - i, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      if (!(ym in map)) map[ym] = 0;
    }
    const sorted = Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-8);
    const maxVal = Math.max(1, ...sorted.map(([, v]) => v));
    return sorted.map(([ym, total]) => ({
      ym,
      label: formatMonthLabel(ym),
      total,
      heightPct: Math.max(total > 0 ? 8 : 2, Math.round((total / maxVal) * 100)),
    }));
  }, [expenses, selectedMonth, currentMonthIso]);

  // Table filtered rows
  const filteredRows = useMemo(() => {
    return monthScopedExpenses.filter((e) => {
      if (categoryFilter !== "ALL" && e.category !== categoryFilter) return false;
      if (modeFilter !== "ALL" && e.paymentMode !== modeFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        (e.title && e.title.toLowerCase().includes(q)) ||
        (e.category && e.category.toLowerCase().includes(q)) ||
        (e.vendor && e.vendor.toLowerCase().includes(q)) ||
        (e.notes && e.notes.toLowerCase().includes(q))
      );
    });
  }, [monthScopedExpenses, categoryFilter, modeFilter, search]);

  const filteredTotal = useMemo(
    () => filteredRows.reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
    [filteredRows]
  );
  const ledgerPage = useTablePage(filteredRows, JSON.stringify([selectedMonth, showAllMonths, categoryFilter, modeFilter, search]));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");

    const numAmt = Number(String(amount).replace(/[₹,\s]/g, ""));
    if (!title.trim()) {
      setErrorMsg("Please enter an expense title / description.");
      return;
    }
    if (!Number.isFinite(numAmt) || numAmt <= 0) {
      setErrorMsg("Please enter a valid expense amount greater than 0.");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        date,
        category,
        title: title.trim(),
        amount: numAmt,
        paymentMode,
        vendor: vendor.trim(),
        notes: notes.trim(),
      };

      if (editingId) {
        await onUpdateExpense(editingId, payload);
        setSuccessMsg(`Updated expense "${payload.title}" (${formatINR(numAmt)}).`);
      } else {
        await onAddExpense(payload);
        setSuccessMsg(`Added expense "${payload.title}" (${formatINR(numAmt)}).`);
        // Auto-switch dashboard to the added expense's month if not viewing all
        const addedMonth = String(date || "").slice(0, 7);
        if (!showAllMonths && /^\d{4}-\d{2}$/.test(addedMonth)) {
          setSelectedMonth(addedMonth);
        }
      }
      resetForm();
    } catch (err) {
      setErrorMsg(err.message || "Failed to save expense.");
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (row) => {
    setEditingId(row.id);
    setDate(row.date || todayIso);
    setCategory(row.category || EXPENSE_CATEGORIES[0].name);
    setTitle(row.title || "");
    setAmount(String(row.amount || ""));
    setPaymentMode(row.paymentMode || "UPI");
    setVendor(row.vendor || "");
    setNotes(row.notes || "");
    setErrorMsg("");
    setSuccessMsg("");
    formSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Excel / CSV File Parser
  const handleExcelFile = async (file) => {
    if (!file) return;
    setErrorMsg("");
    setSuccessMsg("");
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg("Excel/CSV file is too large (max 5 MB).");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    await runSpreadsheet(async (XLSX) => {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array", cellDates: true });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) {
        setErrorMsg("The uploaded Excel file has no sheets.");
        return;
      }
      const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: "" });
      if (!rawRows.length) {
        setErrorMsg("No data rows found in the uploaded sheet.");
        return;
      }

      const validRows = [];
      let skipped = 0;

      rawRows.forEach((r) => {
        const rawTitle = pickColumn(r, [
          "title",
          "description",
          "particulars",
          "item",
          "expense",
          "details",
          "name",
        ]);
        const rawAmount = pickColumn(r, ["amount", "cost", "price", "total", "rs", "inr", "value"]);
        const cleanAmt = Number(String(rawAmount ?? "").replace(/[₹,\s]/g, ""));

        if (!String(rawTitle || "").trim() || !Number.isFinite(cleanAmt) || cleanAmt <= 0) {
          skipped += 1;
          return;
        }

        const rawDate = pickColumn(r, ["date", "expense date", "txn date", "day"]);
        const rawCat = pickColumn(r, ["category", "type", "group", "head"]);
        const rawMode = pickColumn(r, ["payment mode", "mode", "payment", "method", "paid via"]);
        const rawVendor = pickColumn(r, ["vendor", "paid to", "paid by", "payee", "staff", "party"]);
        const rawNotes = pickColumn(r, ["notes", "remarks", "comment", "ref", "invoice"]);

        validRows.push({
          date: parseFlexibleDate(rawDate),
          category: matchCategory(rawCat),
          title: String(rawTitle).trim().slice(0, 160),
          amount: Math.round(cleanAmt * 100) / 100,
          paymentMode: matchPaymentMode(rawMode),
          vendor: String(rawVendor || "").trim().slice(0, 120),
          notes: String(rawNotes || "").trim().slice(0, 400),
        });
      });

      if (!validRows.length) {
        setErrorMsg(
          "Could not find valid Title & Amount columns. Please use our Sample Excel template or ensure columns include Date, Category, Title, and Amount."
        );
        return;
      }

      const totalImportAmount = validRows.reduce((s, r) => s + r.amount, 0);
      setImportPreview({
        fileName: file.name,
        rows: validRows,
        skipped,
        totalAmount: totalImportAmount,
      });
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const confirmImport = async () => {
    if (!importPreview?.rows?.length) return;
    setImporting(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await onImportExpenses(importPreview.rows);
      setSuccessMsg(
        `Successfully imported ${res?.importedCount ?? importPreview.rows.length} old expense records (${formatINR(
          importPreview.totalAmount
        )}) from ${importPreview.fileName}!`
      );
      setImportPreview(null);
      setShowAllMonths(true);
    } catch (err) {
      setErrorMsg(err.message || "Failed to import Excel records.");
    } finally {
      setImporting(false);
    }
  };

  const downloadSampleTemplate = () => runSpreadsheet((XLSX) => {
    const sample = [
      {
        Date: todayIso,
        Category: "Office Rent & Lease",
        Title: "Coimbatore Office Monthly Rent",
        Amount: 18000,
        "Payment Mode": "Bank Transfer",
        "Vendor / Paid To": "Building Owner",
        Notes: "Monthly office lease",
      },
      {
        Date: todayIso,
        Category: "Salaries & Stipends",
        Title: "Developer Salary",
        Amount: 25000,
        "Payment Mode": "Bank Transfer",
        "Vendor / Paid To": "Arun Kumar",
        Notes: "Monthly payroll",
      },
      {
        Date: todayIso,
        Category: "Electricity & Internet",
        Title: "Airtel Fiber & EB Bill",
        Amount: 3200,
        "Payment Mode": "UPI",
        "Vendor / Paid To": "Airtel / TANGEDCO",
        Notes: "Office utilities",
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Expenses_Template");
    XLSX.writeFile(wb, "TCT_Expenses_Import_Template.xlsx");
  });

  const exportCurrentReport = () => runSpreadsheet((XLSX) => {
    if (!filteredRows.length) {
      setErrorMsg("No expenses in the current view to export.");
      return;
    }
    const data = filteredRows.map((r) => ({
      Date: r.date,
      Month: r.month || String(r.date || "").slice(0, 7),
      Category: r.category,
      Title: r.title,
      "Amount (INR)": Number(r.amount) || 0,
      "Payment Mode": r.paymentMode,
      "Vendor / Paid To": r.vendor || "",
      Notes: r.notes || "",
      Source: r.source === "excel-import" ? "Excel Import" : "Manual",
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Company_Expenses");
    const suffix = showAllMonths ? "All_Months" : selectedMonth;
    XLSX.writeFile(wb, `TCT_Finance_Report_${suffix}.xlsx`);
  });

  return (
    <div className="finance-wrap">
      {/* Header + Month Selector + Quick Actions */}
      <div className="admin-offer-card">
        <div className="admin-gallery-header-row" style={{ marginBottom: 18 }}>
          <div>
            <h3>
              <i className="bi bi-wallet2 text-primary"></i> Finance &amp; Company Expense Hub
            </h3>
            <p>
              Track every company expense A-to-Z, monitor monthly totals &amp; category analytics, and bulk-import historical Excel/CSV sheets.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={downloadSampleTemplate}
              disabled={spreadsheetBusy}
              title="Download Sample Excel Template"
            >
              <i className="bi bi-file-earmark-spreadsheet me-1"></i> Sample Excel
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={spreadsheetBusy}
            >
              <i className="bi bi-upload me-1"></i> Upload Old Excel / CSV
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={exportCurrentReport}
              disabled={spreadsheetBusy}
            >
              <i className="bi bi-download me-1"></i> {spreadsheetBusy ? "Preparing spreadsheet…" : "Export Excel"}
            </button>
            {onChangeFinanceLock && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setShowLockModal((v) => !v)}
                title="Change Finance Lock Passcode"
              >
                <i className="bi bi-key-fill me-1"></i> Change Lock
              </button>
            )}
            {onLockFinance && (
              <button
                type="button"
                className="btn btn-outline btn-sm text-danger"
                onClick={onLockFinance}
                title="Lock Finance Vault"
              >
                <i className="bi bi-lock-fill me-1"></i> Lock Finance
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              style={{ display: "none" }}
              onChange={(e) => handleExcelFile(e.target.files?.[0])}
            />
          </div>
        </div>

        {/* Month Filter Bar */}
        <div className="finance-month-bar">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ fontSize: "13px", fontWeight: 700, color: "#0f172a" }}>
              <i className="bi bi-calendar3 text-primary me-1"></i> Viewing Period:
            </span>
            <input
              type="month"
              className="form-control form-control-sm"
              style={{ width: 165 }}
              value={selectedMonth}
              disabled={showAllMonths}
              onChange={(e) => {
                setShowAllMonths(false);
                if (e.target.value) setSelectedMonth(e.target.value);
              }}
            />
            <button
              type="button"
              className={`admin-preset-pill ${showAllMonths ? "active" : ""}`}
              onClick={() => setShowAllMonths((v) => !v)}
            >
              {showAllMonths ? "✓ Showing All Months" : "Show All Months"}
            </button>
          </div>

          <div className="admin-preset-pills" style={{ marginTop: 0 }}>
            {availableMonths.slice(0, 6).map((ym) => (
              <button
                key={ym}
                type="button"
                className={`admin-preset-pill ${!showAllMonths && selectedMonth === ym ? "active" : ""}`}
                onClick={() => {
                  setShowAllMonths(false);
                  setSelectedMonth(ym);
                }}
              >
                {formatMonthLabel(ym)}
              </button>
            ))}
          </div>
        </div>

        {successMsg && (
          <div className="banner ok" style={{ marginTop: 16, marginBottom: 0 }}>
            <i className="bi bi-check-circle-fill me-2"></i> {successMsg}
          </div>
        )}
        {errorMsg && (
          <div className="banner warn" style={{ marginTop: 16, marginBottom: 0 }}>
            <i className="bi bi-exclamation-triangle-fill me-2"></i> {errorMsg}
          </div>
        )}
      </div>

      {/* Change Finance Lock Passcode Panel */}
      {showLockModal && onChangeFinanceLock && (
        <div className="admin-offer-card" style={{ borderColor: "#cbd5e1", background: "#f8fafc" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h4 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: "#0f172a" }}>
              <i className="bi bi-shield-lock-fill text-primary me-2"></i>Change Finance Lock Passcode
            </h4>
            <button type="button" className="btn-close" onClick={() => setShowLockModal(false)} aria-label="Close" />
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setErrorMsg("");
              setSuccessMsg("");
              setSavingLock(true);
              try {
                const res = await onChangeFinanceLock({ currentPasscode: curPass, newPasscode: newPass });
                setSuccessMsg(res?.message || "Finance lock passcode updated!");
                setCurPass("");
                setNewPass("");
                setShowLockModal(false);
              } catch (err) {
                setErrorMsg(err.message || "Failed to update passcode.");
              } finally {
                setSavingLock(false);
              }
            }}
            style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}
          >
            <div style={{ flex: "1 1 200px" }}>
              <label className="form-label" style={{ fontSize: "12.5px", fontWeight: 600 }}>Current Passcode</label>
              <input
                type="password"
                className="form-control form-control-sm"
                value={curPass}
                onChange={(e) => setCurPass(e.target.value)}
                required
              />
            </div>
            <div style={{ flex: "1 1 200px" }}>
              <label className="form-label" style={{ fontSize: "12.5px", fontWeight: 600 }}>New Passcode (min 4 chars)</label>
              <input
                type="password"
                className="form-control form-control-sm"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                minLength={4}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingLock}>
              {savingLock ? "Updating..." : "Update Passcode"}
            </button>
          </form>
        </div>
      )}

      {/* Excel Import Preview Modal/Panel */}
      {importPreview && (
        <div className="admin-offer-card" style={{ borderColor: "#93c5fd", background: "#f8fbff" }}>
          <div className="admin-gallery-header-row" style={{ marginBottom: 12 }}>
            <div>
              <h4 style={{ margin: 0, fontSize: "1.05rem", fontWeight: 700, color: "#0f172a" }}>
                <i className="bi bi-file-earmark-excel-fill text-success me-2"></i>
                Excel Import Preview &mdash; {importPreview.fileName}
              </h4>
              <p style={{ margin: "4px 0 0", fontSize: "13px", color: "#475569" }}>
                Found <strong>{importPreview.rows.length}</strong> valid expense rows totaling{" "}
                <strong>{formatINR(importPreview.totalAmount)}</strong>
                {importPreview.skipped > 0 ? ` (${importPreview.skipped} empty/invalid rows skipped)` : ""}.
              </p>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={importing}
                onClick={confirmImport}
              >
                {importing ? "Importing..." : `Confirm & Import ${importPreview.rows.length} Records`}
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setImportPreview(null)}
              >
                Cancel
              </button>
            </div>
          </div>

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Category</th>
                  <th>Title</th>
                  <th>Mode</th>
                  <th>Vendor</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {importPreview.rows.slice(0, 8).map((r, i) => (
                  <tr key={i}>
                    <td className="admin-date">{r.date}</td>
                    <td>{r.category}</td>
                    <td><strong>{r.title}</strong></td>
                    <td>{r.paymentMode}</td>
                    <td>{r.vendor || "—"}</td>
                    <td><strong>{formatINR(r.amount)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {importPreview.rows.length > 8 && (
              <div style={{ padding: "8px 12px", fontSize: "12px", color: "#64748b" }}>
                …and {importPreview.rows.length - 8} more rows ready to import.
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4 Executive KPI Cards */}
      <div className="finance-kpi-grid">
        <div className="finance-kpi-card primary">
          <div className="finance-kpi-head">
            <span>{showAllMonths ? "Total Recorded Spend" : `${formatMonthLabel(selectedMonth)} Spend`}</span>
            <i className="bi bi-cash-stack"></i>
          </div>
          <div className="finance-kpi-val">{formatINR(stats.scopedTotal)}</div>
          <div className="finance-kpi-sub">
            <span>{stats.count} {stats.count === 1 ? "entry" : "entries"}</span>
            {stats.deltaPct !== null && (
              <span className={`finance-delta ${stats.deltaPct > 0 ? "up" : "down"}`}>
                {stats.deltaPct > 0 ? `↑ ${stats.deltaPct}%` : `↓ ${Math.abs(stats.deltaPct)}%`} vs prev month
              </span>
            )}
          </div>
        </div>

        <div className="finance-kpi-card">
          <div className="finance-kpi-head">
            <span>All-Time Company Total</span>
            <i className="bi bi-graph-up-arrow"></i>
          </div>
          <div className="finance-kpi-val">{formatINR(stats.allTimeTotal)}</div>
          <div className="finance-kpi-sub">
            <span>{(expenses || []).length} total records</span>
            <span>{availableMonths.length} active {availableMonths.length === 1 ? "month" : "months"}</span>
          </div>
        </div>

        <div className="finance-kpi-card">
          <div className="finance-kpi-head">
            <span>Top Expense Category</span>
            <i className="bi bi-pie-chart-fill"></i>
          </div>
          <div className="finance-kpi-val" style={{ fontSize: "1.2rem" }}>
            {stats.topCategory ? stats.topCategory.name : "No data"}
          </div>
          <div className="finance-kpi-sub">
            {stats.topCategory ? (
              <>
                <strong>{formatINR(stats.topCategory.total)}</strong>
                <span>{stats.topCategory.pct}% of period</span>
              </>
            ) : (
              <span>Add expenses to analyze</span>
            )}
          </div>
        </div>

        <div className="finance-kpi-card">
          <div className="finance-kpi-head">
            <span>Avg &amp; Highest Expense</span>
            <i className="bi bi-calculator-fill"></i>
          </div>
          <div className="finance-kpi-val" style={{ fontSize: "1.35rem" }}>
            {formatINR(stats.avg)}
          </div>
          <div className="finance-kpi-sub">
            <span>
              Max: {stats.maxEntry ? formatINR(stats.maxEntry.amount) : "—"}
            </span>
            {stats.maxEntry && <span title={stats.maxEntry.title}>{stats.maxEntry.title.slice(0, 22)}</span>}
          </div>
        </div>
      </div>

      {/* Analytics Row: Monthly Trend Chart + Category Breakdown */}
      <div className="finance-charts-grid">
        <div className="admin-offer-card" style={{ padding: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
            <div>
              <h4 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: "#0f172a" }}>
                <i className="bi bi-bar-chart-fill text-primary me-2"></i>Monthly Expense Trend
              </h4>
              <small className="text-muted">Click any month bar to inspect that month</small>
            </div>
          </div>

          <div className="finance-bar-chart">
            {monthlyTrend.map((b) => {
              const isSelected = !showAllMonths && b.ym === selectedMonth;
              return (
                <button
                  key={b.ym}
                  type="button"
                  className={`finance-bar-col ${isSelected ? "active" : ""}`}
                  onClick={() => {
                    setShowAllMonths(false);
                    setSelectedMonth(b.ym);
                  }}
                  title={`${b.label}: ${formatINR(b.total)}`}
                >
                  <span className="finance-bar-amt">{b.total > 0 ? formatINR(b.total) : "₹0"}</span>
                  <div className="finance-bar-track">
                    <div className="finance-bar-fill" style={{ height: `${b.heightPct}%` }} />
                  </div>
                  <span className="finance-bar-lbl">{b.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="admin-offer-card" style={{ padding: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <h4 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: "#0f172a" }}>
              <i className="bi bi-tags-fill text-primary me-2"></i>Category Breakdown
            </h4>
            {categoryFilter !== "ALL" && (
              <button
                type="button"
                className="link-btn"
                style={{ fontSize: "12px", padding: 0 }}
                onClick={() => setCategoryFilter("ALL")}
              >
                Clear filter
              </button>
            )}
          </div>

          {!stats.categories.length ? (
            <div className="admin-empty" style={{ padding: "24px 12px" }}>
              <i className="bi bi-pie-chart"></i> No expenses recorded for this period yet.
            </div>
          ) : (
            <div className="finance-cat-list">
              {stats.categories.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  className={`finance-cat-item ${categoryFilter === c.name ? "active" : ""}`}
                  onClick={() => setCategoryFilter(categoryFilter === c.name ? "ALL" : c.name)}
                >
                  <div className="finance-cat-top">
                    <span>
                      <i className={`bi ${c.meta.icon} me-2`} style={{ color: c.meta.color }}></i>
                      <strong>{c.name}</strong>
                    </span>
                    <span>
                      <strong>{formatINR(c.total)}</strong>{" "}
                      <span className="text-muted">({c.pct}%)</span>
                    </span>
                  </div>
                  <div className="finance-cat-track">
                    <div
                      className="finance-cat-fill"
                      style={{ width: `${c.pct}%`, background: c.meta.color }}
                    />
                  </div>
                </button>
              ))}
            </div>
          )}

          {stats.modes.length > 0 && (
            <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px dashed #e2e8f0" }}>
              <div style={{ fontSize: "11.5px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", marginBottom: 8 }}>
                By Payment Mode
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {stats.modes.map((m) => (
                  <button
                    key={m.name}
                    type="button"
                    className={`admin-preset-pill ${modeFilter === m.name ? "active" : ""}`}
                    onClick={() => setModeFilter(modeFilter === m.name ? "ALL" : m.name)}
                  >
                    {m.name}: <strong>{formatINR(m.total)}</strong>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Add / Edit Expense Form + Ledger Table */}
      <div className="admin-offer-card" ref={formSectionRef}>
        <div className="admin-gallery-header-row" style={{ marginBottom: 16 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 700, color: "#0f172a" }}>
              <i className={`bi ${editingId ? "bi-pencil-square" : "bi-plus-circle-fill"} text-primary me-2`}></i>
              {editingId ? "Edit Expense Record" : "Add New Company Expense"}
            </h3>
            <p style={{ margin: "2px 0 0", fontSize: "13px" }}>
              Log salaries, rent, bills, software subscriptions, marketing, vendor payouts, or any daily spend.
            </p>
          </div>
          {editingId && (
            <button type="button" className="btn btn-outline btn-sm" onClick={resetForm}>
              Cancel Edit
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="finance-form-grid">
          <div>
            <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
              Date <span className="text-danger">*</span>
            </label>
            <input
              type="date"
              className="form-control"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
              Category <span className="text-danger">*</span>
            </label>
            <select
              className="form-control"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
              Expense Title / Particular <span className="text-danger">*</span>
            </label>
            <input
              type="text"
              className="form-control"
              placeholder="e.g. Office Rent, Staff Salary, AWS Bill"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
              Amount (₹) <span className="text-danger">*</span>
            </label>
            <input
              type="number"
              step="0.01"
              min="1"
              className="form-control"
              placeholder="e.g. 15000"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
              Payment Mode
            </label>
            <select
              className="form-control"
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value)}
            >
              {PAYMENT_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
              Vendor / Paid To
            </label>
            <input
              type="text"
              className="form-control"
              placeholder="e.g. Landlord, Staff Name, Amazon"
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
            />
          </div>

          <div style={{ gridColumn: "1 / -1", display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 280px" }}>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Notes / Invoice Ref (Optional)
              </label>
              <input
                type="text"
                className="form-control"
                placeholder="Bill number, UPI ref, or remarks..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={submitting} style={{ minWidth: 190, padding: "10px 18px" }}>
              {submitting ? (
                "Saving..."
              ) : editingId ? (
                <>
                  <i className="bi bi-check2-circle me-1"></i> Update Expense
                </>
              ) : (
                <>
                  <i className="bi bi-plus-lg me-1"></i> Add Expense
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Expense Ledger Table */}
      <div className="admin-offer-card">
        <div className="admin-gallery-toolbar" style={{ marginBottom: 16 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 700, color: "#0f172a" }}>
              <i className="bi bi-table text-primary me-2"></i>Expense Ledger (
              {showAllMonths ? "All Months" : formatMonthLabel(selectedMonth)})
            </h3>
            <span style={{ fontSize: "13px", color: "#64748b" }}>
              <strong>{filteredRows.length}</strong> matching entries &middot; Filtered Total:{" "}
              <strong style={{ color: "#0f172a" }}>{formatINR(filteredTotal)}</strong>
            </span>
          </div>

          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <select
              className="form-control form-control-sm"
              style={{ width: 170 }}
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="ALL">All Categories</option>
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              className="form-control form-control-sm"
              style={{ width: 145 }}
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value)}
            >
              <option value="ALL">All Modes</option>
              {PAYMENT_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <div style={{ position: "relative" }}>
              <i
                className="bi bi-search"
                style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "#94a3b8" }}
              ></i>
              <input
                type="text"
                className="form-control form-control-sm"
                placeholder="Search title, vendor..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ paddingLeft: 34, width: 200 }}
              />
            </div>
          </div>
        </div>

        {!filteredRows.length ? (
          <div className="admin-empty">
            <i className="bi bi-wallet2"></i> No expenses found for this period. Add an expense above or upload your old Excel sheet!
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Category</th>
                  <th>Title &amp; Notes</th>
                  <th>Vendor / Paid To</th>
                  <th>Mode</th>
                  <th>Amount</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {ledgerPage.rows.map((r) => {
                  const meta = CATEGORY_META[r.category] || CATEGORY_META.Miscellaneous;
                  return (
                    <tr key={r.id}>
                      <td className="admin-date">{r.date}</td>
                      <td>
                        <span
                          className="badge rounded-pill fw-semibold px-2 py-1"
                          style={{
                            background: `${meta.color}18`,
                            color: meta.color,
                            fontSize: "11.5px",
                          }}
                        >
                          <i className={`bi ${meta.icon} me-1`}></i>
                          {r.category}
                        </span>
                      </td>
                      <td>
                        <strong>{r.title}</strong>
                        {r.source === "excel-import" && (
                          <span
                            className="badge bg-success-subtle text-success ms-2"
                            style={{ fontSize: "10px" }}
                          >
                            Excel
                          </span>
                        )}
                        {r.notes && (
                          <p className="admin-note" style={{ margin: "2px 0 0" }}>
                            {r.notes}
                          </p>
                        )}
                      </td>
                      <td>{r.vendor || "—"}</td>
                      <td>
                        <span className="admin-note">{r.paymentMode || "UPI"}</span>
                      </td>
                      <td>
                        <strong style={{ color: "#0f172a", fontSize: "14px" }}>
                          {formatINR(r.amount)}
                        </strong>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{ padding: "4px 8px", fontSize: "12px" }}
                            onClick={() => startEdit(r)}
                            title="Edit Expense"
                          >
                            <i className="bi bi-pencil"></i>
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm text-danger"
                            style={{ padding: "4px 8px", fontSize: "12px" }}
                            disabled={deletingId === r.id}
                            onClick={() => onDeleteExpense(r.id)}
                            title="Delete Expense"
                          >
                            <i className="bi bi-trash3"></i>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <AdminTablePagination {...ledgerPage} />
          </div>
        )}
      </div>
    </div>
  );
}
