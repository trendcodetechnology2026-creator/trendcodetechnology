import { useEffect, useMemo, useState } from "react";
import { postAdminAttendancePermission, postAdminSendAbsenteesMail } from "../api.js";
import AdminTablePagination, { useTablePage } from "./AdminTablePagination.jsx";
import { buildAttendanceIndex } from "./adminAttendanceData.js";
import useSpreadsheetAction from "./useSpreadsheetAction.js";

const STATUS_OPTIONS = [
  { id: "present", label: "Present", short: "P", color: "#16a34a", bg: "#dcfce7" },
  { id: "late", label: "Delay", short: "D", color: "#d97706", bg: "#fef3c7" },
  { id: "permission", label: "Permission", short: "PM", color: "#7c3aed", bg: "#ede9fe" },
  { id: "unofficial-leave", label: "Unofficial Leave", short: "UL", color: "#dc2626", bg: "#fee2e2" },
  { id: "wfh", label: "WFH", short: "W", color: "#0284c7", bg: "#e0f2fe" },
  { id: "half-day", label: "Half Day", short: "HD", color: "#7c3aed", bg: "#ede9fe" },
  { id: "leave", label: "Leave", short: "LV", color: "#475569", bg: "#f1f5f9" },
  { id: "absent", label: "Absent", short: "A", color: "#dc2626", bg: "#fee2e2" },
];

const STATUS_MAP = Object.fromEntries(STATUS_OPTIONS.map((s) => [s.id, s]));
const EMPTY_RECORDS = [];
const istTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true,
});

function AttendanceClock() {
  const [time, setTime] = useState(() => istTimeFormatter.format(new Date()).toUpperCase());
  useEffect(() => {
    const id = setInterval(() => setTime(istTimeFormatter.format(new Date()).toUpperCase()), 1000);
    return () => clearInterval(id);
  }, []);
  return <strong style={{ fontVariantNumeric: "tabular-nums" }}><i className="bi bi-clock me-1"></i> IST: {time}</strong>;
}

function getInitials(name) {
  const parts = String(name || "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || "").join("") || "?";
}

function compressImageBlobToDataUrl(blob, maxSize = 220) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || maxSize) * scale));
        const h = Math.max(1, Math.round((img.height || maxSize) * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.84);
        resolve(dataUrl);
      } catch {
        resolve("");
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve("");
    };
    img.src = url;
  });
}

async function extractExcelEmbeddedImagesBySheet(XLSX, arrayBuffer) {
  const bySheet = new Map();
  try {
    const CFB = XLSX?.CFB || XLSX?.default?.CFB;
    if (!CFB?.read || !CFB?.find) return bySheet;
    const cfb = CFB.read(new Uint8Array(arrayBuffer), { type: "array" });
    const paths = cfb.FullPaths || [];
    const decoder = new TextDecoder("utf-8");
    const parser = new DOMParser();

    const findEntryBySuffix = (suffix) => {
      const clean = suffix.replace(/^\/+/, "").toLowerCase();
      const match = paths.find((p) => p.toLowerCase().endsWith(clean));
      return match ? { path: match, entry: CFB.find(cfb, match) } : null;
    };

    const parseDrawing = async (dPath) => {
      const rowMap = new Map();
      const drawingEntry = CFB.find(cfb, dPath);
      if (!drawingEntry?.content) return rowMap;
      const dFileName = dPath.split("/").pop();
      const relPath = dPath.replace(dFileName, `_rels/${dFileName}.rels`);
      const relEntry = CFB.find(cfb, relPath);
      if (!relEntry?.content) return rowMap;

      const relDoc = parser.parseFromString(decoder.decode(relEntry.content), "text/xml");
      const rIdToMedia = new Map();
      Array.from(relDoc.getElementsByTagName("Relationship")).forEach((rel) => {
        const id = rel.getAttribute("Id");
        const target = rel.getAttribute("Target") || "";
        if (!id || !target) return;
        const cleanTarget = target.replace(/^\.\.\//, "xl/").replace(/^\/+/, "");
        const found = findEntryBySuffix(cleanTarget);
        if (found) rIdToMedia.set(id, found.path);
      });

      const drawDoc = parser.parseFromString(decoder.decode(drawingEntry.content), "text/xml");
      const anchors = [
        ...Array.from(drawDoc.getElementsByTagNameNS("*", "twoCellAnchor")),
        ...Array.from(drawDoc.getElementsByTagNameNS("*", "oneCellAnchor")),
      ];

      for (const anchor of anchors) {
        const fromEl = anchor.getElementsByTagNameNS("*", "from")[0];
        const rowEl = fromEl?.getElementsByTagNameNS("*", "row")[0];
        const blipEl = anchor.getElementsByTagNameNS("*", "blip")[0];
        if (!rowEl || !blipEl) continue;

        const excelRow = Number(rowEl.textContent?.trim());
        if (!Number.isFinite(excelRow) || excelRow < 0) continue;

        const rId =
          blipEl.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "embed") ||
          blipEl.getAttribute("r:embed");
        const mediaPath = rIdToMedia.get(rId);
        if (!mediaPath) continue;

        const mediaEntry = CFB.find(cfb, mediaPath);
        if (!mediaEntry?.content) continue;
        const ext = mediaPath.split(".").pop()?.toLowerCase() || "png";
        const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
        const dataUrl = await compressImageBlobToDataUrl(new Blob([mediaEntry.content], { type: mime }));
        if (dataUrl && !rowMap.has(excelRow)) {
          rowMap.set(excelRow, dataUrl);
        }
      }
      return rowMap;
    };

    // Map workbook sheets -> worksheet XML -> drawing XML
    const wbXml = findEntryBySuffix("xl/workbook.xml")?.entry;
    const wbRelsXml = findEntryBySuffix("xl/_rels/workbook.xml.rels")?.entry;
    if (wbXml?.content && wbRelsXml?.content) {
      const wbDoc = parser.parseFromString(decoder.decode(wbXml.content), "text/xml");
      const wbRelsDoc = parser.parseFromString(decoder.decode(wbRelsXml.content), "text/xml");
      const wbRelMap = new Map();
      Array.from(wbRelsDoc.getElementsByTagName("Relationship")).forEach((rel) => {
        wbRelMap.set(rel.getAttribute("Id"), rel.getAttribute("Target") || "");
      });

      const sheetEls = Array.from(wbDoc.getElementsByTagNameNS("*", "sheet"));
      for (let sIdx = 0; sIdx < sheetEls.length; sIdx += 1) {
        const sEl = sheetEls[sIdx];
        const sheetName = sEl.getAttribute("name") || `Sheet${sIdx + 1}`;
        const rId =
          sEl.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ||
          sEl.getAttribute("r:id");
        const wsTarget = (wbRelMap.get(rId) || `worksheets/sheet${sIdx + 1}.xml`).replace(/^\/+/, "");
        const wsFile = wsTarget.split("/").pop();
        const wsRelFound = findEntryBySuffix(`xl/worksheets/_rels/${wsFile}.rels`);
        if (wsRelFound?.entry?.content) {
          const wsRelDoc = parser.parseFromString(decoder.decode(wsRelFound.entry.content), "text/xml");
          const drawingRel = Array.from(wsRelDoc.getElementsByTagName("Relationship")).find((rel) =>
            (rel.getAttribute("Type") || "").includes("/drawing")
          );
          if (drawingRel) {
            const dTarget = (drawingRel.getAttribute("Target") || "").replace(/^\.\.\//, "xl/").replace(/^\/+/, "");
            const dFound = findEntryBySuffix(dTarget);
            if (dFound?.path) {
              bySheet.set(sheetName, await parseDrawing(dFound.path));
            }
          }
        }
      }
    }
  } catch {
    // Gracefully fall back if drawing XML is absent
  }
  return bySheet;
}

function formatMonthLabel(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || "";
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
  });
}

function attendanceCredit(status) {
  if (status === "present" || status === "late" || status === "wfh") return 1;
  if (status === "half-day") return 0.5;
  return 0;
}

function calcWorkedMinutes(checkIn, checkOut, storedMinutes) {
  if (typeof storedMinutes === "number" && storedMinutes > 0) return storedMinutes;
  const m1 = String(checkIn || "").match(/^(\d{1,2}):(\d{2})$/);
  const m2 = String(checkOut || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m1 || !m2) return 0;
  const inMin = Number(m1[1]) * 60 + Number(m1[2]);
  const outMin = Number(m2[1]) * 60 + Number(m2[2]);
  return outMin > inMin ? outMin - inMin : 0;
}

function formatMinutesLabel(mins) {
  if (!mins || mins <= 0) return "—";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

function formatTime12h(hhmm, fallbackDisplay = "") {
  if (fallbackDisplay) return fallbackDisplay.toUpperCase();
  const m = String(hhmm || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return String(hhmm || "—");
  const h24 = Number(m[1]);
  const mm = m[2];
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${mm} ${period}`;
}

export default function AdminAttendanceManager({
  members = [],
  records = [],
  workReports = [],
  onAddMember,
  onBulkAddMembers,
  onUpdateMember,
  onDeleteMember,
  onMarkAttendance,
  busyMemberId = "",
}) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const currentMonthIso = todayIso.slice(0, 7);

  const [groupFilter, setGroupFilter] = useState("all"); // all | staff | intern
  const [viewMode, setViewMode] = useState("daily"); // daily | monthly
  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [selectedMonth, setSelectedMonth] = useState(currentMonthIso);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [detailMember, setDetailMember] = useState(null);
  const [detailMonth, setDetailMonth] = useState(currentMonthIso);
  const attendanceIndex = useMemo(() => buildAttendanceIndex(records), [records]);
  const dayRecords = attendanceIndex.byDate.get(selectedDate) || EMPTY_RECORDS;

  // Draft map for daily edits: { [memberId]: { status, checkIn, checkOut, note } }
  const [drafts, setDrafts] = useState({});
  const [savingAll, setSavingAll] = useState(false);
  const [savingMemberId, setSavingMemberId] = useState("");

  // Add / Edit Member form
  const [showMemberForm, setShowMemberForm] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState("");
  const [mEmployeeId, setMEmployeeId] = useState("");
  const [mName, setMName] = useState("");
  const [mType, setMType] = useState("staff");
  const [mRole, setMRole] = useState("");
  const [mDepartment, setMDepartment] = useState("");
  const [mPhone, setMPhone] = useState("");
  const [mEmail, setMEmail] = useState("");
  const [mPassword, setMPassword] = useState("");
  const [showMPassword, setShowMPassword] = useState(false);
  const [mShift, setMShift] = useState("10:00 AM – 06:00 PM");
  const [mPhoto, setMPhoto] = useState("");
  const [mDob, setMDob] = useState("");
  const [mBloodGroup, setMBloodGroup] = useState("");
  const [mAddress, setMAddress] = useState("");
  const [savingMember, setSavingMember] = useState(false);

  // Bulk Excel Import state
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkRows, setBulkRows] = useState([]);
  const [bulkFileName, setBulkFileName] = useState("");
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState(null);

  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [sendingAbsenteesMail, setSendingAbsenteesMail] = useState(false);
  const { spreadsheetBusy, runSpreadsheet } = useSpreadsheetAction(setErrorMsg);

  // Sync drafts whenever selectedDate or records change
  useEffect(() => {
    const byMember = {};
    dayRecords.forEach((r) => {
      byMember[r.memberId] = {
        status: r.status || "",
        checkIn: r.checkIn || "",
        checkInDisplay: r.checkInDisplay || "",
        checkOut: r.checkOut || "",
        checkOutDisplay: r.checkOutDisplay || "",
        workedMinutes: calcWorkedMinutes(r.checkIn, r.checkOut, r.workedMinutes),
        note: r.note || "",
        markedBy: r.markedBy || "",
        autoMarked: Boolean(r.autoMarked),
        autoLogout: Boolean(r.autoLogout),
        missedLogout: Boolean(r.missedLogout),
        isEarlyLogout: Boolean(r.isEarlyLogout),
        isDelay: Boolean(r.isDelay || r.status === "late"),
        permissionStatus: r.permissionStatus || "",
        permissionUntil: r.permissionUntil || "",
        permissionUntilDisplay: r.permissionUntilDisplay || "",
        permissionReason: r.permissionReason || "",
      };
    });
    setDrafts(byMember);
  }, [dayRecords, selectedDate]);

  const resetMemberForm = () => {
    setEditingMemberId("");
    setMEmployeeId("");
    setMName("");
    setMType(groupFilter === "intern" ? "intern" : "staff");
    setMRole("");
    setMDepartment("");
    setMPhone("");
    setMEmail("");
    setMPassword("");
    setShowMPassword(false);
    setMShift("10:00 AM – 06:00 PM");
    setMPhoto("");
    setMDob("");
    setMBloodGroup("");
    setMAddress("");
    setShowMemberForm(false);
  };

  const startEditMember = (m) => {
    setEditingMemberId(m.id);
    setMEmployeeId(m.employeeId || "");
    setMName(m.name || "");
    setMType(m.type === "intern" ? "intern" : "staff");
    setMRole(m.role || "");
    setMDepartment(m.department || "");
    setMPhone(m.phone || "");
    setMEmail(m.email || "");
    setMPassword("");
    setShowMPassword(false);
    setMShift(m.shift || "10:00 AM – 06:00 PM");
    setMPhoto(m.photo || "");
    setMDob(m.dob || "");
    setMBloodGroup(m.bloodGroup || "");
    setMAddress(m.address || "");
    setShowMemberForm(true);
    setErrorMsg("");
    setSuccessMsg("");
  };

  const handleSaveMember = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");
    if (!mName.trim()) {
      setErrorMsg("Member name is required.");
      return;
    }
    setSavingMember(true);
    try {
      const payload = {
        ...(mEmployeeId.trim() ? { employeeId: mEmployeeId.trim().toUpperCase() } : {}),
        name: mName.trim(),
        type: mType,
        role: mRole.trim(),
        department: mDepartment.trim(),
        phone: mPhone.trim(),
        email: mEmail.trim(),
        ...(mPassword ? { password: mPassword } : {}),
        shift: mShift.trim(),
        photo: mPhoto.trim(),
        dob: mDob.trim(),
        bloodGroup: mBloodGroup.trim(),
        address: mAddress.trim(),
      };
      if (editingMemberId) {
        await onUpdateMember(editingMemberId, payload);
        setSuccessMsg(`Updated ${mType === "intern" ? "Intern" : "Staff"} "${payload.name}".`);
      } else {
        const res = await onAddMember(payload);
        const createdId = res?.item?.employeeId || "";
        setSuccessMsg(
          `Added ${mType === "intern" ? "Intern" : "Staff"} "${payload.name}" · Login ID: ${createdId} · Password: ${mPassword ? "(custom)" : createdId}`
        );
      }
      resetMemberForm();
    } catch (err) {
      setErrorMsg(err.message || "Failed to save member.");
    } finally {
      setSavingMember(false);
    }
  };

  // Counts by group
  const staffCount = useMemo(() => members.filter((m) => m.type !== "intern").length, [members]);
  const internCount = useMemo(() => members.filter((m) => m.type === "intern").length, [members]);

  // Filtered members
  const filteredMembers = useMemo(() => {
    return (members || []).filter((m) => {
      const mKind = m.type === "intern" ? "intern" : "staff";
      if (groupFilter !== "all" && mKind !== groupFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        (m.name && m.name.toLowerCase().includes(q)) ||
        (m.role && m.role.toLowerCase().includes(q)) ||
        (m.department && m.department.toLowerCase().includes(q))
      );
    });
  }, [members, groupFilter, search]);

  // Daily KPIs for selectedDate
  const dailyStats = useMemo(() => {
    const dayMap = new Map();
    dayRecords.forEach((r) => dayMap.set(r.memberId, r));

    let totalPresent = 0;
    let staffPresent = 0;
    let internPresent = 0;
    let absentOrLeave = 0;
    let delayCount = 0;
    let earlyLogoutCount = 0;

    members.forEach((m) => {
      const rec = dayMap.get(m.id);
      if (!rec) return;
      const isPresentish = rec.status === "present" || rec.status === "late" || rec.status === "wfh" || rec.status === "half-day";
      if (isPresentish) {
        totalPresent += 1;
        if (m.type === "intern") internPresent += 1;
        else staffPresent += 1;
      } else if (rec.status === "absent" || rec.status === "leave") {
        absentOrLeave += 1;
      }
      if (rec.status === "late" || rec.isDelay) delayCount += 1;
      if (rec.isEarlyLogout) earlyLogoutCount += 1;
    });

    return {
      totalPresent,
      staffPresent,
      internPresent,
      absentOrLeave,
      delayCount,
      earlyLogoutCount,
      markedCount: dayMap.size,
    };
  }, [members, dayRecords]);

  // Monthly individual stats for selectedMonth
  const monthlyReport = useMemo(() => {
    const monthRecs = attendanceIndex.byMonth.get(selectedMonth) || EMPTY_RECORDS;
    const byMember = new Map();
    monthRecs.forEach((r) => {
      if (!byMember.has(r.memberId)) byMember.set(r.memberId, []);
      byMember.get(r.memberId).push(r);
    });

    const rows = filteredMembers.map((m) => {
      const list = byMember.get(m.id) || [];
      const counts = {
        logins: 0,
        present: 0,
        late: 0,
        wfh: 0,
        "half-day": 0,
        leave: 0,
        absent: 0,
        earlyLogout: 0,
      };
      let credit = 0;
      let totalWorkedMinutes = 0;
      list.forEach((r) => {
        if (r.status in counts) counts[r.status] += 1;
        if (r.checkIn || r.status === "present" || r.status === "late" || r.status === "wfh" || r.status === "half-day") {
          counts.logins += 1;
        }
        if (r.isEarlyLogout) counts.earlyLogout += 1;
        credit += attendanceCredit(r.status);
        totalWorkedMinutes += calcWorkedMinutes(r.checkIn, r.checkOut, r.workedMinutes);
      });
      const totalMarked = list.length;
      const pct = totalMarked > 0 ? Math.round((credit / totalMarked) * 100) : 0;
      return {
        member: m,
        counts,
        credit,
        totalWorkedMinutes,
        totalMarked,
        pct,
      };
    });

    const markedRows = rows.filter((r) => r.totalMarked > 0);
    const avgPct = markedRows.length
      ? Math.round(markedRows.reduce((sum, row) => sum + row.pct, 0) / markedRows.length)
      : 0;

    return { rows, avgPct, totalMonthEntries: monthRecs.length };
  }, [filteredMembers, attendanceIndex, selectedMonth]);

  // Last 10 days attendance trend graph data (for Admin Analytics Graph)
  const adminTrendDays = useMemo(() => {
    const memberIds = new Set(filteredMembers.map((m) => m.id));
    const dayStats = new Map();
    const baseDate = new Date(selectedDate || todayIso);
    for (let i = 9; i >= 0; i -= 1) {
      const d = new Date(baseDate);
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      dayStats.set(iso, {
        date: iso,
        label: d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
        present: 0,
        delay: 0,
        leaveOrAbsent: 0,
      });
    }
    dayStats.forEach((bucket, date) => {
      (attendanceIndex.byDate.get(date) || EMPTY_RECORDS).forEach((r) => {
        if (!memberIds.has(r.memberId)) return;
        if (r.status === "present" || r.status === "wfh" || r.status === "half-day") bucket.present += 1;
        else if (r.status === "late") bucket.delay += 1;
        else if (r.status === "leave" || r.status === "absent") bucket.leaveOrAbsent += 1;
      });
    });
    const list = Array.from(dayStats.values());
    const maxTotal = Math.max(1, ...list.map((x) => x.present + x.delay + x.leaveOrAbsent));
    return list.map((x) => {
      const sum = x.present + x.delay + x.leaveOrAbsent;
      return {
        ...x,
        total: sum,
        presentPct: Math.round((x.present / maxTotal) * 100),
        delayPct: Math.round((x.delay / maxTotal) * 100),
        leavePct: Math.round((x.leaveOrAbsent / maxTotal) * 100),
      };
    });
  }, [filteredMembers, attendanceIndex, selectedDate, todayIso]);

  // Filtered members for daily view (supports statusFilter too)
  const dailyFilteredMembers = useMemo(() => {
    if (statusFilter === "all") return filteredMembers;
    return filteredMembers.filter((m) => {
      const d = drafts[m.id];
      if (statusFilter === "unmarked") return !d?.status;
      if (statusFilter === "early-logout") return Boolean(d?.isEarlyLogout);
      return d?.status === statusFilter;
    });
  }, [filteredMembers, drafts, statusFilter]);

  const dailyPage = useTablePage(dailyFilteredMembers, JSON.stringify([selectedDate, groupFilter, search, statusFilter]));
  const monthlyPage = useTablePage(monthlyReport.rows, JSON.stringify([selectedMonth, groupFilter, search]));

  // Individual member detail records for detailModal
  const memberDetailData = useMemo(() => {
    if (!detailMember) return null;
    const rows = [...(attendanceIndex.byMemberMonth.get(detailMember.id)?.get(detailMonth) || EMPTY_RECORDS)]
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

    let present = 0;
    let delay = 0;
    let earlyLogout = 0;
    let leaveOrAbsent = 0;
    let workedMinutes = 0;
    let credit = 0;

    rows.forEach((r) => {
      if (r.status === "present" || r.status === "wfh") present += 1;
      else if (r.status === "late") delay += 1;
      else if (r.status === "leave" || r.status === "absent") leaveOrAbsent += 1;
      if (r.isEarlyLogout) earlyLogout += 1;
      credit += attendanceCredit(r.status);
      workedMinutes += calcWorkedMinutes(r.checkIn, r.checkOut, r.workedMinutes);
    });

    const pct = rows.length > 0 ? Math.round((credit / rows.length) * 100) : 0;
    const memberWorkMap = new Map(
      (workReports || [])
        .filter((w) => w.memberId === detailMember.id)
        .map((w) => [w.date, w])
    );
    const todayWork = memberWorkMap.get(selectedDate) || memberWorkMap.get(todayIso) || null;
    return { rows, present, delay, earlyLogout, leaveOrAbsent, workedMinutes, pct, memberWorkMap, todayWork };
  }, [detailMember, detailMonth, attendanceIndex, workReports, selectedDate, todayIso]);

  // Work reports mapped by memberId for selectedDate (used in Excel-style Employee Works tab)
  const dailyWorkMap = useMemo(() => {
    const map = new Map();
    (workReports || [])
      .filter((w) => w.date === selectedDate)
      .forEach((w) => map.set(w.memberId, w));
    return map;
  }, [workReports, selectedDate]);

  const updateDraft = (memberId, patch) => {
    setDrafts((prev) => ({
      ...prev,
      [memberId]: {
        status: prev[memberId]?.status || "",
        checkIn: prev[memberId]?.checkIn || "",
        checkOut: prev[memberId]?.checkOut || "",
        note: prev[memberId]?.note || "",
        ...patch,
      },
    }));
  };

  const handleQuickStatus = async (member, statusId) => {
    const current = drafts[member.id] || {};
    const defaultIn =
      !current.checkIn && (statusId === "present" || statusId === "late" || statusId === "half-day")
        ? "10:00"
        : current.checkIn || "";
    const nextEntry = {
      status: statusId,
      checkIn: defaultIn,
      checkOut: current.checkOut || "",
      note: current.note || "",
    };
    updateDraft(member.id, nextEntry);
    setSavingMemberId(member.id);
    setErrorMsg("");
    try {
      await onMarkAttendance({
        date: selectedDate,
        entries: [{ memberId: member.id, ...nextEntry }],
      });
    } catch (err) {
      setErrorMsg(err.message || "Failed to save attendance.");
    } finally {
      setSavingMemberId("");
    }
  };

  const handleSaveSingleRow = async (member) => {
    const d = drafts[member.id];
    if (!d?.status) {
      setErrorMsg(`Please select a status for ${member.name} first.`);
      return;
    }
    setSavingMemberId(member.id);
    setErrorMsg("");
    try {
      await onMarkAttendance({
        date: selectedDate,
        entries: [{ memberId: member.id, ...d }],
      });
      setSuccessMsg(`Saved attendance for ${member.name} (${selectedDate}).`);
    } catch (err) {
      setErrorMsg(err.message || "Failed to save row.");
    } finally {
      setSavingMemberId("");
    }
  };

  const handleMarkAllPresent = async () => {
    if (!filteredMembers.length) return;
    setSavingAll(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const entries = filteredMembers.map((m) => {
        const cur = drafts[m.id] || {};
        return {
          memberId: m.id,
          status: "present",
          checkIn: cur.checkIn || "10:00",
          checkOut: cur.checkOut || "18:00",
          note: cur.note || "",
        };
      });
      await onMarkAttendance({ date: selectedDate, entries });
      setSuccessMsg(
        `Marked ${entries.length} ${groupFilter === "intern" ? "Interns" : groupFilter === "staff" ? "Staff" : "Team Members"} as Present for ${selectedDate}!`
      );
    } catch (err) {
      setErrorMsg(err.message || "Failed to mark all present.");
    } finally {
      setSavingAll(false);
    }
  };

  const handleSaveAllDrafts = async () => {
    const entries = filteredMembers
      .map((m) => {
        const d = drafts[m.id];
        if (!d?.status) return null;
        return { memberId: m.id, ...d };
      })
      .filter(Boolean);

    if (!entries.length) {
      setErrorMsg("Mark at least one person's status before saving.");
      return;
    }
    setSavingAll(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      await onMarkAttendance({ date: selectedDate, entries });
      setSuccessMsg(`Saved attendance for ${entries.length} members on ${selectedDate}.`);
    } catch (err) {
      setErrorMsg(err.message || "Failed to save attendance.");
    } finally {
      setSavingAll(false);
    }
  };

  const exportMonthlyExcel = () => runSpreadsheet((XLSX) => {
    if (!monthlyReport.rows.length) {
      setErrorMsg("No team members in this view to export.");
      return;
    }
    const data = monthlyReport.rows.map((r) => ({
      Name: r.member.name,
      Type: r.member.type === "intern" ? "Intern" : "Staff",
      Role: r.member.role || "",
      Department: r.member.department || "",
      Month: formatMonthLabel(selectedMonth),
      "Total Logins": r.counts.logins,
      "On-Time Present": r.counts.present,
      "Delay (After 10:10 AM)": r.counts.late,
      WFH: r.counts.wfh,
      "Half Day": r.counts["half-day"],
      Leave: r.counts.leave,
      Absent: r.counts.absent,
      "Early Logout (Before 5:50 PM)": r.counts.earlyLogout,
      "Total Hours Worked": formatMinutesLabel(r.totalWorkedMinutes),
      "Effective Days": r.credit,
      "Total Marked Days": r.totalMarked,
      "Attendance %": `${r.pct}%`,
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Monthly_Attendance");
    XLSX.writeFile(wb, `TCT_Attendance_${selectedMonth}_${groupFilter}.xlsx`);
  });

  const exportDailyExcel = () => runSpreadsheet((XLSX) => {
    if (!dailyFilteredMembers.length) {
      setErrorMsg("No team members in this daily view to export.");
      return;
    }
    const data = dailyFilteredMembers.map((m) => {
      const d = drafts[m.id] || {};
      const mins = calcWorkedMinutes(d.checkIn, d.checkOut, d.workedMinutes);
      return {
        Date: selectedDate,
        Name: m.name,
        Type: m.type === "intern" ? "Intern" : "Staff",
        Role: m.role || "",
        Department: m.department || "",
        Status: STATUS_MAP[d.status]?.label || "Unmarked",
        "Check-In": d.checkIn ? formatTime12h(d.checkIn, d.checkInDisplay) : "",
        "Check-Out": d.checkOut ? formatTime12h(d.checkOut, d.checkOutDisplay) : "",
        "Hours Worked": formatMinutesLabel(mins),
        Delay: d.isDelay || d.status === "late" ? "Yes" : "No",
        "Early Logout": d.isEarlyLogout ? "Yes" : "No",
        "Marked By": d.markedBy === "self-portal" ? "Self Portal" : d.markedBy ? "Admin" : "",
        Note: d.note || "",
      };
    });
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Daily_Attendance");
    XLSX.writeFile(wb, `TCT_Daily_Attendance_${selectedDate}_${groupFilter}.xlsx`);
  });

  const exportWorksExcel = () => runSpreadsheet((XLSX) => {
    if (!filteredMembers.length) {
      setErrorMsg("No team members in this view to export.");
      return;
    }
    const data = filteredMembers.map((m) => {
      const w = dailyWorkMap.get(m.id);
      return {
        Date: selectedDate,
        "Employee ID": m.employeeId || "",
        Name: m.name,
        Type: m.type === "intern" ? "Intern" : "Staff",
        Role: m.role || "",
        "Afternoon Work": w?.afternoon?.summary || "",
        "Afternoon Time": w?.afternoon?.submittedAtDisplay || "",
        "Afternoon Links": (w?.afternoon?.links || []).join(", "),
        "Evening Work": w?.evening?.summary || "",
        "Evening Time": w?.evening?.submittedAtDisplay || "",
        "Evening Links": (w?.evening?.links || []).join(", "),
      };
    });
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Employee_Works");
    XLSX.writeFile(wb, `TCT_Employee_Works_${selectedDate}_${groupFilter}.xlsx`);
  });

  const exportMemberExcel = () => runSpreadsheet((XLSX) => {
    if (!detailMember || !memberDetailData?.rows?.length) return;
    const data = memberDetailData.rows.map((r) => ({
      Date: r.date,
      Name: detailMember.name,
      Type: detailMember.type === "intern" ? "Intern" : "Staff",
      Status: STATUS_MAP[r.status]?.label || r.status,
      "Check-In": r.checkIn ? formatTime12h(r.checkIn, r.checkInDisplay) : "",
      "Check-Out": r.checkOut ? formatTime12h(r.checkOut, r.checkOutDisplay) : "",
      "Hours Worked": formatMinutesLabel(calcWorkedMinutes(r.checkIn, r.checkOut, r.workedMinutes)),
      Delay: r.status === "late" || r.isDelay ? "Yes" : "No",
      "Early Logout": r.isEarlyLogout ? "Yes" : "No",
      "Marked By": r.markedBy === "self-portal" ? "Self Portal" : "Admin",
      Note: r.note || "",
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Member_Attendance");
    XLSX.writeFile(
      wb,
      `TCT_${detailMember.name.replace(/[^a-zA-Z0-9]+/g, "_")}_${detailMonth}.xlsx`
    );
  });

  const downloadMemberTemplate = () =>
    runSpreadsheet((XLSX) => {
      const sample = [
        {
          "S.NO": 1,
          NAME: "Arun Kumar",
          "D.O.B": "2001-05-14",
          "PHONE NO": "9876543210",
          "BLOOD GROUP": "O+ve",
          ADDRESS: "Coimbatore, Tamil Nadu - 641001",
          POSTING: "Full Stack Developer",
          TYPE: "staff",
          PHOTO: "",
        },
        {
          "S.NO": 2,
          NAME: "Priya S",
          "D.O.B": "2004-08-20",
          "PHONE NO": "9876501234",
          "BLOOD GROUP": "B+ve",
          ADDRESS: "Salem, Tamil Nadu - 636001",
          POSTING: "UI/UX Intern",
          TYPE: "intern",
          PHOTO: "",
        },
      ];
      const ws = XLSX.utils.json_to_sheet(sample);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Staff");
      XLSX.writeFile(wb, "TCT_Staff_Import_Template.xlsx");
    });

  const handleBulkFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErrorMsg("");
    setSuccessMsg("");
    await runSpreadsheet(async (XLSX) => {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      if (!wb.SheetNames?.length) throw new Error("No worksheets found in the Excel file.");
      const embeddedBySheet = await extractExcelEmbeddedImagesBySheet(XLSX, buf);

      const normHeader = (h) => String(h || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
      const formatExcelDateCell = (val) => {
        if (val === null || val === undefined || val === "") return "";
        if (typeof val === "number" && XLSX.SSF?.parse_date_code) {
          const parsed = XLSX.SSF.parse_date_code(val);
          if (parsed?.y && parsed?.m && parsed?.d) {
            return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
          }
        }
        return String(val).trim().replace(/\.$/, "");
      };

      const parsed = [];
      for (const sheetName of wb.SheetNames) {
        const ws = wb.Sheets[sheetName];
        if (!ws) continue;
        const grid = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
        if (!grid.length) continue;

        const headerRowIdx = grid.findIndex((row) =>
          Array.isArray(row) && row.some((cell) => ["name", "fullname", "staffname", "employeename"].includes(normHeader(cell)))
        );
        if (headerRowIdx === -1) continue;

        const headers = grid[headerRowIdx].map(normHeader);
        const sheetImages = embeddedBySheet.get(sheetName) || new Map();
        const sheetDefaultType = sheetName.toLowerCase().includes("intern") ? "intern" : "staff";

        for (let rIdx = headerRowIdx + 1; rIdx < grid.length; rIdx += 1) {
          const row = grid[rIdx];
          if (!Array.isArray(row)) continue;
          const getCol = (keys) => {
            for (const k of keys) {
              const colIdx = headers.indexOf(k);
              if (colIdx !== -1 && row[colIdx] !== undefined && row[colIdx] !== null) {
                const rawVal = row[colIdx];
                if (typeof rawVal === "number" || String(rawVal).trim()) return rawVal;
              }
            }
            return "";
          };

          const name = String(getCol(["name", "fullname", "staffname", "employeename", "membername"]) || "").trim();
          if (!name || name.toLowerCase() === "nan") continue;

          const rawType = String(getCol(["type", "category", "employmenttype", "stafftype"]) || "").toLowerCase();
          const type = rawType ? (rawType.includes("intern") ? "intern" : "staff") : sheetDefaultType;
          const role = String(getCol(["posting", "role", "designation", "position", "jobrole", "title"]) || "").trim();
          const department = String(getCol(["department", "dept", "team"]) || "").trim();
          const phone = String(getCol(["phoneno", "phone", "mobile", "contact", "phonenumber"]) || "").trim();
          const email = String(getCol(["email", "mail", "emailid"]) || "").trim().toLowerCase();
          const dob = formatExcelDateCell(getCol(["dob", "dateofbirth", "birthdate"]));
          const bloodGroup = String(getCol(["bloodgroup", "blood"]) || "").trim();
          const address = String(getCol(["address", "location", "residentialaddress"]) || "").replace(/\s*\n\s*/g, ", ").trim();
          const shift = String(getCol(["shift", "shifttiming", "timing"]) || "").trim() || "10:00 AM – 06:00 PM";
          const employeeId = String(getCol(["employeeid", "empid"]) || "").trim().toUpperCase();
          const password = String(getCol(["password", "pass"]) || "").trim();

          const rawPhotoCol = String(getCol(["photo", "image", "avatar", "picture", "photourl", "imageurl", "profilepic"]) || "").trim();
          const validPhotoCol =
            rawPhotoCol && !["0", "nan", "null", "na", "n/a", "-"].includes(rawPhotoCol.toLowerCase()) ? rawPhotoCol : "";
          const photo = sheetImages.get(rIdx) || validPhotoCol || "";

          parsed.push({
            sheetName,
            name,
            type,
            role,
            department,
            phone,
            email,
            dob,
            bloodGroup,
            address,
            shift,
            employeeId,
            password,
            photo,
          });
        }
      }

      if (!parsed.length) {
        throw new Error("No valid rows found across any sheet. Make sure your sheets have a 'NAME' column.");
      }
      setBulkFileName(file.name);
      setBulkRows(parsed);
    });
  };

  const handleBulkImportSubmit = async () => {
    if (!bulkRows.length || !onBulkAddMembers) return;
    setBulkImporting(true);
    setErrorMsg("");
    setSuccessMsg("");
    const total = bulkRows.length;
    const batchSize = 4;
    let totalAdded = 0;
    let totalSkipped = 0;
    setBulkProgress({ done: 0, total, added: 0, skipped: 0, currentName: bulkRows[0]?.name || "" });
    try {
      for (let i = 0; i < total; i += batchSize) {
        const batch = bulkRows.slice(i, i + batchSize);
        setBulkProgress({
          done: i,
          total,
          added: totalAdded,
          skipped: totalSkipped,
          currentName: batch.map((b) => b.name).join(", "),
        });
        const res = await onBulkAddMembers(batch);
        totalAdded += res?.addedCount || 0;
        totalSkipped += res?.skippedCount || 0;
        setBulkProgress({
          done: Math.min(i + batch.length, total),
          total,
          added: totalAdded,
          skipped: totalSkipped,
          currentName: batch[batch.length - 1]?.name || "",
        });
      }
      setSuccessMsg(
        `Imported ${totalAdded} team member(s) from Excel!${
          totalSkipped > 0 ? ` (${totalSkipped} skipped as duplicate/invalid)` : ""
        }`
      );
      setBulkRows([]);
      setBulkFileName("");
      setShowBulkImport(false);
    } catch (err) {
      setErrorMsg(err.message || "Failed to import members from Excel.");
    } finally {
      setBulkImporting(false);
      setBulkProgress(null);
    }
  };

  const handlePermissionDecision = async (member, decision) => {
    setSavingMemberId(member.id);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await postAdminAttendancePermission({
        memberId: member.id,
        date: selectedDate,
        decision,
      });
      if (res?.record) {
        updateDraft(member.id, {
          status: res.record.status,
          permissionStatus: res.record.permissionStatus,
          note: res.record.note,
        });
      }
      setSuccessMsg(`${member.name}: ${res?.message || `Permission ${decision}`}`);
    } catch (err) {
      setErrorMsg(err.message || "Could not update permission status.");
    } finally {
      setSavingMemberId("");
    }
  };

  const handleSendAbsenteesMail = async () => {
    setSendingAbsenteesMail(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await postAdminSendAbsenteesMail(selectedDate);
      setSuccessMsg(res?.message || "Sent Today Absentees Report email.");
    } catch (err) {
      setErrorMsg(err.message || "Failed to send absentees email.");
    } finally {
      setSendingAbsenteesMail(false);
    }
  };

  return (
    <div className="finance-wrap">
      {/* Header + Group Tabs + View Controls */}
      <div className="admin-offer-card">
        <div className="admin-gallery-header-row" style={{ marginBottom: 16 }}>
          <div>
            <h3>
              <i className="bi bi-calendar2-check-fill text-primary"></i> Staff &amp; Intern Attendance
            </h3>
            <p>
              Maintain separate daily &amp; monthly attendance individually for every Staff member and Intern.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a
              href="/attendance-login"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline btn-sm"
              title="Open Employee & Intern Attendance Login Page"
            >
              <i className="bi bi-box-arrow-up-right me-1"></i> Attendance Login Page
            </a>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                const url = `${window.location.origin}/attendance-login`;
                navigator.clipboard?.writeText(url);
                setSuccessMsg(`Copied Attendance Login URL: ${url}`);
              }}
            >
              <i className="bi bi-link-45deg me-1"></i> Copy Login Link
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => {
                setShowBulkImport((v) => !v);
                setShowMemberForm(false);
              }}
            >
              <i className={`bi ${showBulkImport ? "bi-x-lg" : "bi-file-earmark-arrow-up"} me-1`}></i>
              {showBulkImport ? "Close Import" : "Import Excel"}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setShowBulkImport(false);
                if (showMemberForm) {
                  resetMemberForm();
                } else {
                  setEditingMemberId("");
                  setMType(groupFilter === "intern" ? "intern" : "staff");
                  setShowMemberForm(true);
                }
              }}
            >
              <i className={`bi ${showMemberForm ? "bi-x-lg" : "bi-person-plus-fill"} me-1`}></i>
              {showMemberForm ? "Close Form" : "Add Staff / Intern"}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={
                viewMode === "daily"
                  ? exportDailyExcel
                  : viewMode === "works"
                  ? exportWorksExcel
                  : exportMonthlyExcel
              }
              disabled={spreadsheetBusy}
            >
              <i className="bi bi-file-earmark-excel me-1"></i>{" "}
              {spreadsheetBusy
                ? "Preparing spreadsheet…"
                : viewMode === "daily"
                ? "Export Daily Excel"
                : viewMode === "works"
                ? "Export Works Excel"
                : "Export Monthly Excel"}
            </button>
          </div>
        </div>

        {/* Group Switcher (All / Staff / Intern) + View Switcher (Daily / Monthly) */}
        <div className="attendance-toolbar">
          <div className="offer-mode-switcher" style={{ marginBottom: 0, flex: "1 1 380px", gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
            {[
              { id: "all", label: "All Team", count: members.length, icon: "bi-people-fill", cls: "" },
              { id: "staff", label: "Staff", count: staffCount, icon: "bi-briefcase-fill", cls: "" },
              { id: "intern", label: "Interns", count: internCount, icon: "bi-mortarboard-fill", cls: "intern-mode" },
            ].map((g) => (
              <button
                key={g.id}
                type="button"
                className={`offer-mode-tab ${g.cls} ${groupFilter === g.id ? "active" : ""}`}
                style={{ padding: "8px 12px" }}
                onClick={() => setGroupFilter(g.id)}
              >
                <div className="offer-mode-icon" style={{ width: 32, height: 32, fontSize: 15 }}>
                  <i className={`bi ${g.icon}`}></i>
                </div>
                <div>
                  <div className="offer-mode-title" style={{ fontSize: "13.5px" }}>{g.label}</div>
                  <div className="offer-mode-sub" style={{ fontSize: "11px" }}>{g.count} members</div>
                </div>
              </button>
            ))}
          </div>

          <div className="attendance-view-pills">
            <button
              type="button"
              className={`admin-preset-pill ${viewMode === "daily" ? "active" : ""}`}
              style={{ padding: "7px 14px", fontSize: "12.5px" }}
              onClick={() => setViewMode("daily")}
            >
              <i className="bi bi-calendar-day me-1"></i> Daily Marking
            </button>
            <button
              type="button"
              className={`admin-preset-pill ${viewMode === "monthly" ? "active" : ""}`}
              style={{ padding: "7px 14px", fontSize: "12.5px" }}
              onClick={() => setViewMode("monthly")}
            >
              <i className="bi bi-calendar3 me-1"></i> Monthly Summary
            </button>
            <button
              type="button"
              className={`admin-preset-pill ${viewMode === "works" ? "active" : ""}`}
              style={{ padding: "7px 14px", fontSize: "12.5px" }}
              onClick={() => setViewMode("works")}
            >
              <i className="bi bi-file-earmark-spreadsheet me-1"></i> Employee Works
            </button>
          </div>
        </div>

        {/* Full Automation Status Strip */}
        <div
          style={{
            marginTop: 14,
            padding: "10px 14px",
            borderRadius: 12,
            background: "#f0fdf4",
            border: "1px solid #bbf7d0",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            fontSize: "12px",
            color: "#166534",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="badge bg-success text-white">
              <i className="bi bi-cpu-fill me-1"></i> Auto-Engine Active
            </span>
            <span>Shift: <strong>10:00 AM – 06:00 PM</strong></span>
            <span>&middot; Delay: <strong>10:10 AM – 12:00 PM</strong></span>
            <span>&middot; Unofficial Leave: <strong>&gt; 12:00 PM</strong></span>
            <span>&middot; Early Logout: <strong>&lt; 05:50 PM</strong></span>
            <span>&middot; Auto-Logout: <strong>08:00 PM</strong></span>
          </div>
          <AttendanceClock />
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

      {/* Bulk Excel Import Panel */}
      {showBulkImport && (
        <div className="admin-offer-card" style={{ marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
            <div>
              <h4 style={{ margin: 0, fontSize: "1.08rem", fontWeight: 800, color: "#0f172a" }}>
                <i className="bi bi-file-earmark-spreadsheet-fill text-success me-2"></i>
                Bulk Import Staff &amp; Interns from Excel
              </h4>
              <p className="admin-note" style={{ margin: "2px 0 0" }}>
                Upload an Excel/CSV sheet with columns: <strong>Name</strong>, <strong>Role</strong>, <strong>Type</strong> (staff/intern), Department, Phone, Email. Employee IDs &amp; default passwords auto-generate.
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-outline btn-sm" onClick={downloadMemberTemplate} disabled={spreadsheetBusy}>
                <i className="bi bi-download me-1"></i> Sample Excel
              </button>
              <label className="btn btn-primary btn-sm" style={{ cursor: "pointer", margin: 0 }}>
                <i className="bi bi-upload me-1"></i> Choose Excel / CSV
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  style={{ display: "none" }}
                  onChange={handleBulkFileChange}
                />
              </label>
            </div>
          </div>

          {spreadsheetBusy && (
            <div className="banner ok" style={{ marginBottom: 12 }}>
              <i className="bi bi-hourglass-split me-2"></i>
              Reading Excel sheets &amp; extracting photos... Please wait.
            </div>
          )}

          {bulkProgress && (
            <div
              style={{
                background: "#eff6ff",
                border: "1px solid #bfdbfe",
                borderRadius: 12,
                padding: "12px 16px",
                marginBottom: 14,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
                <strong style={{ fontSize: "13px", color: "#1d4ed8" }}>
                  <i className="bi bi-cloud-arrow-up-fill me-2"></i>
                  Importing {bulkProgress.done} / {bulkProgress.total} members (
                  {Math.round((bulkProgress.done / Math.max(1, bulkProgress.total)) * 100)}%)
                </strong>
                <span style={{ fontSize: "12px", fontWeight: 600, color: "#475569" }}>
                  Added: <strong className="text-success">{bulkProgress.added}</strong>
                  {bulkProgress.skipped > 0 ? (
                    <> · Skipped: <strong className="text-warning-emphasis">{bulkProgress.skipped}</strong></>
                  ) : null}
                </span>
              </div>
              <div className="finance-cat-track" style={{ height: 10, background: "#dbeafe" }}>
                <div
                  className="finance-cat-fill"
                  style={{
                    width: `${Math.round((bulkProgress.done / Math.max(1, bulkProgress.total)) * 100)}%`,
                    background: "linear-gradient(90deg, #2563eb 0%, #0ea5e9 100%)",
                    transition: "width 0.25s ease",
                  }}
                />
              </div>
              {bulkProgress.currentName && (
                <div style={{ fontSize: "11.5px", color: "#475569", marginTop: 6 }}>
                  Processing: <strong>{bulkProgress.currentName}</strong>
                </div>
              )}
            </div>
          )}

          {bulkRows.length > 0 && (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                <span className="badge bg-primary-subtle text-primary">
                  <i className="bi bi-file-earmark-excel me-1"></i>
                  {bulkFileName} &middot; {bulkRows.length} members extracted
                </span>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      setBulkRows([]);
                      setBulkFileName("");
                    }}
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={bulkImporting}
                    onClick={handleBulkImportSubmit}
                  >
                    <i className="bi bi-people-fill me-1"></i>
                    {bulkImporting ? "Importing..." : `Import ${bulkRows.length} Members Now`}
                  </button>
                </div>
              </div>

              <div className="admin-table-wrap" style={{ maxHeight: 300, overflowY: "auto" }}>
                <table className="admin-table excel-sheet-table">
                  <thead>
                    <tr>
                      <th style={{ width: 40 }}>#</th>
                      <th>Sheet</th>
                      <th style={{ width: 54 }}>Photo</th>
                      <th>Name</th>
                      <th>Type (Click to toggle)</th>
                      <th>Posting / Role</th>
                      <th>Phone</th>
                      <th>D.O.B</th>
                      <th>Blood</th>
                      <th>Address</th>
                      <th style={{ width: 50 }}>Remove</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bulkRows.map((row, idx) => (
                      <tr key={`${row.name}-${idx}`}>
                        <td style={{ textAlign: "center", color: "#64748b" }}>{idx + 1}</td>
                        <td><span className="badge bg-secondary-subtle text-secondary">{row.sheetName || "Sheet1"}</span></td>
                        <td style={{ textAlign: "center" }}>
                          {row.photo ? (
                            <img
                              src={row.photo}
                              alt={row.name}
                              style={{ width: 34, height: 34, borderRadius: "50%", objectFit: "cover", border: "1.5px solid #cbd5e1" }}
                            />
                          ) : (
                            <span
                              style={{
                                width: 34,
                                height: 34,
                                borderRadius: "50%",
                                background: "#eff6ff",
                                color: "#1d4ed8",
                                fontWeight: 700,
                                fontSize: "12px",
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              {getInitials(row.name)}
                            </span>
                          )}
                        </td>
                        <td><strong>{row.name}</strong></td>
                        <td>
                          <button
                            type="button"
                            style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer" }}
                            onClick={() =>
                              setBulkRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, type: r.type === "intern" ? "staff" : "intern" } : r
                                )
                              )
                            }
                            title="Click to switch Staff / Intern"
                          >
                            <span className={`badge rounded-pill ${row.type === "intern" ? "bg-warning-subtle text-warning-emphasis" : "bg-primary-subtle text-primary"}`}>
                              {row.type === "intern" ? "Intern" : "Staff"}
                            </span>
                          </button>
                        </td>
                        <td>{row.role || "—"}</td>
                        <td style={{ whiteSpace: "nowrap" }}>{row.phone || "—"}</td>
                        <td style={{ whiteSpace: "nowrap" }}>{row.dob || "—"}</td>
                        <td style={{ whiteSpace: "nowrap" }}>{row.bloodGroup || "—"}</td>
                        <td style={{ maxWidth: 200, fontSize: "12px" }}>{row.address || "—"}</td>
                        <td style={{ textAlign: "center" }}>
                          <button
                            type="button"
                            className="link-btn text-danger"
                            onClick={() => setBulkRows((prev) => prev.filter((_, i) => i !== idx))}
                            title="Remove row"
                          >
                            <i className="bi bi-trash"></i>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Staff or Intern Form */}
      {showMemberForm && (
        <div className="admin-offer-card" style={{ borderColor: "#93c5fd", background: "#f8fbff" }}>
          <h4 style={{ margin: "0 0 14px", fontSize: "1.05rem", fontWeight: 700, color: "#0f172a" }}>
            <i className={`bi ${editingMemberId ? "bi-pencil-square" : "bi-person-plus-fill"} text-primary me-2`}></i>
            {editingMemberId ? "Edit Team Member" : "Add Staff or Intern to Attendance"}
          </h4>
          <form onSubmit={handleSaveMember} className="finance-form-grid">
            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Employee ID <span className="text-muted" style={{ fontWeight: 400 }}>(Auto-generated if blank)</span>
              </label>
              <input
                type="text"
                className="form-control"
                placeholder={mType === "intern" ? "Auto: TCT-INT-001" : "Auto: TCT-EMP-001"}
                value={mEmployeeId}
                disabled={Boolean(editingMemberId)}
                onChange={(e) => setMEmployeeId(e.target.value.toUpperCase())}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Full Name <span className="text-danger">*</span>
              </label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. Arun Kumar"
                value={mName}
                onChange={(e) => setMName(e.target.value)}
                required
              />
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Category <span className="text-danger">*</span>
              </label>
              <select
                className="form-control"
                value={mType}
                onChange={(e) => setMType(e.target.value)}
              >
                <option value="staff">Staff (Full-Time / Employee)</option>
                <option value="intern">Intern</option>
              </select>
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Role / Domain
              </label>
              <input
                type="text"
                className="form-control"
                placeholder={mType === "intern" ? "e.g. React Developer Intern" : "e.g. Full Stack Developer"}
                value={mRole}
                onChange={(e) => setMRole(e.target.value)}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Department
              </label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. Engineering, HR, BPO"
                value={mDepartment}
                onChange={(e) => setMDepartment(e.target.value)}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Phone
              </label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. 9876543210"
                value={mPhone}
                onChange={(e) => setMPhone(e.target.value)}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Email <span className="text-muted" style={{ fontWeight: 400 }}>(Optional)</span>
              </label>
              <input
                type="email"
                className="form-control"
                placeholder="optional@trendcode.com"
                value={mEmail}
                onChange={(e) => setMEmail(e.target.value)}
              />
            </div>

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px", margin: 0 }}>
                  {editingMemberId ? "Modify Password (Optional)" : "Portal Password"}
                </label>
                {editingMemberId && mEmployeeId && (
                  <button
                    type="button"
                    className="link-btn"
                    style={{ fontSize: "11.5px", padding: 0 }}
                    onClick={async () => {
                      setErrorMsg("");
                      setSuccessMsg("");
                      try {
                        await onUpdateMember(editingMemberId, { resetPasswordToId: true });
                        setSuccessMsg(`Reset password for ${mName} back to Employee ID (${mEmployeeId}).`);
                        setMPassword("");
                      } catch (err) {
                        setErrorMsg(err.message || "Failed to reset password.");
                      }
                    }}
                  >
                    Reset to {mEmployeeId}
                  </button>
                )}
              </div>
              <div style={{ position: "relative" }}>
                <input
                  type={showMPassword ? "text" : "password"}
                  className="form-control"
                  style={{ paddingRight: 38 }}
                  placeholder={editingMemberId ? "Leave blank to keep current" : "Blank = Employee ID"}
                  value={mPassword}
                  onChange={(e) => setMPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowMPassword((v) => !v)}
                  style={{
                    position: "absolute",
                    right: 10,
                    top: "50%",
                    transform: "translateY(-50%)",
                    border: "none",
                    background: "transparent",
                    color: "#64748b",
                    cursor: "pointer",
                  }}
                  aria-label={showMPassword ? "Hide password" : "Show password"}
                >
                  <i className={`bi ${showMPassword ? "bi-eye-slash" : "bi-eye"}`}></i>
                </button>
              </div>
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Shift Timing
              </label>
              <input
                type="text"
                className="form-control"
                placeholder="10:00 AM – 06:00 PM"
                value={mShift}
                onChange={(e) => setMShift(e.target.value)}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Profile Photo (Upload or URL)
              </label>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                {mPhoto && (
                  <img
                    src={mPhoto}
                    alt="Preview"
                    style={{ width: 38, height: 38, borderRadius: "50%", objectFit: "cover", border: "1.5px solid #cbd5e1", flexShrink: 0 }}
                  />
                )}
                <input
                  type="text"
                  className="form-control"
                  placeholder="https://... or upload image"
                  value={mPhoto.startsWith("data:") ? "(Uploaded Photo)" : mPhoto}
                  onChange={(e) => setMPhoto(e.target.value)}
                />
                <label className="btn btn-outline btn-sm" style={{ cursor: "pointer", margin: 0, whiteSpace: "nowrap" }}>
                  <i className="bi bi-camera me-1"></i> Upload
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: "none" }}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      const dataUrl = await compressImageBlobToDataUrl(file);
                      if (dataUrl) setMPhoto(dataUrl);
                    }}
                  />
                </label>
              </div>
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Date of Birth (D.O.B)
              </label>
              <input
                type="text"
                className="form-control"
                placeholder="YYYY-MM-DD"
                value={mDob}
                onChange={(e) => setMDob(e.target.value)}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Blood Group
              </label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. O+ve, A1+"
                value={mBloodGroup}
                onChange={(e) => setMBloodGroup(e.target.value)}
              />
            </div>

            <div style={{ gridColumn: "1 / -1" }}>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                Address
              </label>
              <input
                type="text"
                className="form-control"
                placeholder="Full residential address"
                value={mAddress}
                onChange={(e) => setMAddress(e.target.value)}
              />
            </div>

            <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button type="button" className="btn btn-outline btn-sm" onClick={resetMemberForm}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingMember}>
                {savingMember ? "Saving..." : editingMemberId ? "Update Member" : "Add to Roster"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 4 Attendance KPI Cards */}
      <div className="finance-kpi-grid">
        <div className="finance-kpi-card primary">
          <div className="finance-kpi-head">
            <span>Present on {selectedDate}</span>
            <i className="bi bi-person-check-fill"></i>
          </div>
          <div className="finance-kpi-val">
            {dailyStats.totalPresent} / {members.length}
          </div>
          <div className="finance-kpi-sub">
            <span>{dailyStats.markedCount} marked today</span>
            <span>{dailyStats.absentOrLeave} absent / leave</span>
          </div>
        </div>

        <div className="finance-kpi-card">
          <div className="finance-kpi-head">
            <span>Staff Present</span>
            <i className="bi bi-briefcase-fill"></i>
          </div>
          <div className="finance-kpi-val">
            {dailyStats.staffPresent} / {staffCount}
          </div>
          <div className="finance-kpi-sub">
            <span>Full-time team members</span>
          </div>
        </div>

        <div className="finance-kpi-card">
          <div className="finance-kpi-head">
            <span>Interns Present</span>
            <i className="bi bi-mortarboard-fill"></i>
          </div>
          <div className="finance-kpi-val">
            {dailyStats.internPresent} / {internCount}
          </div>
          <div className="finance-kpi-sub">
            <span>Active internship batch</span>
          </div>
        </div>

        <div className="finance-kpi-card">
          <div className="finance-kpi-head">
            <span>Delay &amp; Early Logout</span>
            <i className="bi bi-alarm-fill"></i>
          </div>
          <div className="finance-kpi-val" style={{ fontSize: "1.3rem" }}>
            {dailyStats.delayCount} Delay · {dailyStats.earlyLogoutCount} Early
          </div>
          <div className="finance-kpi-sub">
            <span>Cutoff: 10:10 AM / 5:50 PM</span>
            <span>{monthlyReport.avgPct}% month avg</span>
          </div>
        </div>
      </div>

      {/* Admin Attendance Trend Graph (Last 10 Days) */}
      <div className="admin-offer-card" style={{ padding: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
          <div>
            <h4 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: "#0f172a" }}>
              <i className="bi bi-bar-chart-fill text-primary me-2"></i>10-Day Attendance Trend Graph
            </h4>
            <small className="text-muted">Click any day bar to inspect that date&apos;s attendance</small>
          </div>
          <div style={{ display: "flex", gap: 12, fontSize: "11.5px", fontWeight: 700 }}>
            <span style={{ color: "#16a34a" }}>● Present</span>
            <span style={{ color: "#f59e0b" }}>● Delay</span>
            <span style={{ color: "#ef4444" }}>● Leave / Absent</span>
          </div>
        </div>

        <div className="finance-bar-chart" style={{ height: 185 }}>
          {adminTrendDays.map((d) => {
            const isSel = d.date === selectedDate;
            return (
              <button
                key={d.date}
                type="button"
                className={`finance-bar-col ${isSel ? "active" : ""}`}
                onClick={() => {
                  setViewMode("daily");
                  setSelectedDate(d.date);
                }}
                title={`${d.label}: ${d.present} Present, ${d.delay} Delay, ${d.leaveOrAbsent} Leave/Absent`}
              >
                <span className="finance-bar-amt">{d.total}</span>
                <div className="finance-bar-track" style={{ flexDirection: "column-reverse", justifyContent: "flex-start" }}>
                  {d.presentPct > 0 && (
                    <div style={{ width: "100%", height: `${d.presentPct}%`, background: "#16a34a" }} />
                  )}
                  {d.delayPct > 0 && (
                    <div style={{ width: "100%", height: `${d.delayPct}%`, background: "#f59e0b" }} />
                  )}
                  {d.leavePct > 0 && (
                    <div style={{ width: "100%", height: `${d.leavePct}%`, background: "#ef4444" }} />
                  )}
                </div>
                <span className="finance-bar-lbl">{d.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content: Daily Marking OR Monthly Individual Summary */}
      {viewMode === "daily" ? (
        <div className="admin-offer-card">
          <div className="admin-gallery-toolbar" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div>
                <label className="form-label" style={{ fontWeight: 700, fontSize: "12px", margin: "0 0 4px" }}>
                  Attendance Date
                </label>
                <input
                  type="date"
                  className="form-control form-control-sm"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                />
              </div>
              <div style={{ position: "relative", alignSelf: "flex-end" }}>
                <i
                  className="bi bi-search"
                  style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "#94a3b8" }}
                ></i>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Search staff or intern..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  style={{ paddingLeft: 34, width: 210 }}
                />
              </div>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={sendingAbsenteesMail}
                onClick={handleSendAbsenteesMail}
                title="Send Official Leave & Unofficial Leave summary email"
              >
                <i className="bi bi-envelope-paper me-1"></i>
                {sendingAbsenteesMail ? "Sending Mail..." : "Send Absentees Mail"}
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={savingAll || !dailyFilteredMembers.length}
                onClick={handleMarkAllPresent}
              >
                <i className="bi bi-check2-all me-1"></i> Mark All Present
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={savingAll || !dailyFilteredMembers.length}
                onClick={handleSaveAllDrafts}
              >
                <i className="bi bi-save me-1"></i> Save Times &amp; Notes
              </button>
            </div>
          </div>

          <div className="admin-preset-pills" style={{ marginBottom: 14 }}>
            {[
              { id: "all", label: `All (${filteredMembers.length})` },
              { id: "present", label: "Present" },
              { id: "late", label: "Delay" },
              { id: "permission", label: "Permission" },
              { id: "unofficial-leave", label: "Unofficial Leave" },
              { id: "early-logout", label: "Early Logout" },
              { id: "leave", label: "Leave" },
              { id: "absent", label: "Absent" },
              { id: "unmarked", label: "Unmarked" },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                className={`admin-preset-pill ${statusFilter === f.id ? "active" : ""}`}
                onClick={() => setStatusFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          {!dailyFilteredMembers.length ? (
            <div className="admin-empty">
              <i className="bi bi-people"></i> No {groupFilter === "intern" ? "interns" : groupFilter === "staff" ? "staff members" : "team members"} match this filter.
            </div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Type</th>
                    <th>Mark Status ({selectedDate})</th>
                    <th>In / Out &amp; Hours</th>
                    <th>Note</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {dailyPage.rows.map((m) => {
                    const draft = drafts[m.id] || {};
                    const isSavingRow = savingMemberId === m.id || busyMemberId === m.id;
                    const activeMeta = STATUS_MAP[draft.status];
                    const workedMins = calcWorkedMinutes(draft.checkIn, draft.checkOut, draft.workedMinutes);

                    return (
                      <tr key={m.id}>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <div
                              className="att-avatar"
                              style={{
                                background: m.type === "intern" ? "#ccfbf1" : "#dbeafe",
                                color: m.type === "intern" ? "#0f766e" : "#1d4ed8",
                              }}
                            >
                              {getInitials(m.name)}
                            </div>
                            <div>
                              <button
                                type="button"
                                className="link-btn"
                                style={{ padding: 0, fontWeight: 700, fontSize: "14px", color: "#0f172a", textAlign: "left" }}
                                onClick={() => {
                                  setDetailMonth(selectedDate.slice(0, 7));
                                  setDetailMember(m);
                                }}
                                title="Click to view today's work report & full attendance"
                              >
                                {m.name}
                              </button>
                              {m.employeeId && (
                                <code className="ms-2" style={{ fontSize: "11px", background: "#f1f5f9", padding: "1px 6px", borderRadius: 4, color: "#0f172a" }}>
                                  {m.employeeId}
                                </code>
                              )}
                              {m.hasLogin && (
                                <span
                                  className="badge bg-success-subtle text-success ms-2"
                                  style={{ fontSize: "10px" }}
                                  title={`Portal Login ID: ${m.employeeId || m.email} (Default pass: ${m.employeeId || "custom"})`}
                                >
                                  <i className="bi bi-shield-check me-1"></i>Login Active
                                </span>
                              )}
                              <p className="admin-note" style={{ margin: "2px 0 0" }}>
                                {m.role || "—"}
                                {m.department ? ` · ${m.department}` : ""}
                                {m.email ? ` · ${m.email}` : ""}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td>
                          <span
                            className={`badge rounded-pill fw-semibold px-2 py-1 ${
                              m.type === "intern"
                                ? "bg-info-subtle text-info-emphasis"
                                : "bg-primary-subtle text-primary"
                            }`}
                            style={{ fontSize: "11px" }}
                          >
                            {m.type === "intern" ? "Intern" : "Staff"}
                          </span>
                        </td>
                        <td>
                          <div className="att-status-pills">
                            {STATUS_OPTIONS.map((st) => {
                              const active = draft.status === st.id;
                              return (
                                <button
                                  key={st.id}
                                  type="button"
                                  disabled={isSavingRow}
                                  className={`att-status-pill ${active ? "active" : ""}`}
                                  style={
                                    active
                                      ? { background: st.bg, color: st.color, borderColor: st.color }
                                      : undefined
                                  }
                                  onClick={() => handleQuickStatus(m, st.id)}
                                  title={`Mark ${m.name} as ${st.label}`}
                                >
                                  {st.label}
                                </button>
                              );
                            })}
                          </div>
                          {activeMeta && (
                            <small style={{ fontSize: "11px", color: activeMeta.color, fontWeight: 700, display: "block", marginTop: 4 }}>
                              {draft.autoMarked && !draft.checkIn ? "Auto-Marked" : "Saved"}:{" "}
                              {draft.permissionStatus === "asked" && !draft.checkIn
                                ? `Permission Asked (Until ${draft.permissionUntilDisplay || draft.permissionUntil})`
                                : draft.permissionStatus === "accepted" && !draft.checkIn
                                ? `Permission Accepted (Until ${draft.permissionUntilDisplay || draft.permissionUntil})`
                                : activeMeta.label}
                              {draft.markedBy === "self-portal"
                                ? " · Self Portal"
                                : draft.markedBy === "auto-rule"
                                ? " · Auto"
                                : draft.markedBy
                                ? " · Admin"
                                : ""}
                            </small>
                          )}
                          {draft.permissionStatus === "asked" && (
                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6, alignItems: "center" }}>
                              <span className="badge bg-secondary-subtle text-secondary" style={{ fontSize: "10.5px" }}>
                                Permission Asked · Until {draft.permissionUntilDisplay || draft.permissionUntil}
                              </span>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                style={{ padding: "2px 8px", fontSize: "11px", background: "#16a34a", borderColor: "#16a34a" }}
                                disabled={isSavingRow}
                                onClick={() => handlePermissionDecision(m, "accepted")}
                              >
                                <i className="bi bi-check2-circle me-1"></i>Accept Permission
                              </button>
                              <button
                                type="button"
                                className="btn btn-outline btn-sm text-danger"
                                style={{ padding: "2px 8px", fontSize: "11px", borderColor: "#fca5a5" }}
                                disabled={isSavingRow}
                                onClick={() => handlePermissionDecision(m, "rejected")}
                              >
                                Reject
                              </button>
                            </div>
                          )}
                          {draft.permissionStatus === "accepted" && (
                            <div style={{ marginTop: 6 }}>
                              <span className="badge bg-success-subtle text-success" style={{ fontSize: "10.5px" }}>
                                <i className="bi bi-patch-check-fill me-1"></i>
                                Permission Accepted · Until {draft.permissionUntilDisplay || draft.permissionUntil}
                              </span>
                            </div>
                          )}
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <input
                              type="time"
                              className="form-control form-control-sm"
                              style={{ width: 105 }}
                              value={draft.checkIn || ""}
                              onChange={(e) => updateDraft(m.id, { checkIn: e.target.value })}
                              aria-label="Check-in time"
                            />
                            <input
                              type="time"
                              className="form-control form-control-sm"
                              style={{ width: 105 }}
                              value={draft.checkOut || ""}
                              onChange={(e) => updateDraft(m.id, { checkOut: e.target.value })}
                              aria-label="Check-out time"
                            />
                          </div>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                            {(draft.checkIn || draft.checkOut) && (
                              <span className="badge bg-primary-subtle text-primary" style={{ fontSize: "10.5px" }}>
                                {draft.checkIn ? formatTime12h(draft.checkIn, draft.checkInDisplay) : "—"}
                                {" → "}
                                {draft.checkOut ? formatTime12h(draft.checkOut, draft.checkOutDisplay) : "Active"}
                              </span>
                            )}
                            {workedMins > 0 && (
                              <span className="badge bg-light text-dark border" style={{ fontSize: "10.5px" }}>
                                <i className="bi bi-hourglass-split me-1"></i>{formatMinutesLabel(workedMins)}
                              </span>
                            )}
                            {draft.isEarlyLogout && (
                              <span
                                className="badge bg-warning-subtle text-warning-emphasis"
                                style={{ fontSize: "10.5px", fontWeight: 700 }}
                              >
                                <i className="bi bi-exclamation-circle me-1"></i>Early Logout
                              </span>
                            )}
                            {draft.autoLogout && (
                              <span
                                className="badge bg-info-subtle text-info-emphasis"
                                style={{ fontSize: "10.5px", fontWeight: 700 }}
                              >
                                <i className="bi bi-clock-history me-1"></i>Auto Logout (8:00 PM)
                              </span>
                            )}
                            {draft.missedLogout && !draft.checkOut && (
                              <span
                                className="badge bg-danger-subtle text-danger"
                                style={{ fontSize: "10.5px", fontWeight: 700 }}
                              >
                                <i className="bi bi-clock-history me-1"></i>Missed Logout
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <input
                            type="text"
                            className="form-control form-control-sm"
                            style={{ width: 145 }}
                            placeholder="Optional note..."
                            value={draft.note || ""}
                            onChange={(e) => updateDraft(m.id, { note: e.target.value })}
                          />
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 5 }}>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              style={{ padding: "4px 8px", fontSize: "12px" }}
                              onClick={() => {
                                setDetailMonth(selectedDate.slice(0, 7));
                                setDetailMember(m);
                              }}
                              title="View Full Attendance History"
                            >
                              <i className="bi bi-person-lines-fill"></i>
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              style={{ padding: "4px 8px", fontSize: "12px" }}
                              disabled={isSavingRow}
                              onClick={() => handleSaveSingleRow(m)}
                              title="Save row times/notes"
                            >
                              <i className="bi bi-check2"></i>
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              style={{ padding: "4px 8px", fontSize: "12px" }}
                              onClick={() => startEditMember(m)}
                              title="Edit Member"
                            >
                              <i className="bi bi-pencil"></i>
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm text-danger"
                              style={{ padding: "4px 8px", fontSize: "12px" }}
                              disabled={isSavingRow}
                              onClick={() => onDeleteMember(m.id)}
                              title="Remove Member"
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
              <AdminTablePagination {...dailyPage} />
            </div>
          )}
        </div>
      ) : viewMode === "works" ? (
        /* Excel-Style Employee Works Sheet */
        <div className="admin-offer-card">
          <div className="admin-gallery-toolbar" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div>
                <label className="form-label" style={{ fontWeight: 700, fontSize: "12px", margin: "0 0 4px" }}>
                  Work Report Date
                </label>
                <input
                  type="date"
                  className="form-control form-control-sm"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                />
              </div>
              <div style={{ position: "relative", alignSelf: "flex-end" }}>
                <i
                  className="bi bi-search"
                  style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "#94a3b8" }}
                ></i>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Search employee or work..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  style={{ paddingLeft: 34, width: 230 }}
                />
              </div>
            </div>
            <span className="badge bg-success-subtle text-success px-3 py-2 rounded-pill" style={{ fontSize: "12px" }}>
              <i className="bi bi-file-earmark-spreadsheet-fill me-1"></i> Live Excel Sheet View
            </span>
          </div>

          {!filteredMembers.length ? (
            <div className="admin-empty">
              <i className="bi bi-file-earmark-spreadsheet"></i> No team members found for this filter.
            </div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table excel-sheet-table">
                <thead>
                  <tr>
                    <th style={{ width: 42 }}>#</th>
                    <th>Date</th>
                    <th>Emp ID</th>
                    <th>Employee</th>
                    <th>Afternoon Time</th>
                    <th>Afternoon Work &amp; Links</th>
                    <th>Evening Time</th>
                    <th>Evening Work &amp; Links</th>
                    <th>Attendance</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMembers.map((m, idx) => {
                    const w = dailyWorkMap.get(m.id);
                    const d = drafts[m.id] || {};
                    const st = STATUS_MAP[d.status];
                    return (
                      <tr key={m.id}>
                        <td style={{ textAlign: "center", color: "#64748b", fontWeight: 700 }}>{idx + 1}</td>
                        <td style={{ whiteSpace: "nowrap", fontWeight: 700, color: "#0f172a", fontSize: "12px" }}>
                          {selectedDate}
                        </td>
                        <td>
                          <code style={{ fontSize: "11.5px", fontWeight: 700, color: "#0f172a" }}>
                            {m.employeeId || "—"}
                          </code>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="link-btn"
                            style={{ padding: 0, fontWeight: 700, color: "#0d6efd", textAlign: "left" }}
                            onClick={() => {
                              setDetailMonth(selectedDate.slice(0, 7));
                              setDetailMember(m);
                            }}
                          >
                            {m.name}
                          </button>
                          <div className="admin-note" style={{ marginTop: 2 }}>
                            {m.type === "intern" ? "Intern" : "Staff"} · {m.role || "—"}
                          </div>
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {w?.afternoon?.submittedAtDisplay ? (
                            <span className="badge bg-warning-subtle text-warning-emphasis" style={{ fontSize: "11px" }}>
                              <i className="bi bi-clock me-1"></i>{w.afternoon.submittedAtDisplay}
                            </span>
                          ) : (
                            <span className="text-muted" style={{ fontSize: "12px" }}>—</span>
                          )}
                        </td>
                        <td style={{ minWidth: 220 }}>
                          {w?.afternoon ? (
                            <div>
                              <div style={{ fontSize: "13px", color: "#0f172a", whiteSpace: "pre-wrap" }}>
                                {w.afternoon.summary}
                              </div>
                              {(w.afternoon.links || []).length > 0 && (
                                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6, alignItems: "center" }}>
                                  {w.afternoon.links.map((url, i) => (
                                    <a
                                      key={i}
                                      href={url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="badge bg-primary-subtle text-primary text-decoration-none"
                                      style={{ fontSize: "10.5px" }}
                                    >
                                      <i className="bi bi-link-45deg"></i> Link {i + 1}
                                    </a>
                                  ))}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted" style={{ fontSize: "12px" }}>Not submitted</span>
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {w?.evening?.submittedAtDisplay ? (
                            <span className="badge bg-primary-subtle text-primary" style={{ fontSize: "11px" }}>
                              <i className="bi bi-clock me-1"></i>{w.evening.submittedAtDisplay}
                            </span>
                          ) : (
                            <span className="text-muted" style={{ fontSize: "12px" }}>—</span>
                          )}
                        </td>
                        <td style={{ minWidth: 220 }}>
                          {w?.evening ? (
                            <div>
                              <div style={{ fontSize: "13px", color: "#0f172a", whiteSpace: "pre-wrap" }}>
                                {w.evening.summary}
                              </div>
                              {(w.evening.links || []).length > 0 && (
                                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6, alignItems: "center" }}>
                                  {w.evening.links.map((url, i) => (
                                    <a
                                      key={i}
                                      href={url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="badge bg-primary-subtle text-primary text-decoration-none"
                                      style={{ fontSize: "10.5px" }}
                                    >
                                      <i className="bi bi-link-45deg"></i> Link {i + 1}
                                    </a>
                                  ))}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted" style={{ fontSize: "12px" }}>Not submitted</span>
                          )}
                        </td>
                        <td>
                          {st ? (
                            <span
                              className="badge rounded-pill fw-semibold px-2 py-1"
                              style={{ background: st.bg, color: st.color, fontSize: "11px" }}
                            >
                              {st.label}
                            </span>
                          ) : (
                            <span className="text-muted" style={{ fontSize: "12px" }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Monthly Individual Summary Report */
        <div className="admin-offer-card">
          <div className="admin-gallery-toolbar" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div>
                <label className="form-label" style={{ fontWeight: 700, fontSize: "12px", margin: "0 0 4px" }}>
                  Report Month
                </label>
                <input
                  type="month"
                  className="form-control form-control-sm"
                  value={selectedMonth}
                  onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
                />
              </div>
              <div style={{ position: "relative", alignSelf: "flex-end" }}>
                <i
                  className="bi bi-search"
                  style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "#94a3b8" }}
                ></i>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Search staff or intern..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  style={{ paddingLeft: 34, width: 220 }}
                />
              </div>
            </div>
          </div>

          {!monthlyReport.rows.length ? (
            <div className="admin-empty">
              <i className="bi bi-calendar3"></i> No team members found for this filter.
            </div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Type</th>
                    <th>Logins</th>
                    <th>On-Time</th>
                    <th>Delay</th>
                    <th>WFH</th>
                    <th>Half Day</th>
                    <th>Leave</th>
                    <th>Absent</th>
                    <th>Early Logout</th>
                    <th>Hours Worked</th>
                    <th>Attendance %</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {monthlyPage.rows.map(({ member, counts, credit, totalWorkedMinutes, totalMarked, pct }) => (
                    <tr key={member.id}>
                      <td>
                        <strong>{member.name}</strong>
                        <p className="admin-note" style={{ margin: "2px 0 0" }}>
                          {member.role || "—"}
                        </p>
                      </td>
                      <td>
                        <span
                          className={`badge rounded-pill fw-semibold px-2 py-1 ${
                            member.type === "intern"
                              ? "bg-info-subtle text-info-emphasis"
                              : "bg-primary-subtle text-primary"
                          }`}
                          style={{ fontSize: "11px" }}
                        >
                          {member.type === "intern" ? "Intern" : "Staff"}
                        </span>
                      </td>
                      <td><strong className="text-primary">{counts.logins}</strong></td>
                      <td><strong className="text-success">{counts.present}</strong></td>
                      <td><strong className="text-warning-emphasis">{counts.late}</strong></td>
                      <td>{counts.wfh}</td>
                      <td>{counts["half-day"]}</td>
                      <td>{counts.leave}</td>
                      <td><strong className="text-danger">{counts.absent}</strong></td>
                      <td><strong className="text-warning-emphasis">{counts.earlyLogout}</strong></td>
                      <td><strong>{formatMinutesLabel(totalWorkedMinutes)}</strong></td>
                      <td style={{ minWidth: 150 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px", marginBottom: 4 }}>
                          <strong>{pct}%</strong>
                          <span className="text-muted">
                            {credit}/{totalMarked} days
                          </span>
                        </div>
                        <div className="finance-cat-track">
                          <div
                            className="finance-cat-fill"
                            style={{
                              width: `${pct}%`,
                              background: pct >= 85 ? "#16a34a" : pct >= 65 ? "#f59e0b" : "#dc2626",
                            }}
                          />
                        </div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ padding: "4px 10px", fontSize: "12px", whiteSpace: "nowrap" }}
                          onClick={() => {
                            setDetailMonth(selectedMonth);
                            setDetailMember(member);
                          }}
                        >
                          <i className="bi bi-person-lines-fill me-1"></i> Full Log
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <AdminTablePagination {...monthlyPage} />
            </div>
          )}
        </div>
      )}

      {/* Modal: Individual Member Detailed Attendance Profile */}
      {detailMember && memberDetailData && (
        <div className="admin-modal-overlay" onClick={() => setDetailMember(null)}>
          <div className="admin-modal-card" style={{ maxWidth: 920 }} onClick={(e) => e.stopPropagation()}>
            <div className="admin-modal-header">
              <div>
                <h4 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800 }}>
                  <i className="bi bi-person-badge-fill text-primary me-2"></i>
                  {detailMember.name} &mdash; Detailed Attendance
                </h4>
                <small style={{ color: "#64748b" }}>
                  {detailMember.type === "intern" ? "Intern" : "Staff"} · {detailMember.role || "Member"}
                  {detailMember.department ? ` · ${detailMember.department}` : ""}
                  {detailMember.email ? ` · ${detailMember.email}` : ""}
                  {detailMember.shift ? ` · Shift: ${detailMember.shift}` : ""}
                </small>
              </div>
              <button
                type="button"
                className="btn-close"
                onClick={() => setDetailMember(null)}
                aria-label="Close"
              ></button>
            </div>

            <div className="admin-modal-body">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <label className="form-label" style={{ margin: 0, fontWeight: 700, fontSize: "12.5px" }}>
                    Month:
                  </label>
                  <input
                    type="month"
                    className="form-control form-control-sm"
                    style={{ width: 165 }}
                    value={detailMonth}
                    onChange={(e) => e.target.value && setDetailMonth(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={spreadsheetBusy || !memberDetailData.rows.length}
                  onClick={exportMemberExcel}
                >
                  <i className="bi bi-file-earmark-excel me-1"></i> Export {detailMember.name} Excel
                </button>
              </div>

              <div className="offer-preview-summary" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", marginBottom: 16 }}>
                <div className="offer-summary-chip">
                  <span>Total Logins</span>
                  <strong style={{ color: "#0284c7" }}>{memberDetailData.present + memberDetailData.delay} days</strong>
                </div>
                <div className="offer-summary-chip">
                  <span>On-Time</span>
                  <strong style={{ color: "#16a34a" }}>{memberDetailData.present} days</strong>
                </div>
                <div className="offer-summary-chip">
                  <span>Delay (&gt;10:10 AM)</span>
                  <strong style={{ color: "#d97706" }}>{memberDetailData.delay} days</strong>
                </div>
                <div className="offer-summary-chip">
                  <span>Early Logout (&lt;5:50 PM)</span>
                  <strong style={{ color: "#b45309" }}>{memberDetailData.earlyLogout} times</strong>
                </div>
                <div className="offer-summary-chip">
                  <span>Leave / Absent</span>
                  <strong style={{ color: "#dc2626" }}>{memberDetailData.leaveOrAbsent} days</strong>
                </div>
                <div className="offer-summary-chip">
                  <span>Total Worked &amp; %</span>
                  <strong>{formatMinutesLabel(memberDetailData.workedMinutes)} ({memberDetailData.pct}%)</strong>
                </div>
              </div>

              {/* Today's / Selected Date Work Report Highlight */}
              <div
                style={{
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  borderRadius: 12,
                  padding: "14px 16px",
                  marginBottom: 18,
                }}
              >
                <div style={{ fontSize: "12.5px", fontWeight: 800, textTransform: "uppercase", color: "#0f172a", marginBottom: 10 }}>
                  <i className="bi bi-journal-check text-primary me-1"></i> Work Report ({memberDetailData.todayWork?.date || selectedDate})
                </div>
                <div className="portal-work-grid">
                  <div>
                    <div style={{ fontSize: "12px", fontWeight: 700, color: "#b45309", marginBottom: 4 }}>
                      <i className="bi bi-sun-fill me-1"></i> Afternoon Report{" "}
                      {memberDetailData.todayWork?.afternoon?.submittedAtDisplay
                        ? `(${memberDetailData.todayWork.afternoon.submittedAtDisplay})`
                        : ""}
                    </div>
                    {memberDetailData.todayWork?.afternoon ? (
                      <>
                        <p style={{ margin: "0 0 6px", fontSize: "13px", color: "#1e293b", whiteSpace: "pre-wrap" }}>
                          {memberDetailData.todayWork.afternoon.summary}
                        </p>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {(memberDetailData.todayWork.afternoon.links || []).map((url, i) => (
                            <a
                              key={i}
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="badge bg-primary-subtle text-primary text-decoration-none"
                            >
                              <i className="bi bi-link-45deg"></i> {url}
                            </a>
                          ))}
                        </div>
                      </>
                    ) : (
                      <span className="text-muted" style={{ fontSize: "12px" }}>No afternoon report submitted.</span>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: "12px", fontWeight: 700, color: "#1d4ed8", marginBottom: 4 }}>
                      <i className="bi bi-moon-stars-fill me-1"></i> Evening Report{" "}
                      {memberDetailData.todayWork?.evening?.submittedAtDisplay
                        ? `(${memberDetailData.todayWork.evening.submittedAtDisplay})`
                        : ""}
                    </div>
                    {memberDetailData.todayWork?.evening ? (
                      <>
                        <p style={{ margin: "0 0 6px", fontSize: "13px", color: "#1e293b", whiteSpace: "pre-wrap" }}>
                          {memberDetailData.todayWork.evening.summary}
                        </p>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {(memberDetailData.todayWork.evening.links || []).map((url, i) => (
                            <a
                              key={i}
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="badge bg-primary-subtle text-primary text-decoration-none"
                            >
                              <i className="bi bi-link-45deg"></i> {url}
                            </a>
                          ))}
                        </div>
                      </>
                    ) : (
                      <span className="text-muted" style={{ fontSize: "12px" }}>No evening report submitted.</span>
                    )}
                  </div>
                </div>
              </div>

              {!memberDetailData.rows.length ? (
                <div className="admin-empty">
                  <i className="bi bi-calendar2-x"></i> No attendance records for {detailMember.name} in {formatMonthLabel(detailMonth)}.
                </div>
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Status</th>
                        <th>Login / In</th>
                        <th>Logout / Out</th>
                        <th>Hours Worked</th>
                        <th>Flags</th>
                        <th>Source &amp; Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {memberDetailData.rows.map((r) => {
                        const st = STATUS_MAP[r.status] || STATUS_MAP.present;
                        const mins = calcWorkedMinutes(r.checkIn, r.checkOut, r.workedMinutes);
                        return (
                          <tr key={r.id}>
                            <td className="admin-date">{r.date}</td>
                            <td>
                              <span
                                className="badge rounded-pill fw-semibold px-2 py-1"
                                style={{ background: st.bg, color: st.color, fontSize: "11px" }}
                              >
                                {st.label}
                              </span>
                            </td>
                            <td><strong>{r.checkIn ? formatTime12h(r.checkIn, r.checkInDisplay) : "—"}</strong></td>
                            <td>{r.checkOut ? formatTime12h(r.checkOut, r.checkOutDisplay) : "—"}</td>
                            <td><strong>{formatMinutesLabel(mins)}</strong></td>
                            <td>
                              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                                {(r.status === "late" || r.isDelay) && (
                                  <span className="badge bg-warning-subtle text-warning-emphasis" style={{ fontSize: "10.5px" }}>
                                    Delay
                                  </span>
                                )}
                                {r.isEarlyLogout && (
                                  <span className="badge bg-danger-subtle text-danger" style={{ fontSize: "10.5px" }}>
                                    Early Logout
                                  </span>
                                )}
                                {r.autoLogout && (
                                  <span className="badge bg-info-subtle text-info-emphasis" style={{ fontSize: "10.5px" }}>
                                    Auto Logout (8 PM)
                                  </span>
                                )}
                                {!r.isDelay && r.status !== "late" && !r.isEarlyLogout && !r.autoLogout && "—"}
                              </div>
                            </td>
                            <td>
                              <span className="badge bg-light text-dark border me-1" style={{ fontSize: "10px" }}>
                                {r.markedBy === "self-portal" ? "Self Portal" : "Admin"}
                              </span>
                              <span className="admin-note">{r.note || ""}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="admin-modal-footer">
              <button type="button" className="btn btn-outline" onClick={() => setDetailMember(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
