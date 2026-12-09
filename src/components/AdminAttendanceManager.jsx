import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";

const STATUS_OPTIONS = [
  { id: "present", label: "Present", short: "P", color: "#16a34a", bg: "#dcfce7" },
  { id: "late", label: "Delay", short: "D", color: "#d97706", bg: "#fef3c7" },
  { id: "wfh", label: "WFH", short: "W", color: "#0284c7", bg: "#e0f2fe" },
  { id: "half-day", label: "Half Day", short: "HD", color: "#7c3aed", bg: "#ede9fe" },
  { id: "leave", label: "Leave", short: "LV", color: "#475569", bg: "#f1f5f9" },
  { id: "absent", label: "Absent", short: "A", color: "#dc2626", bg: "#fee2e2" },
];

const STATUS_MAP = Object.fromEntries(STATUS_OPTIONS.map((s) => [s.id, s]));

function getInitials(name) {
  const parts = String(name || "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || "").join("") || "?";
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
  onAddMember,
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
  const [liveIstTime, setLiveIstTime] = useState(() =>
    new Date()
      .toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
      })
      .toUpperCase()
  );

  useEffect(() => {
    const id = setInterval(() => {
      setLiveIstTime(
        new Date()
          .toLocaleTimeString("en-IN", {
            timeZone: "Asia/Kolkata",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: true,
          })
          .toUpperCase()
      );
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Draft map for daily edits: { [memberId]: { status, checkIn, checkOut, note } }
  const [drafts, setDrafts] = useState({});
  const [savingAll, setSavingAll] = useState(false);
  const [savingMemberId, setSavingMemberId] = useState("");

  // Add / Edit Member form
  const [showMemberForm, setShowMemberForm] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState("");
  const [mName, setMName] = useState("");
  const [mType, setMType] = useState("staff");
  const [mRole, setMRole] = useState("");
  const [mDepartment, setMDepartment] = useState("");
  const [mPhone, setMPhone] = useState("");
  const [mEmail, setMEmail] = useState("");
  const [mPassword, setMPassword] = useState("");
  const [showMPassword, setShowMPassword] = useState(false);
  const [mShift, setMShift] = useState("10:00 AM – 06:00 PM");
  const [savingMember, setSavingMember] = useState(false);

  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  // Sync drafts whenever selectedDate or records change
  useEffect(() => {
    const dayRecords = (records || []).filter((r) => r.date === selectedDate);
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
      };
    });
    setDrafts(byMember);
  }, [records, selectedDate]);

  const resetMemberForm = () => {
    setEditingMemberId("");
    setMName("");
    setMType(groupFilter === "intern" ? "intern" : "staff");
    setMRole("");
    setMDepartment("");
    setMPhone("");
    setMEmail("");
    setMPassword("");
    setShowMPassword(false);
    setMShift("10:00 AM – 06:00 PM");
    setShowMemberForm(false);
  };

  const startEditMember = (m) => {
    setEditingMemberId(m.id);
    setMName(m.name || "");
    setMType(m.type === "intern" ? "intern" : "staff");
    setMRole(m.role || "");
    setMDepartment(m.department || "");
    setMPhone(m.phone || "");
    setMEmail(m.email || "");
    setMPassword("");
    setShowMPassword(false);
    setMShift(m.shift || "10:00 AM – 06:00 PM");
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
        name: mName.trim(),
        type: mType,
        role: mRole.trim(),
        department: mDepartment.trim(),
        phone: mPhone.trim(),
        email: mEmail.trim(),
        ...(mPassword ? { password: mPassword } : {}),
        shift: mShift.trim(),
      };
      if (editingMemberId) {
        await onUpdateMember(editingMemberId, payload);
        setSuccessMsg(`Updated ${mType === "intern" ? "Intern" : "Staff"} "${payload.name}".`);
      } else {
        await onAddMember(payload);
        setSuccessMsg(`Added ${mType === "intern" ? "Intern" : "Staff"} "${payload.name}" to attendance roster.`);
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
    (records || [])
      .filter((r) => r.date === selectedDate)
      .forEach((r) => dayMap.set(r.memberId, r));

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
  }, [members, records, selectedDate]);

  // Monthly individual stats for selectedMonth
  const monthlyReport = useMemo(() => {
    const monthRecs = (records || []).filter(
      (r) => (r.month || String(r.date || "").slice(0, 7)) === selectedMonth
    );
    const byMember = new Map();
    monthRecs.forEach((r) => {
      if (!byMember.has(r.memberId)) byMember.set(r.memberId, []);
      byMember.get(r.memberId).push(r);
    });

    const rows = filteredMembers.map((m) => {
      const list = byMember.get(m.id) || [];
      const counts = {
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

    const avgPct =
      rows.filter((r) => r.totalMarked > 0).length > 0
        ? Math.round(
            rows
              .filter((r) => r.totalMarked > 0)
              .reduce((s, r) => s + r.pct, 0) /
              rows.filter((r) => r.totalMarked > 0).length
          )
        : 0;

    return { rows, avgPct, totalMonthEntries: monthRecs.length };
  }, [filteredMembers, records, selectedMonth]);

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

  // Individual member detail records for detailModal
  const memberDetailData = useMemo(() => {
    if (!detailMember) return null;
    const rows = (records || [])
      .filter(
        (r) =>
          r.memberId === detailMember.id &&
          (r.month || String(r.date || "").slice(0, 7)) === detailMonth
      )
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
    return { rows, present, delay, earlyLogout, leaveOrAbsent, workedMinutes, pct };
  }, [detailMember, detailMonth, records]);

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

  const exportMonthlyExcel = () => {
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
      Present: r.counts.present,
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
  };

  const exportDailyExcel = () => {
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
  };

  const exportMemberExcel = () => {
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
              className="btn btn-primary btn-sm"
              onClick={() => {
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
              onClick={viewMode === "daily" ? exportDailyExcel : exportMonthlyExcel}
            >
              <i className="bi bi-file-earmark-excel me-1"></i>{" "}
              {viewMode === "daily" ? "Export Daily Excel" : "Export Monthly Excel"}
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
            <span>&middot; Auto-Delay: <strong>&gt; 10:10 AM</strong> (Mon–Sat)</span>
            <span>&middot; Early Logout: <strong>&lt; 05:50 PM</strong></span>
            <span>&middot; Auto-Logout: <strong>08:00 PM</strong></span>
          </div>
          <strong style={{ fontVariantNumeric: "tabular-nums" }}>
            <i className="bi bi-clock me-1"></i> IST: {liveIstTime}
          </strong>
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
                Login Email ID
              </label>
              <input
                type="email"
                className="form-control"
                placeholder="employee@trendcode.com"
                value={mEmail}
                onChange={(e) => setMEmail(e.target.value)}
              />
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                {editingMemberId ? "New Password (Optional)" : "Portal Password"}
              </label>
              <div style={{ position: "relative" }}>
                <input
                  type={showMPassword ? "text" : "password"}
                  className="form-control"
                  style={{ paddingRight: 38 }}
                  placeholder={editingMemberId ? "Leave blank to keep current" : "Min 4 characters"}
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
                  {dailyFilteredMembers.map((m) => {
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
                              <strong>{m.name}</strong>
                              {m.hasLogin && (
                                <span
                                  className="badge bg-success-subtle text-success ms-2"
                                  style={{ fontSize: "10px" }}
                                  title={`Portal Login: ${m.email}`}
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
                              {draft.autoMarked && !draft.checkIn ? "Auto-Marked" : "Saved"}: {activeMeta.label}
                              {draft.markedBy === "self-portal"
                                ? " · Self Portal"
                                : draft.markedBy === "auto-rule"
                                ? " · Auto (10:10 AM)"
                                : draft.markedBy
                                ? " · Admin"
                                : ""}
                            </small>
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
                    <th>Present</th>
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
                  {monthlyReport.rows.map(({ member, counts, credit, totalWorkedMinutes, totalMarked, pct }) => (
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
                  disabled={!memberDetailData.rows.length}
                  onClick={exportMemberExcel}
                >
                  <i className="bi bi-file-earmark-excel me-1"></i> Export {detailMember.name} Excel
                </button>
              </div>

              <div className="offer-preview-summary" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", marginBottom: 16 }}>
                <div className="offer-summary-chip">
                  <span>Present</span>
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
