import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  clearMemberSession,
  getMemberMe,
  getMemberToken,
  postMemberLogin,
  postMemberLogout,
  postMemberMarkAttendance,
  setMemberSession,
} from "../api.js";

const STATUS_BADGE = {
  present: { label: "Present", color: "#16a34a", bg: "#dcfce7" },
  late: { label: "Delay", color: "#d97706", bg: "#fef3c7" },
  wfh: { label: "WFH", color: "#0284c7", bg: "#e0f2fe" },
  "half-day": { label: "Half Day", color: "#7c3aed", bg: "#ede9fe" },
  leave: { label: "Leave", color: "#475569", bg: "#f1f5f9" },
  absent: { label: "Absent", color: "#dc2626", bg: "#fee2e2" },
};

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

  // Login form state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginSuccessMsg, setLoginSuccessMsg] = useState("");
  const [loginErr, setLoginErr] = useState("");

  // Attendance action state
  const [leaveNote, setLeaveNote] = useState("");
  const [marking, setMarking] = useState(false);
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
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const loadPortal = async () => {
    const token = getMemberToken();
    if (!token) {
      setChecking(false);
      return;
    }
    try {
      const data = await getMemberMe();
      setMember(data.member);
      setLoginTimeDisplay(data.loginTimeDisplay || "");
      setTodayDate(data.todayDate || "");
      setTodayRecord(data.todayRecord || null);
      setHistory(data.history || []);
    } catch {
      clearMemberSession();
      setMember(null);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    loadPortal();
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginErr("");
    setLoginSuccessMsg("");
    setLoggingIn(true);
    try {
      const res = await postMemberLogin({ email: email.trim(), password });
      setMemberSession(res.token, res.member);
      setLoginSuccessMsg(
        `Login Successful! Signed in at ${res.loginTimeDisplay || liveClock}.`
      );
      setLoginTimeDisplay(res.loginTimeDisplay || liveClock);
      setMember(res.member);
      setPassword("");
      await loadPortal();
    } catch (err) {
      setLoginErr(err.message || "Invalid email or password.");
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
            Sign in with the email and password provided by your admin to mark your daily attendance or request leave.
          </p>
          <ul>
            <li><i className="bi bi-check-circle-fill"></i> One-tap daily attendance check-in</li>
            <li><i className="bi bi-check-circle-fill"></i> Automatic exact login timestamp tracking</li>
            <li><i className="bi bi-check-circle-fill"></i> Instant Today Leave marking &amp; history</li>
          </ul>
        </div>

        <div className="auth-main">
          <form className="form-card" onSubmit={handleLogin} noValidate>
            <h3>Attendance Sign In</h3>
            <p style={{ color: "var(--muted)", fontSize: 14.5, marginTop: -6 }}>
              Enter your staff or intern login credentials.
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
              <label htmlFor="att-email">Login Email</label>
              <input
                id="att-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@trendcode.com"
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
                  placeholder="••••••••"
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

        {/* Member Header Card */}
        <div className="admin-offer-card" style={{ marginBottom: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
            <div>
              <span
                className={`badge rounded-pill fw-semibold px-3 py-1 mb-2 ${
                  member.type === "intern" ? "bg-info-subtle text-info-emphasis" : "bg-primary-subtle text-primary"
                }`}
              >
                {member.type === "intern" ? "Intern" : "Staff"}
              </span>
              <h2 style={{ margin: "4px 0 4px", fontSize: "1.45rem", fontWeight: 800, color: "#0f172a" }}>
                {member.name}
              </h2>
              <p style={{ margin: 0, color: "#64748b", fontSize: "14px" }}>
                {member.role || "Team Member"}
                {member.department ? ` · ${member.department}` : ""}
                {member.shift ? ` · Shift: ${member.shift}` : ""}
              </p>
            </div>

            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: "1.35rem", fontWeight: 800, color: "#0d6efd", fontVariantNumeric: "tabular-nums" }}>
                {liveClock}
              </div>
              <div style={{ fontSize: "12.5px", color: "#64748b", marginBottom: 8 }}>
                {todayDate || new Date().toISOString().slice(0, 10)}
              </div>
              <button type="button" className="btn btn-outline btn-sm" onClick={handleSignOut}>
                <i className="bi bi-box-arrow-right me-1"></i> Sign Out
              </button>
            </div>
          </div>
        </div>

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
                Today&apos;s Status: {todayBadge.label}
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
