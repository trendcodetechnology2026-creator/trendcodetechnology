import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  clearMemberSession,
  getMemberMe,
  getMemberToken,
  postMemberChangePassword,
  postMemberLogin,
  postMemberLogout,
  postMemberAskPermission,
  postMemberMarkAttendance,
  postMemberWorkReport,
  setMemberSession,
} from "../api.js";

const STATUS_BADGE = {
  present: { label: "Present", color: "#16a34a", bg: "#dcfce7" },
  late: { label: "Delay", color: "#d97706", bg: "#fef3c7" },
  "unofficial-leave": { label: "Unofficial Leave", color: "#dc2626", bg: "#fee2e2" },
  permission: { label: "Permission", color: "#7c3aed", bg: "#ede9fe" },
  wfh: { label: "WFH", color: "#0284c7", bg: "#e0f2fe" },
  "half-day": { label: "Half Day", color: "#7c3aed", bg: "#ede9fe" },
  leave: { label: "Leave", color: "#475569", bg: "#f1f5f9" },
  absent: { label: "Absent", color: "#dc2626", bg: "#fee2e2" },
};

function getIstDateStr() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function getNowMinutesIST() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const hh = Number(parts.find((p) => p.type === "hour")?.value || 0);
  const mm = Number(parts.find((p) => p.type === "minute")?.value || 0);
  return (hh === 24 ? 0 : hh) * 60 + mm;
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

export default function AttendancePortal() {
  const [checking, setChecking] = useState(true);
  const [member, setMember] = useState(null);
  const [loginTimeDisplay, setLoginTimeDisplay] = useState("");
  const [todayDate, setTodayDate] = useState("");
  const [todayRecord, setTodayRecord] = useState(null);
  const [history, setHistory] = useState([]);
  const [todayWorkReport, setTodayWorkReport] = useState(null);
  const [workReports, setWorkReports] = useState([]);

  // Work report form state (Afternoon & Evening)
  const [aftSummary, setAftSummary] = useState("");
  const [aftLinks, setAftLinks] = useState("");
  const [aftLinkDraft, setAftLinkDraft] = useState("");
  const [eveSummary, setEveSummary] = useState("");
  const [eveLinks, setEveLinks] = useState("");
  const [eveLinkDraft, setEveLinkDraft] = useState("");
  const [savingWorkSlot, setSavingWorkSlot] = useState("");

  // Login form state
  const [employeeId, setEmployeeId] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginSuccessMsg, setLoginSuccessMsg] = useState("");
  const [loginErr, setLoginErr] = useState("");

  // Change password state
  const [showChangePass, setShowChangePass] = useState(false);
  const [curPass, setCurPass] = useState("");
  const [newPass, setNewPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [savingPass, setSavingPass] = useState(false);

  // Attendance action state
  const [leaveNote, setLeaveNote] = useState("");
  const [marking, setMarking] = useState(false);
  const [showPermBox, setShowPermBox] = useState(false);
  const [permUntil, setPermUntil] = useState("15:00");
  const [permReason, setPermReason] = useState("");
  const [askingPerm, setAskingPerm] = useState(false);
  const [actionMsg, setActionMsg] = useState("");
  const [actionErr, setActionErr] = useState("");
  const [liveClock, setLiveClock] = useState(() =>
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
  const todayDateRef = useRef("");

  const loadPortal = useCallback(async () => {
    const token = getMemberToken();
    if (!token) {
      setChecking(false);
      return;
    }
    try {
      const data = await getMemberMe();
      const resolvedDate = data.todayDate || getIstDateStr();
      const isDateChanged = Boolean(todayDateRef.current && todayDateRef.current !== resolvedDate);
      const isInitial = !todayDateRef.current;
      todayDateRef.current = resolvedDate;
      setMember(data.member);
      setLoginTimeDisplay(data.loginTimeDisplay || "");
      setTodayDate(resolvedDate);
      setTodayRecord(data.todayRecord || null);
      setHistory(data.history || []);
      setTodayWorkReport(data.todayWorkReport || null);
      setWorkReports(data.workReports || []);
      if (data.todayWorkReport?.afternoon) {
        setAftSummary((prev) =>
          isDateChanged || isInitial || !prev ? data.todayWorkReport.afternoon.summary || "" : prev
        );
        setAftLinks((prev) =>
          isDateChanged || isInitial || !prev ? (data.todayWorkReport.afternoon.links || []).join("\n") : prev
        );
      } else if (isDateChanged) {
        setAftSummary("");
        setAftLinks("");
        setAftLinkDraft("");
      }
      if (data.todayWorkReport?.evening) {
        setEveSummary((prev) =>
          isDateChanged || isInitial || !prev ? data.todayWorkReport.evening.summary || "" : prev
        );
        setEveLinks((prev) =>
          isDateChanged || isInitial || !prev ? (data.todayWorkReport.evening.links || []).join("\n") : prev
        );
      } else if (isDateChanged) {
        setEveSummary("");
        setEveLinks("");
        setEveLinkDraft("");
      }
    } catch {
      clearMemberSession();
      setMember(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    loadPortal();
  }, [loadPortal]);

  useEffect(() => {
    const id = setInterval(() => {
      setLiveClock(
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
      const currentIstDate = getIstDateStr();
      if (todayDateRef.current && currentIstDate !== todayDateRef.current) {
        todayDateRef.current = currentIstDate;
        setTodayDate(currentIstDate);
        setTodayRecord(null);
        setTodayWorkReport(null);
        setAftSummary("");
        setAftLinks("");
        setAftLinkDraft("");
        setEveSummary("");
        setEveLinks("");
        setEveLinkDraft("");
        setLeaveNote("");
        setActionErr("");
        if (getMemberToken()) {
          setActionMsg(`New day started (${currentIstDate})! Login & today's work report are ready.`);
          loadPortal();
        }
      }
    }, 1000);
    return () => clearInterval(id);
  }, [loadPortal]);

  useEffect(() => {
    const syncIfLoggedIn = () => {
      if (getMemberToken()) loadPortal();
    };
    const bgId = setInterval(syncIfLoggedIn, 60 * 1000);
    const onFocus = () => syncIfLoggedIn();
    const onVisibility = () => {
      if (document.visibilityState === "visible") syncIfLoggedIn();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(bgId);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadPortal]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginErr("");
    setLoginSuccessMsg("");
    setLoggingIn(true);
    try {
      const res = await postMemberLogin({ employeeId: employeeId.trim(), password });
      setMemberSession(res.token, res.member);
      setLoginSuccessMsg(
        `Login Successful! Signed in at ${res.loginTimeDisplay || liveClock}.`
      );
      setLoginTimeDisplay(res.loginTimeDisplay || liveClock);
      setMember(res.member);
      setPassword("");
      await loadPortal();
    } catch (err) {
      setLoginErr(err.message || "Invalid Employee ID or password.");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleMark = async (action) => {
    if (action === "checkout" && getNowMinutesIST() < 17 * 60 + 50) {
      const proceed = window.confirm(
        "Standard logout time is after 5:50 PM. Logging out now will be marked as Early Logout. Do you want to continue?"
      );
      if (!proceed) return;
    }
    setMarking(true);
    setActionMsg("");
    setActionErr("");
    try {
      const res = await postMemberMarkAttendance({
        action,
        note: action === "leave" ? leaveNote.trim() : "",
      });
      setTodayRecord(res.record);
      setActionMsg(res.message || "Attendance updated!");
      if (action === "leave") setLeaveNote("");
      await loadPortal();
    } catch (err) {
      setActionErr(err.message || "Could not update attendance.");
    } finally {
      setMarking(false);
    }
  };

  const handleAskPermission = async (e) => {
    e.preventDefault();
    if (!permUntil) {
      setActionErr("Please select until what time you need delay permission.");
      return;
    }
    setAskingPerm(true);
    setActionMsg("");
    setActionErr("");
    try {
      const res = await postMemberAskPermission({
        untilTime: permUntil,
        reason: permReason.trim(),
      });
      if (res?.record) setTodayRecord(res.record);
      setActionMsg(res?.message || "Permission Asked! Waiting for Admin acceptance.");
      setShowPermBox(false);
      await loadPortal();
    } catch (err) {
      setActionErr(err.message || "Could not submit delay permission request.");
    } finally {
      setAskingPerm(false);
    }
  };

  const handleSaveWorkReport = async (slot) => {
    const summary = slot === "afternoon" ? aftSummary : eveSummary;
    const baseLinks = slot === "afternoon" ? aftLinks : eveLinks;
    const draftLink = (slot === "afternoon" ? aftLinkDraft : eveLinkDraft).trim();
    const combinedLinks = [baseLinks, draftLink].filter(Boolean).join("\n");
    setActionMsg("");
    setActionErr("");
    if (!summary.trim()) {
      setActionErr(`Please type your ${slot === "afternoon" ? "Afternoon" : "Evening"} work details first.`);
      return;
    }
    setSavingWorkSlot(slot);
    try {
      const res = await postMemberWorkReport({
        slot,
        summary: summary.trim(),
        links: combinedLinks,
      });
      if (res?.workReport) {
        setTodayWorkReport(res.workReport);
      }
      if (slot === "afternoon") setAftLinkDraft("");
      else setEveLinkDraft("");
      setActionMsg(res?.message || "Work report submitted!");
      await loadPortal();
    } catch (err) {
      setActionErr(err.message || "Failed to submit work report.");
    } finally {
      setSavingWorkSlot("");
    }
  };

  const addDraftLink = (slot) => {
    const raw = (slot === "afternoon" ? aftLinkDraft : eveLinkDraft).trim();
    if (!raw) return;
    const setter = slot === "afternoon" ? setAftLinks : setEveLinks;
    const clearDraft = slot === "afternoon" ? setAftLinkDraft : setEveLinkDraft;
    setter((prev) => {
      const items = String(prev || "")
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!items.includes(raw)) items.push(raw);
      return items.join("\n");
    });
    clearDraft("");
  };

  const removeLinkAt = (slot, index) => {
    const setter = slot === "afternoon" ? setAftLinks : setEveLinks;
    setter((prev) => {
      const items = String(prev || "")
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      items.splice(index, 1);
      return items.join("\n");
    });
  };

  const handleSignOut = () => {
    postMemberLogout().catch(() => {});
    clearMemberSession();
    setMember(null);
    setTodayRecord(null);
    setHistory([]);
    setLoginSuccessMsg("");
    setActionMsg("");
  };

  const monthlyStats = useMemo(() => {
    const curMonth = (todayDate || new Date().toISOString().slice(0, 10)).slice(0, 7);
    const rows = (history || []).filter(
      (r) => (r.month || String(r.date || "").slice(0, 7)) === curMonth
    );
    let present = 0;
    let delay = 0;
    let earlyLogout = 0;
    let leave = 0;
    let absent = 0;
    let workedMinutes = 0;
    rows.forEach((r) => {
      if (r.status === "present" || r.status === "wfh") present += 1;
      else if (r.status === "late") delay += 1;
      else if (r.status === "half-day") present += 0.5;
      else if (r.status === "leave") leave += 1;
      else if (r.status === "absent") absent += 1;
      if (r.isEarlyLogout) earlyLogout += 1;
      workedMinutes += calcWorkedMinutes(r.checkIn, r.checkOut, r.workedMinutes);
    });
    return { total: rows.length, present, delay, earlyLogout, leave, absent, workedMinutes };
  }, [history, todayDate]);

  const portalGraphDays = useMemo(() => {
    const map = new Map((history || []).map((r) => [r.date, r]));
    const base = new Date(todayDate || new Date().toISOString().slice(0, 10));
    const days = [];
    for (let i = 9; i >= 0; i -= 1) {
      const d = new Date(base);
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      const rec = map.get(iso);
      const mins = rec ? calcWorkedMinutes(rec.checkIn, rec.checkOut, rec.workedMinutes) : 0;
      const st = rec?.status || "";
      const color =
        st === "present" || st === "wfh"
          ? "#16a34a"
          : st === "late"
          ? "#f59e0b"
          : st === "half-day"
          ? "#7c3aed"
          : st === "leave"
          ? "#64748b"
          : st === "absent"
          ? "#ef4444"
          : "#cbd5e1";
      const hrs = Number((mins / 60).toFixed(1));
      days.push({
        date: iso,
        label: d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
        mins,
        hrsLabel: mins > 0 ? `${hrs}h` : st ? STATUS_BADGE[st]?.label || st : "—",
        heightPct: mins > 0 ? Math.min(100, Math.max(14, Math.round((mins / 540) * 100))) : st ? 20 : 6,
        color,
      });
    }
    return days;
  }, [history, todayDate]);

  if (checking) {
    return (
      <div className="section admin-guard">
        <div className="container" style={{ textAlign: "center" }}>
          <div className="admin-empty">
            <i className="bi bi-hourglass-split"></i> Loading Attendance Portal…
          </div>
        </div>
      </div>
    );
  }

  if (!member) {
    return (
      <div className="auth-wrap">
        <div className="auth-side">
          <img src="/tct-logo.png" alt="Trend Code Technology logo" className="brand-img" />
          <span className="eyebrow on-dark">Staff &amp; Intern Portal</span>
          <h1>Employee Attendance Login</h1>
          <p>
            Sign in with the Employee ID and password provided by your admin to mark your daily attendance or request leave.
          </p>
          <ul>
            <li><i className="bi bi-check-circle-fill"></i> One-tap daily attendance check-in</li>
            <li><i className="bi bi-check-circle-fill"></i> Automatic exact login timestamp tracking</li>
            <li><i className="bi bi-check-circle-fill"></i> Instant Today Leave marking &amp; history</li>
          </ul>
        </div>

        <div className="auth-main">
          <form className="form-card" onSubmit={handleLogin} noValidate>
            <h3>Staff &amp; Intern Attendance Login</h3>
            <p style={{ color: "var(--muted)", fontSize: 14.5, marginTop: -6 }}>
              Enter your assigned Employee ID and password to continue.
            </p>

            {loginSuccessMsg && (
              <div className="banner ok">
                <i className="bi bi-check-circle-fill me-1"></i> {loginSuccessMsg}
              </div>
            )}
            {loginErr && (
              <div className="banner err">
                <i className="bi bi-exclamation-triangle me-1"></i> {loginErr}
              </div>
            )}

            <div className="field">
              <label htmlFor="att-emp-id">Employee ID</label>
              <input
                id="att-emp-id"
                type="text"
                required
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value.toUpperCase())}
                placeholder="Enter your Employee ID"
                autoComplete="username"
              />
            </div>

            <div className="field">
              <label htmlFor="att-pass">Password</label>
              <div className="password-field">
                <input
                  id="att-pass"
                  type={showPassword ? "text" : "password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                />
                <button
                  className="password-toggle"
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  <i className={`bi ${showPassword ? "bi-eye-slash" : "bi-eye"}`} />
                </button>
              </div>
            </div>

            <button className="btn btn-primary btn-block btn-lg" disabled={loggingIn}>
              {loggingIn ? "Signing in…" : "Sign In to Attendance"}
            </button>

            <p className="form-note" style={{ textAlign: "center", marginTop: 14 }}>
              Admin login? <Link to="/login">Go to Admin Sign In</Link>
            </p>
          </form>
        </div>
      </div>
    );
  }

  const todayBadge = todayRecord ? STATUS_BADGE[todayRecord.status] || STATUS_BADGE.present : null;
  const isCheckedInToday =
    Boolean(todayRecord) &&
    !todayRecord.autoMarked &&
    (todayRecord.status === "present" ||
      todayRecord.status === "late" ||
      todayRecord.status === "wfh" ||
      todayRecord.status === "half-day") &&
    Boolean(todayRecord.checkIn);
  const isCheckedOutToday = Boolean(todayRecord?.checkOut);
  const isLeaveToday = todayRecord?.status === "leave";
  const isHalfDayToday = todayRecord?.status === "half-day";
  const nowMinutes = getNowMinutesIST();
  const isBeforeLogoutWindow = nowMinutes < 17 * 60 + 50;
  const isAfterDelayCutoff = nowMinutes > 10 * 60 + 10;
  const liveElapsedMinutes =
    isCheckedInToday && !isCheckedOutToday && todayRecord?.checkIn
      ? (() => {
          const m = String(todayRecord.checkIn).match(/^(\d{1,2}):(\d{2})$/);
          if (!m) return 0;
          const inMin = Number(m[1]) * 60 + Number(m[2]);
          return nowMinutes > inMin ? nowMinutes - inMin : 0;
        })()
      : 0;

  return (
    <section className="section" style={{ paddingTop: 42, paddingBottom: 64 }}>
      <div className="container" style={{ maxWidth: 880 }}>
        {/* Login Successful Banner */}
        <div className="banner ok" style={{ marginBottom: 20, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <span>
            <i className="bi bi-check-circle-fill me-2"></i>
            <strong>Login Successful!</strong> Welcome back, <strong>{member.name}</strong>
          </span>
          <span style={{ fontSize: "13px", fontWeight: 600 }}>
            <i className="bi bi-clock me-1"></i> Logged in at: {loginTimeDisplay || liveClock}
          </span>
        </div>

        {/* Premium Employee Profile Hero Card */}
        <div className="portal-profile-hero" style={{ marginBottom: 22 }}>
          <div className="portal-profile-top">
            <div className="portal-profile-identity">
              <div className="portal-avatar-frame">
                {member.photo ? (
                  <img src={member.photo} alt={member.name} className="portal-avatar-img" />
                ) : (
                  <div className="portal-avatar-fallback">
                    {String(member.name || "?")
                      .trim()
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((p) => p[0]?.toUpperCase() || "")
                      .join("") || "?"}
                  </div>
                )}
                <span className="portal-avatar-status" title="Active Team Member"></span>
              </div>

              <div>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
                  <span
                    className={`badge rounded-pill fw-semibold px-3 py-1 ${
                      member.type === "intern" ? "bg-warning-subtle text-warning-emphasis" : "bg-primary-subtle text-primary"
                    }`}
                  >
                    <i className={`bi ${member.type === "intern" ? "bi-mortarboard-fill" : "bi-briefcase-fill"} me-1`}></i>
                    {member.type === "intern" ? "Intern" : "Staff"}
                  </span>
                  {member.employeeId && (
                    <span className="portal-empid-pill">
                      <i className="bi bi-person-badge me-1"></i>
                      {member.employeeId}
                    </span>
                  )}
                </div>
                <h2 className="portal-profile-name">{member.name}</h2>
                <p className="portal-profile-role">
                  {member.role || "Team Member"}
                  {member.department ? ` · ${member.department}` : ""}
                </p>
              </div>
            </div>

            <div className="portal-profile-clock-box">
              <div className="portal-live-clock">{liveClock}</div>
              <div className="portal-live-date">
                <i className="bi bi-calendar3 me-1"></i>
                {todayDate || getIstDateStr()}
              </div>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap", marginTop: 10 }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => setShowChangePass((v) => !v)}
                >
                  <i className="bi bi-key-fill me-1"></i> Change Password
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={handleSignOut}>
                  <i className="bi bi-box-arrow-right me-1"></i> Sign Out
                </button>
              </div>
            </div>
          </div>

          <div className="portal-profile-details-grid">
            <div className="portal-detail-chip">
              <i className="bi bi-building"></i>
              <div>
                <span>Department</span>
                <strong>{member.department || "General"}</strong>
              </div>
            </div>
            <div className="portal-detail-chip">
              <i className="bi bi-telephone-fill"></i>
              <div>
                <span>Phone</span>
                <strong>{member.phone || "Not provided"}</strong>
              </div>
            </div>
            <div className="portal-detail-chip">
              <i className="bi bi-cake2-fill"></i>
              <div>
                <span>Date of Birth</span>
                <strong>{member.dob || "Not provided"}</strong>
              </div>
            </div>
            <div className="portal-detail-chip">
              <i className="bi bi-droplet-fill" style={{ color: "#dc2626", background: "#fee2e2" }}></i>
              <div>
                <span>Blood Group</span>
                <strong>{member.bloodGroup || "Not provided"}</strong>
              </div>
            </div>
            <div className="portal-detail-chip">
              <i className="bi bi-envelope-fill"></i>
              <div>
                <span>Email</span>
                <strong>{member.email || "Not provided"}</strong>
              </div>
            </div>
            <div className="portal-detail-chip">
              <i className="bi bi-clock-fill"></i>
              <div>
                <span>Shift Timing</span>
                <strong>{member.shift || "10:00 AM – 06:00 PM"}</strong>
              </div>
            </div>
            <div className="portal-detail-chip" style={{ gridColumn: "span 2" }}>
              <i className="bi bi-geo-alt-fill"></i>
              <div>
                <span>Address</span>
                <strong title={member.address || ""}>{member.address || "Not provided"}</strong>
              </div>
            </div>
          </div>
        </div>

        {/* Optional Self-Service Change Password Panel */}
        {showChangePass && (
          <div className="admin-offer-card" style={{ marginBottom: 22, borderColor: "#cbd5e1", background: "#f8fafc" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h4 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: "#0f172a" }}>
                <i className="bi bi-key-fill text-primary me-2"></i>Modify My Portal Password
              </h4>
              <button type="button" className="btn-close" onClick={() => setShowChangePass(false)} aria-label="Close" />
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setActionErr("");
                setActionMsg("");
                if (newPass !== confirmPass) {
                  setActionErr("New password and confirm password do not match.");
                  return;
                }
                setSavingPass(true);
                try {
                  const res = await postMemberChangePassword({
                    currentPassword: curPass,
                    newPassword: newPass,
                  });
                  setActionMsg(res?.message || "Password updated successfully!");
                  setCurPass("");
                  setNewPass("");
                  setConfirmPass("");
                  setShowChangePass(false);
                } catch (err) {
                  setActionErr(err.message || "Failed to update password.");
                } finally {
                  setSavingPass(false);
                }
              }}
              style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, alignItems: "end" }}
            >
              <div>
                <label className="form-label" style={{ fontSize: "12.5px", fontWeight: 600 }}>Current Password</label>
                <input
                  type="password"
                  className="form-control form-control-sm"
                  value={curPass}
                  onChange={(e) => setCurPass(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="form-label" style={{ fontSize: "12.5px", fontWeight: 600 }}>New Password (min 4)</label>
                <input
                  type="password"
                  className="form-control form-control-sm"
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  minLength={4}
                  required
                />
              </div>
              <div>
                <label className="form-label" style={{ fontSize: "12.5px", fontWeight: 600 }}>Confirm New Password</label>
                <input
                  type="password"
                  className="form-control form-control-sm"
                  value={confirmPass}
                  onChange={(e) => setConfirmPass(e.target.value)}
                  minLength={4}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingPass}>
                {savingPass ? "Saving..." : "Update Password"}
              </button>
            </form>
          </div>
        )}

        {/* Clean Action Center: Tap to Login, Tap to Logout & Today Leave */}
        <div className="admin-offer-card" style={{ marginBottom: 22 }}>
          <div style={{ textAlign: "center", marginBottom: 16 }}>
            <h3 style={{ margin: "0 0 6px", fontSize: "1.2rem", fontWeight: 800, color: "#0f172a" }}>
              Today&apos;s Attendance
            </h3>
            <p style={{ margin: "0 0 10px", fontSize: "13.5px", color: "#64748b" }}>
              Shift: <strong>10:00 AM – 06:00 PM</strong> &middot; Delay after <strong>10:10 AM</strong> &middot; Early Logout before <strong>5:50 PM</strong> &middot; Auto Logout at <strong>8:00 PM</strong>
            </p>
          </div>

          {actionMsg && (
            <div className="banner ok" style={{ marginBottom: 16 }}>
              <i className="bi bi-check-circle-fill me-2"></i> {actionMsg}
            </div>
          )}
          {actionErr && (
            <div className="banner warn" style={{ marginBottom: 16 }}>
              <i className="bi bi-exclamation-triangle-fill me-2"></i> {actionErr}
            </div>
          )}

          {todayRecord && todayBadge && (
            <div
              style={{
                background: todayBadge.bg,
                border: `1.5px solid ${todayBadge.color}`,
                borderRadius: 12,
                padding: "12px 16px",
                marginBottom: 18,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <strong style={{ color: todayBadge.color, fontSize: "14px" }}>
                <i className="bi bi-patch-check-fill me-2"></i>
                Today&apos;s Status:{" "}
                {todayRecord.permissionStatus === "accepted" && !todayRecord.checkIn
                  ? `Permission Accepted${todayRecord.permissionUntilDisplay ? ` (Until ${todayRecord.permissionUntilDisplay})` : ""}`
                  : todayRecord.permissionStatus === "asked" && !todayRecord.checkIn
                  ? `Permission Asked${todayRecord.permissionUntilDisplay ? ` (Until ${todayRecord.permissionUntilDisplay})` : ""}`
                  : todayBadge.label}
                {todayRecord.isEarlyLogout ? " · Early Logout" : ""}
              </strong>
              <span style={{ fontSize: "13px", color: "#1e293b", fontWeight: 600 }}>
                {todayRecord.checkIn
                  ? `Login: ${formatTime12h(todayRecord.checkIn, todayRecord.checkInDisplay)}`
                  : ""}
                {todayRecord.checkOut
                  ? ` · Logout: ${formatTime12h(todayRecord.checkOut, todayRecord.checkOutDisplay)}`
                  : ""}
                {calcWorkedMinutes(todayRecord.checkIn, todayRecord.checkOut, todayRecord.workedMinutes) > 0
                  ? ` · Worked: ${formatMinutesLabel(calcWorkedMinutes(todayRecord.checkIn, todayRecord.checkOut, todayRecord.workedMinutes))}`
                  : liveElapsedMinutes > 0
                  ? ` · Active: ${formatMinutesLabel(liveElapsedMinutes)}`
                  : ""}
              </span>
            </div>
          )}

          <div
            className="portal-action-grid"
            style={
              isCheckedInToday
                ? { gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))" }
                : undefined
            }
          >
            {/* Button 1: Tap to Login */}
            <button
              type="button"
              disabled={marking}
              onClick={() => handleMark("login")}
              className={`portal-punch-btn primary ${isCheckedInToday ? "done" : ""}`}
            >
              <i className={`bi ${isCheckedInToday ? "bi-check-circle-fill" : "bi-fingerprint"}`}></i>
              <div>
                <strong>
                  {isCheckedInToday
                    ? todayRecord?.status === "late"
                      ? "Logged In (Delay) ✓"
                      : "Logged In ✓"
                    : "Tap to Login"}
                </strong>
                <span>
                  {isCheckedInToday
                    ? `At ${formatTime12h(todayRecord.checkIn, todayRecord.checkInDisplay)}`
                    : isAfterDelayCutoff
                    ? `Mark Attendance (${liveClock} · Delay)`
                    : `Mark Present at ${liveClock}`}
                </span>
              </div>
            </button>

            {/* Button 2: Tap to Logout (prominent after login) */}
            {isCheckedInToday && (
              <button
                type="button"
                disabled={marking || isCheckedOutToday}
                onClick={() => handleMark("checkout")}
                className={`portal-punch-btn ${isCheckedOutToday ? "leave done" : "leave"}`}
                style={
                  !isCheckedOutToday && !isBeforeLogoutWindow
                    ? { background: "#ecfdf5", color: "#047857", borderColor: "#6ee7b7" }
                    : undefined
                }
              >
                <i className={`bi ${isCheckedOutToday ? "bi-check2-circle" : "bi-box-arrow-right"}`}></i>
                <div>
                  <strong>
                    {isCheckedOutToday
                      ? todayRecord?.isEarlyLogout
                        ? "Early Logout ✓"
                        : "Logged Out ✓"
                      : "Logout"}
                  </strong>
                  <span>
                    {isCheckedOutToday
                      ? `At ${formatTime12h(todayRecord.checkOut, todayRecord.checkOutDisplay)}`
                      : isBeforeLogoutWindow
                      ? "Before 05:50 PM (Early Logout)"
                      : `Punch Logout (${liveClock})`}
                  </span>
                </div>
              </button>
            )}

            {/* Button 3: Today Leave (before login) OR Half Day Leave (after login) */}
            <button
              type="button"
              disabled={marking || isLeaveToday || isHalfDayToday}
              onClick={() => handleMark(isCheckedInToday ? "half-day" : "leave")}
              className={`portal-punch-btn leave ${isLeaveToday || isHalfDayToday ? "done" : ""}`}
            >
              <i className="bi bi-calendar-x-fill"></i>
              <div>
                <strong>
                  {isHalfDayToday
                    ? "Half Day Leave ✓"
                    : isLeaveToday
                    ? "Leave Marked ✓"
                    : isCheckedInToday
                    ? "Half Day Leave"
                    : "Today Leave"}
                </strong>
                <span>
                  {isCheckedInToday
                    ? "Already logged in — Half Day only"
                    : "Mark full-day Leave for today"}
                </span>
              </div>
            </button>
          </div>

          <div style={{ marginTop: 14 }}>
            <div className="admin-preset-pills" style={{ marginBottom: 8 }}>
              {["Sick Leave", "Personal Work", "Emergency", "Family Function"].map((reason) => (
                <button
                  key={reason}
                  type="button"
                  className={`admin-preset-pill ${leaveNote === reason ? "active" : ""}`}
                  onClick={() => setLeaveNote(reason)}
                >
                  {reason}
                </button>
              ))}
            </div>
            <input
              type="text"
              className="form-control form-control-sm"
              placeholder="Optional leave reason / note (if taking Today Leave)..."
              value={leaveNote}
              onChange={(e) => setLeaveNote(e.target.value)}
            />
          </div>

          {/* Delay Permission Request Section (shown before login/leave) */}
          {!isCheckedInToday && !isLeaveToday && !isHalfDayToday && (
            <div
              style={{
                marginTop: 16,
                padding: "14px 16px",
                borderRadius: 12,
                background:
                  todayRecord?.permissionStatus === "accepted"
                    ? "#ecfdf5"
                    : todayRecord?.permissionStatus === "asked"
                    ? "#f5f3ff"
                    : "#f8fafc",
                border:
                  todayRecord?.permissionStatus === "accepted"
                    ? "1.5px solid #6ee7b7"
                    : todayRecord?.permissionStatus === "asked"
                    ? "1.5px solid #c4b5fd"
                    : "1px solid #e2e8f0",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div>
                  <strong style={{ fontSize: "13.5px", color: "#0f172a" }}>
                    <i className="bi bi-clock-history text-primary me-2"></i>
                    {todayRecord?.permissionStatus === "accepted"
                      ? `Permission Accepted (Until ${todayRecord.permissionUntilDisplay || todayRecord.permissionUntil})`
                      : todayRecord?.permissionStatus === "asked"
                      ? `Permission Asked (Until ${todayRecord.permissionUntilDisplay || todayRecord.permissionUntil}) — Pending Admin Acceptance`
                      : "Coming Late Today? Ask Delay Permission"}
                  </strong>
                  <div style={{ fontSize: "12px", color: "#64748b", marginTop: 2 }}>
                    {todayRecord?.permissionStatus === "accepted"
                      ? "Your delay permission is approved. Tap to Login when you arrive."
                      : todayRecord?.permissionStatus === "asked"
                      ? "Admin has been notified by email. Status will update to Permission Accepted once approved."
                      : "Without permission, no login after 12:00 PM is automatically marked Unofficial Leave."}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => setShowPermBox((v) => !v)}
                >
                  <i className="bi bi-send-check me-1"></i>
                  {showPermBox
                    ? "Close"
                    : todayRecord?.permissionStatus === "asked"
                    ? "Update Permission Time"
                    : "Ask Permission"}
                </button>
              </div>

              {showPermBox && (
                <form onSubmit={handleAskPermission} style={{ marginTop: 12, paddingTop: 12, borderTop: "1px dashed #cbd5e1" }}>
                  <div style={{ marginBottom: 8 }}>
                    <label className="form-label" style={{ fontSize: "12px", marginBottom: 6 }}>
                      Permission Until What Time?
                    </label>
                    <div className="admin-preset-pills" style={{ marginBottom: 8 }}>
                      {[
                        { val: "12:30", label: "12:30 PM" },
                        { val: "13:00", label: "01:00 PM" },
                        { val: "14:00", label: "02:00 PM" },
                        { val: "15:00", label: "03:00 PM" },
                        { val: "16:00", label: "04:00 PM" },
                        { val: "17:00", label: "05:00 PM" },
                      ].map((p) => (
                        <button
                          key={p.val}
                          type="button"
                          className={`admin-preset-pill ${permUntil === p.val ? "active" : ""}`}
                          onClick={() => setPermUntil(p.val)}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <input
                      type="time"
                      className="form-control form-control-sm"
                      style={{ width: 150 }}
                      value={permUntil}
                      onChange={(e) => setPermUntil(e.target.value)}
                      required
                    />
                    <input
                      type="text"
                      className="form-control form-control-sm"
                      style={{ flex: 1, minWidth: 200 }}
                      placeholder="Reason for coming late (optional)..."
                      value={permReason}
                      onChange={(e) => setPermReason(e.target.value)}
                    />
                    <button type="submit" className="btn btn-primary btn-sm" disabled={askingPerm}>
                      <i className="bi bi-send-fill me-1"></i>
                      {askingPerm ? "Sending..." : "Ask Permission"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Today's Work Report: Afternoon & Evening + Links */}
        <div className="admin-offer-card" style={{ marginBottom: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 16 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#0f172a" }}>
                <i className="bi bi-journal-check text-primary me-2"></i>Today&apos;s Work Report
              </h3>
              <p style={{ margin: "2px 0 0", fontSize: "13px", color: "#64748b" }}>
                Submit your Afternoon &amp; Evening work updates with reference links. Exact live submission time is recorded automatically.
              </p>
            </div>
            <span className="badge bg-primary-subtle text-primary px-3 py-2 rounded-pill" style={{ fontSize: "12px" }}>
              <i className="bi bi-clock me-1"></i> Live Time: {liveClock}
            </span>
          </div>

          <div className="portal-work-grid">
            {/* Afternoon Work Report */}
            <div className="work-report-card afternoon">
              <div className="work-report-head">
                <div className="work-report-title">
                  <span className="work-slot-icon afternoon">
                    <i className="bi bi-sun-fill"></i>
                  </span>
                  <div>
                    <strong>Afternoon Work Report</strong>
                    <small>Mid-day progress &amp; completed tasks</small>
                  </div>
                </div>
                {todayWorkReport?.afternoon?.submittedAtDisplay ? (
                  <span className="badge bg-success-subtle text-success" style={{ fontSize: "11px" }}>
                    <i className="bi bi-check2-circle me-1"></i>
                    {todayWorkReport.afternoon.submittedAtDisplay}
                  </span>
                ) : (
                  <span className="badge bg-warning-subtle text-warning-emphasis" style={{ fontSize: "11px" }}>
                    Pending
                  </span>
                )}
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px", margin: 0 }}>
                    What work did you do? <span className="text-danger">*</span>
                  </label>
                  <small className="text-muted" style={{ fontSize: "11px" }}>{aftSummary.length} chars</small>
                </div>
                <textarea
                  className="form-control"
                  rows={4}
                  placeholder="Type your afternoon tasks, progress, modules completed..."
                  value={aftSummary}
                  onChange={(e) => setAftSummary(e.target.value)}
                />
              </div>

              <div>
                <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                  Share Links <span className="text-muted" style={{ fontWeight: 400 }}>(GitHub, Docs, Figma, Live URL)</span>
                </label>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    type="url"
                    className="form-control form-control-sm"
                    placeholder="https://github.com/..."
                    value={aftLinkDraft}
                    onChange={(e) => setAftLinkDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addDraftLink("afternoon");
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ whiteSpace: "nowrap" }}
                    onClick={() => addDraftLink("afternoon")}
                  >
                    <i className="bi bi-plus-lg me-1"></i>Add
                  </button>
                </div>
                {String(aftLinks || "").trim() && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    {String(aftLinks)
                      .split(/[\n,]+/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .map((url, idx) => (
                        <span key={idx} className="work-link-chip">
                          <a href={url.startsWith("http") ? url : `https://${url}`} target="_blank" rel="noopener noreferrer">
                            <i className="bi bi-link-45deg me-1"></i>
                            {url.replace(/^https?:\/\//i, "").slice(0, 26)}
                          </a>
                          <button type="button" onClick={() => removeLinkAt("afternoon", idx)} aria-label="Remove link">
                            ×
                          </button>
                        </span>
                      ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ marginTop: "auto" }}
                disabled={savingWorkSlot === "afternoon"}
                onClick={() => handleSaveWorkReport("afternoon")}
              >
                {savingWorkSlot === "afternoon" ? (
                  "Submitting..."
                ) : todayWorkReport?.afternoon ? (
                  <>
                    <i className="bi bi-arrow-repeat me-1"></i> Update Afternoon Report ({liveClock})
                  </>
                ) : (
                  <>
                    <i className="bi bi-send-fill me-1"></i> Submit Afternoon Report ({liveClock})
                  </>
                )}
              </button>
            </div>

            {/* Evening Work Report */}
            <div className="work-report-card evening">
              <div className="work-report-head">
                <div className="work-report-title">
                  <span className="work-slot-icon evening">
                    <i className="bi bi-moon-stars-fill"></i>
                  </span>
                  <div>
                    <strong>Evening Work Report</strong>
                    <small>End-of-day completion &amp; summary</small>
                  </div>
                </div>
                {todayWorkReport?.evening?.submittedAtDisplay ? (
                  <span className="badge bg-success-subtle text-success" style={{ fontSize: "11px" }}>
                    <i className="bi bi-check2-circle me-1"></i>
                    {todayWorkReport.evening.submittedAtDisplay}
                  </span>
                ) : (
                  <span className="badge bg-secondary-subtle text-secondary" style={{ fontSize: "11px" }}>
                    Pending
                  </span>
                )}
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px", margin: 0 }}>
                    End-of-day completed work <span className="text-danger">*</span>
                  </label>
                  <small className="text-muted" style={{ fontSize: "11px" }}>{eveSummary.length} chars</small>
                </div>
                <textarea
                  className="form-control"
                  rows={4}
                  placeholder="Type your evening completed work, deployments, or blockers..."
                  value={eveSummary}
                  onChange={(e) => setEveSummary(e.target.value)}
                />
              </div>

              <div>
                <label className="form-label" style={{ fontWeight: 600, fontSize: "12.5px" }}>
                  Share Links <span className="text-muted" style={{ fontWeight: 400 }}>(GitHub, Docs, Figma, Live URL)</span>
                </label>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    type="url"
                    className="form-control form-control-sm"
                    placeholder="https://github.com/..."
                    value={eveLinkDraft}
                    onChange={(e) => setEveLinkDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addDraftLink("evening");
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ whiteSpace: "nowrap" }}
                    onClick={() => addDraftLink("evening")}
                  >
                    <i className="bi bi-plus-lg me-1"></i>Add
                  </button>
                </div>
                {String(eveLinks || "").trim() && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    {String(eveLinks)
                      .split(/[\n,]+/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .map((url, idx) => (
                        <span key={idx} className="work-link-chip">
                          <a href={url.startsWith("http") ? url : `https://${url}`} target="_blank" rel="noopener noreferrer">
                            <i className="bi bi-link-45deg me-1"></i>
                            {url.replace(/^https?:\/\//i, "").slice(0, 26)}
                          </a>
                          <button type="button" onClick={() => removeLinkAt("evening", idx)} aria-label="Remove link">
                            ×
                          </button>
                        </span>
                      ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ marginTop: "auto" }}
                disabled={savingWorkSlot === "evening"}
                onClick={() => handleSaveWorkReport("evening")}
              >
                {savingWorkSlot === "evening" ? (
                  "Submitting..."
                ) : todayWorkReport?.evening ? (
                  <>
                    <i className="bi bi-arrow-repeat me-1"></i> Update Evening Report ({liveClock})
                  </>
                ) : (
                  <>
                    <i className="bi bi-send-fill me-1"></i> Submit Evening Report ({liveClock})
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* My Work Reports Excel Sheet */}
        <div className="admin-offer-card" style={{ marginBottom: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
            <div>
              <h4 style={{ margin: 0, fontSize: "1.05rem", fontWeight: 700, color: "#0f172a" }}>
                <i className="bi bi-file-earmark-spreadsheet-fill text-success me-2"></i>My Work Report Sheet (Excel View)
              </h4>
              <small className="text-muted">Date, Afternoon Time &amp; Work, Evening Time &amp; Work</small>
            </div>
            <span className="badge bg-success-subtle text-success px-2.5 py-1 rounded-pill" style={{ fontSize: "11.5px" }}>
              {workReports.length} days logged
            </span>
          </div>

          {!workReports.length ? (
            <div className="admin-empty">
              <i className="bi bi-file-earmark-spreadsheet"></i> No work reports submitted yet. Submit your Afternoon or Evening work report above!
            </div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table excel-sheet-table">
                <thead>
                  <tr>
                    <th style={{ width: 42 }}>#</th>
                    <th>Date</th>
                    <th>Afternoon Time</th>
                    <th>Afternoon Work &amp; Links</th>
                    <th>Evening Time</th>
                    <th>Evening Work &amp; Links</th>
                  </tr>
                </thead>
                <tbody>
                  {workReports.map((w, idx) => (
                    <tr key={w.id || w.date}>
                      <td style={{ textAlign: "center", fontWeight: 700, color: "#64748b" }}>{idx + 1}</td>
                      <td className="admin-date" style={{ fontWeight: 700 }}>{w.date}</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {w.afternoon?.submittedAtDisplay ? (
                          <span className="badge bg-warning-subtle text-warning-emphasis" style={{ fontSize: "11px" }}>
                            {w.afternoon.submittedAtDisplay}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td style={{ minWidth: 210 }}>
                        {w.afternoon ? (
                          <div>
                            <div style={{ fontSize: "13px", color: "#0f172a", whiteSpace: "pre-wrap" }}>
                              {w.afternoon.summary}
                            </div>
                            {(w.afternoon.links || []).length > 0 && (
                              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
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
                          <span className="text-muted" style={{ fontSize: "12px" }}>—</span>
                        )}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {w.evening?.submittedAtDisplay ? (
                          <span className="badge bg-primary-subtle text-primary" style={{ fontSize: "11px" }}>
                            {w.evening.submittedAtDisplay}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td style={{ minWidth: 210 }}>
                        {w.evening ? (
                          <div>
                            <div style={{ fontSize: "13px", color: "#0f172a", whiteSpace: "pre-wrap" }}>
                              {w.evening.summary}
                            </div>
                            {(w.evening.links || []).length > 0 && (
                              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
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
                          <span className="text-muted" style={{ fontSize: "12px" }}>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Employee 10-Day Attendance & Hours Graph */}
        <div className="admin-offer-card" style={{ marginBottom: 22, padding: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
            <div>
              <h4 style={{ margin: 0, fontSize: "1rem", fontWeight: 700, color: "#0f172a" }}>
                <i className="bi bi-bar-chart-fill text-primary me-2"></i>My 10-Day Attendance &amp; Hours Graph
              </h4>
              <small className="text-muted">Daily hours worked and attendance status</small>
            </div>
            <div style={{ display: "flex", gap: 10, fontSize: "11px", fontWeight: 700, flexWrap: "wrap" }}>
              <span style={{ color: "#16a34a" }}>● Present</span>
              <span style={{ color: "#f59e0b" }}>● Delay</span>
              <span style={{ color: "#7c3aed" }}>● Half Day</span>
              <span style={{ color: "#64748b" }}>● Leave</span>
            </div>
          </div>

          <div className="finance-bar-chart" style={{ height: 175 }}>
            {portalGraphDays.map((d) => (
              <div key={d.date} className="finance-bar-col" style={{ cursor: "default" }} title={`${d.label}: ${d.hrsLabel}`}>
                <span className="finance-bar-amt">{d.hrsLabel}</span>
                <div className="finance-bar-track">
                  <div className="finance-bar-fill" style={{ height: `${d.heightPct}%`, background: d.color }} />
                </div>
                <span className="finance-bar-lbl">{d.label}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Monthly Summary & History */}
        <div className="admin-offer-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
            <h4 style={{ margin: 0, fontSize: "1.05rem", fontWeight: 700, color: "#0f172a" }}>
              <i className="bi bi-clock-history text-primary me-2"></i> My Attendance History
            </h4>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: "12px", fontWeight: 700 }}>
              <span className="badge bg-success-subtle text-success px-2 py-1">Present: {monthlyStats.present}</span>
              <span className="badge bg-warning-subtle text-warning-emphasis px-2 py-1">Delay: {monthlyStats.delay}</span>
              <span className="badge bg-danger-subtle text-danger px-2 py-1">Early Out: {monthlyStats.earlyLogout}</span>
              <span className="badge bg-secondary-subtle text-secondary px-2 py-1">Leave: {monthlyStats.leave}</span>
              <span className="badge bg-primary-subtle text-primary px-2 py-1">
                Worked: {formatMinutesLabel(monthlyStats.workedMinutes)}
              </span>
            </div>
          </div>

          {!history.length ? (
            <div className="admin-empty">
              <i className="bi bi-calendar2"></i> No attendance records yet. Tap <strong>Tap to Login</strong> above to record today!
            </div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Login Time</th>
                    <th>Logout Time</th>
                    <th>Hours Worked</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((r) => {
                    const st = STATUS_BADGE[r.status] || STATUS_BADGE.present;
                    const mins = calcWorkedMinutes(r.checkIn, r.checkOut, r.workedMinutes);
                    return (
                      <tr key={r.id}>
                        <td className="admin-date">{r.date}</td>
                        <td>
                          <span
                            className="badge rounded-pill fw-semibold px-2 py-1"
                            style={{ background: st.bg, color: st.color, fontSize: "11.5px" }}
                          >
                            {st.label}
                          </span>
                        </td>
                        <td><strong>{r.checkIn ? formatTime12h(r.checkIn, r.checkInDisplay) : "—"}</strong></td>
                        <td>
                          {r.checkOut ? formatTime12h(r.checkOut, r.checkOutDisplay) : "—"}
                          {r.isEarlyLogout && (
                            <span
                              className="badge bg-warning-subtle text-warning-emphasis ms-2"
                              style={{ fontSize: "10px" }}
                            >
                              Early Logout
                            </span>
                          )}
                          {r.autoLogout && (
                            <span
                              className="badge bg-info-subtle text-info-emphasis ms-2"
                              style={{ fontSize: "10px" }}
                            >
                              Auto Logout
                            </span>
                          )}
                        </td>
                        <td><strong>{formatMinutesLabel(mins)}</strong></td>
                        <td><span className="admin-note">{r.note || "—"}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
