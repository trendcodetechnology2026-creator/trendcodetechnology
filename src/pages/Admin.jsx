import { lazy, Suspense, useEffect, useState, useRef } from "react";
import { Link } from "react-router-dom";
import { PageHero } from "../components/Reveal.jsx";
import useAdminData from "../hooks/useAdminData.js";
import AdminListControls from "../components/AdminListControls.jsx";
import { OfficialOfferLetterPaper } from "../components/OfficialOfferLetter.jsx";
import {
  getGalleryMediaUrl,
  getVideoEmbedUrl,
  getVideoThumbnailUrl,
  isVideoItem,
  isVideoUrl,
} from "../utils/galleryMedia.js";
import {
  addMonthsToIsoDate,
  buildDefaultJobTerms,
  buildDefaultProbationContent,
  formatMonthlyCompensationToLpa,
  formatMonthsLabel,
  normalizeOfferType,
  parseMonthsValue,
} from "../../shared/offer.js";
import {
  clearSession,
  deleteTourEnquiry,
  getHealth,
  getSavedUser,
  getSessions,
  postLogout,
  postRevokeSession,
  postGalleryPhoto,
  deleteGalleryPhoto,
  convertHeicFile,
  postSendOffer,
  deleteOffer,
  postAdminAd,
  putAdminAd,
  toggleAdminAd,
  deleteAdminAd,
  postExpense,
  putExpense,
  postImportExpenses,
  deleteExpense,
  getFinanceLockStatus,
  postUnlockFinance,
  postLockFinance,
  postChangeFinanceLock,
  setFinanceToken,
  clearFinanceToken,
  postAttendanceMember,
  postAttendanceMembersBulk,
  putAttendanceMember,
  deleteAttendanceMember,
  postMarkAttendance,
} from "../api.js";

const AdminAdsManager = lazy(() => import("../components/AdminAdsManager.jsx"));
const AdminFinanceManager = lazy(() => import("../components/AdminFinanceManager.jsx"));
const AdminAttendanceManager = lazy(() => import("../components/AdminAttendanceManager.jsx"));

function fmtDate(iso) {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function ApplicationsTable({ rows, onPrepareOffer }) {
  if (!rows.length) {
    return (
      <div className="admin-empty">
        <i className="bi bi-inbox"></i> No applications yet.
      </div>
    );
  }
  return (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>
            <th>Applied</th>
            <th>Candidate</th>
            <th>Contact</th>
            <th>Position</th>
            <th>Experience</th>
            <th>GitHub</th>
            <th>Resume</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td className="admin-date">{fmtDate(a.createdAt)}</td>
              <td>
                <strong>{a.name}</strong>
                {a.coverLetter && (
                  <p className="admin-note" title={a.coverLetter}>
                    “{a.coverLetter.slice(0, 80)}
                    {a.coverLetter.length > 80 ? "…" : ""}”
                  </p>
                )}
              </td>
              <td>
                <a href={`mailto:${a.email}`}>{a.email}</a>
                <br />
                <a href={`tel:${a.phone}`}>{a.phone || "—"}</a>
              </td>
              <td>{a.position}</td>
              <td>{a.experience}</td>
              <td>
                {a.github ? (
                  <a href={a.github} target="_blank" rel="noopener noreferrer">
                    profile
                  </a>
                ) : (
                  "—"
                )}
              </td>
              <td>
                {a.resumeUrl ? (
                  <a className="btn btn-outline btn-sm" href={a.resumeUrl} download>
                    <i className="bi bi-download"></i> Resume
                  </a>
                ) : (
                  "—"
                )}
              </td>
              <td>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ whiteSpace: "nowrap", padding: "5px 10px", fontSize: "12px" }}
                  onClick={() => onPrepareOffer && onPrepareOffer(a)}
                  title="Prepare & Send Work Offer Letter"
                >
                  <i className="bi bi-send-check me-1"></i> Send Offer
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InternshipsTable({ rows, onPrepareOffer }) {
  if (!rows.length) {
    return (
      <div className="admin-empty">
        <i className="bi bi-inbox"></i> No internship applications yet.
      </div>
    );
  }
  return (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>
            <th>Applied</th>
            <th>Candidate</th>
            <th>Contact</th>
            <th>College</th>
            <th>Domain</th>
            <th>Duration</th>
            <th>Resume</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td className="admin-date">{fmtDate(a.createdAt)}</td>
              <td>
                <strong>{a.name}</strong>
                <p className="admin-note">
                  {a.degree || "—"} · {a.year || "—"}
                  {a.message ? ` · “${a.message.slice(0, 60)}${a.message.length > 60 ? "…" : ""}”` : ""}
                </p>
              </td>
              <td>
                <a href={`mailto:${a.email}`}>{a.email}</a>
                <br />
                <a href={`tel:${a.phone}`}>{a.phone}</a>
              </td>
              <td>{a.college}</td>
              <td>{a.domain}</td>
              <td>{a.duration || "—"}</td>
              <td>
                {a.resumeUrl ? (
                  <a className="btn btn-outline btn-sm" href={a.resumeUrl} download>
                    <i className="bi bi-download"></i> Resume
                  </a>
                ) : (
                  "—"
                )}
              </td>
              <td>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ whiteSpace: "nowrap", padding: "5px 10px", fontSize: "12px" }}
                  onClick={() => onPrepareOffer && onPrepareOffer(a)}
                  title="Prepare & Send Official Offer Letter"
                >
                  <i className="bi bi-send-check me-1"></i> Send Offer
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const EVENT_META = {
  login: { icon: "bi-box-arrow-in-right", label: "Login", cls: "ok" },
  logout: { icon: "bi-box-arrow-left", label: "Logout", cls: "muted" },
  "force-logout": { icon: "bi-shield-x", label: "Force logout", cls: "warn" },
  failed: { icon: "bi-shield-exclamation", label: "Failed attempt", cls: "err" },
};

function AuthLogTable({ rows }) {
  if (!rows.length) {
    return (
      <div className="admin-empty">
        <i className="bi bi-clock-history"></i> No login activity recorded yet.
      </div>
    );
  }
  return (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Event</th>
            <th>Email used</th>
            <th>Device</th>
            <th>IP address</th>
            <th>Location</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => {
            const meta = EVENT_META[e.type] || EVENT_META.failed;
            return (
              <tr key={e.id}>
                <td className="admin-date">{fmtDate(e.createdAt)}</td>
                <td>
                  <span className={`authpill ${meta.cls}`}>
                    <i className={`bi ${meta.icon}`}></i> {meta.label}
                  </span>
                </td>
                <td>{e.email || "—"}</td>
                <td>{e.device || e.deviceSummary || "—"}</td>
                <td className="admin-date">{e.ip || "—"}</td>
                <td className="admin-date">{e.location || "Resolving…"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SessionsPanel({ sessions, currentTokenPreview, onRevoke, busyPreview }) {
  if (!sessions.length) {
    return (
      <div className="admin-empty">
        <i className="bi bi-hdd-network"></i> No active sessions.
      </div>
    );
  }
  return (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>
            <th>Device</th>
            <th>IP address</th>
            <th>Location</th>
            <th>Signed in</th>
            <th>Last active</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr key={s.tokenPreview}>
              <td>
                <strong>{s.device}</strong>
                {s.current && <span className="authpill ok" style={{ marginLeft: 8 }}><i className="bi bi-person-check"></i> This device</span>}
              </td>
              <td className="admin-date">{s.ip}</td>
              <td className="admin-date">{s.location || "Resolving…"}</td>
              <td className="admin-date">{fmtDate(s.createdAt)}</td>
              <td className="admin-date">{fmtDate(s.lastSeenAt)}</td>
              <td>
                {s.current ? (
                  <span className="admin-date">—</span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={busyPreview === s.tokenPreview}
                    onClick={() => onRevoke(s.tokenPreview)}
                  >
                    <i className="bi bi-box-arrow-right"></i>{" "}
                    {busyPreview === s.tokenPreview ? "Logging out…" : "Force logout"}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TourEnquiriesTable({ rows, onDelete, busyId }) {
  if (!rows.length) {
    return (
      <div className="admin-empty">
        <i className="bi bi-inbox"></i> No tour enquiries yet.
      </div>
    );
  }
  return (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>
            <th>Received</th>
            <th>Name</th>
            <th>Contact</th>
            <th>Destination</th>
            <th>Trip details</th>
            <th>Message</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id}>
              <td className="admin-date">{fmtDate(t.createdAt)}</td>
              <td>
                <strong>{t.name}</strong>
              </td>
              <td>
                <a href={`tel:${t.phone}`}>{t.phone}</a>
                <br />
                {t.email ? <a href={`mailto:${t.email}`}>{t.email}</a> : "—"}
              </td>
              <td>
                <strong>{t.destination}</strong>
                {t.scope && <div className="admin-note">{t.scope}</div>}
              </td>
              <td>
                <span className="admin-note">
                  {t.travelDate ? `📅 ${t.travelDate}` : "📅 —"}
                  <br />
                  👥 {t.travelers || "—"} travellers
                  {t.budget ? <><br />💰 {t.budget}</> : null}
                  {t.flightNeeded ? <><br />✈️ {t.flightNeeded}</> : null}
                  {t.passportAvailable ? <><br />🛂 {t.passportAvailable}</> : null}
                </span>
              </td>
              <td className="admin-msg">
                {t.message || "—"}
              </td>
              <td>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={busyId === t.id}
                  onClick={() => onDelete(t.id)}
                >
                  <i className="bi bi-trash3"></i>{" "}
                  {busyId === t.id ? "Deleting…" : "Delete"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LeadsTable({ rows }) {
  if (!rows.length) {
    return (
      <div className="admin-empty">
        <i className="bi bi-inbox"></i> No enquiries yet.
      </div>
    );
  }
  return (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>
            <th>Received</th>
            <th>Name</th>
            <th>Contact</th>
            <th>Service</th>
            <th>Message</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.id}>
              <td className="admin-date">{fmtDate(l.createdAt)}</td>
              <td>
                <strong>{l.name}</strong>
              </td>
              <td>
                <a href={`mailto:${l.email}`}>{l.email}</a>
                <br />
                <a href={`tel:${l.phone}`}>{l.phone || "—"}</a>
              </td>
              <td>{l.service || "—"}</td>
              <td className="admin-msg">{l.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function compressImageFile(file, maxWidth = 1600, maxHeight = 1600, quality = 0.85) {
  return new Promise((resolve) => {
    if (!file || !file.type || !file.type.startsWith("image/") || file.type === "image/svg+xml" || file.type === "image/gif") {
      return resolve(file);
    }
    try {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          let width = img.width;
          let height = img.height;
          if (width <= maxWidth && height <= maxHeight && file.size < 500 * 1024) {
            return resolve(file);
          }
          if (width > height) {
            if (width > maxWidth) {
              height = Math.round((height * maxWidth) / width);
              width = maxWidth;
            }
          } else {
            if (height > maxHeight) {
              width = Math.round((width * maxHeight) / height);
              height = maxHeight;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) return resolve(file);
          ctx.drawImage(img, 0, 0, width, height);

          const outputType = file.type === "image/png" ? "image/png" : "image/jpeg";
          canvas.toBlob(
            (blob) => {
              if (!blob) return resolve(file);
              const optimized = new File(
                [blob],
                file.name.replace(/\.[^.]+$/, outputType === "image/png" ? ".png" : ".jpg"),
                { type: outputType, lastModified: Date.now() }
              );
              resolve(optimized);
            },
            outputType,
            quality
          );
        };
        img.onerror = () => resolve(file);
        img.src = e.target.result;
      };
      reader.onerror = () => resolve(file);
      reader.readAsDataURL(file);
    } catch {
      resolve(file);
    }
  });
}

function AdminGalleryManager({ photos, onAddPhoto, onDeletePhoto, deletingId, historyData }) {
  const [mode, setMode] = useState("file"); // "file" | "url"
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Office");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [selectedMediaType, setSelectedMediaType] = useState("image");
  const [preview, setPreview] = useState(null);
  const [convertingHeic, setConvertingHeic] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  // Search & Filter in Admin
  const search = historyData.search;
  const setSearch = historyData.setSearch;
  const filterCat = historyData.query.category || "All";
  const setFilterCat = (value) => historyData.setFilter("category", value === "All" ? "" : value);

  const fileInputRef = useRef(null);

  const clearSelection = () => {
    if (preview && preview.startsWith("blob:")) {
      URL.revokeObjectURL(preview);
    }
    setSelectedFile(null);
    setSelectedMediaType("image");
    setPreview(null);
    setMediaUrl("");
    setConvertingHeic(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const processFile = async (file) => {
    if (!file) return;
    const isHeic =
      (file.name && /\.(heic|heif)$/i.test(file.name)) ||
      (file.type && (file.type.includes("heic") || file.type.includes("heif")));
    const isVideo =
      (file.type && file.type.startsWith("video/")) ||
      (file.name && /\.(mp4|webm|mov|m4v|ogg|ogv)$/i.test(file.name));
    const isImage =
      (file.type && file.type.startsWith("image/")) ||
      isHeic ||
      (file.name && /\.(jpg|jpeg|png|webp|gif|svg)$/i.test(file.name));

    if (!isImage && !isVideo && file.type !== "") {
      setErr("Please select a valid photo (JPG, PNG, WebP, HEIC, GIF) or video (MP4, WebM, MOV, M4V, OGG) file.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setErr("File size exceeds 25 MB limit. For larger videos, use 'Use Web Media URL' (MP4 / YouTube / Vimeo).");
      return;
    }
    setErr(null);

    if (isVideo) {
      if (preview && preview.startsWith("blob:")) {
        URL.revokeObjectURL(preview);
      }
      setSelectedMediaType("video");
      setSelectedFile(file);
      setPreview(URL.createObjectURL(file));
      return;
    }

    setSelectedMediaType("image");
    let activeFile = file;

    // Convert iPhone Apple HEIC format so user gets an instant preview in Chrome/Edge/Firefox
    if (isHeic) {
      setConvertingHeic(true);
      setMsg("Converting Apple HEIC photo for instant preview...");
      let convertedDataUrl = null;
      let convertedFileName = file.name.replace(/\.(heic|heif)$/i, ".jpg");

      // 1. Try server-side converter (reliable across all browser engines & iPhone models)
      try {
        const res = await convertHeicFile(file);
        if (res && res.imageUrl) {
          convertedDataUrl = res.imageUrl;
          if (res.filename) convertedFileName = res.filename;
        }
      } catch (srvErr) {
        console.warn("Server HEIC preview conversion had error, trying client fallback:", srvErr.message);
      }

      // 2. If server wasn't reached, try client-side heic2any fallback
      if (!convertedDataUrl) {
        try {
          const heic2anyModule = await import("heic2any");
          const heic2any = heic2anyModule.default || heic2anyModule;
          const converted = await heic2any({
            blob: file,
            toType: "image/jpeg",
            quality: 0.88,
          });
          const blob = Array.isArray(converted) ? converted[0] : converted;
          activeFile = new File([blob], convertedFileName, { type: "image/jpeg", lastModified: Date.now() });
          setMsg("Apple HEIC photo converted to JPEG successfully!");
          setTimeout(() => setMsg(null), 3500);
        } catch (clientErr) {
          console.error("Client HEIC conversion failed:", clientErr);
        }
      } else {
        // We got convertedDataUrl from server!
        const fetchRes = await fetch(convertedDataUrl);
        const blob = await fetchRes.blob();
        activeFile = new File([blob], convertedFileName, { type: "image/jpeg", lastModified: Date.now() });
        setMsg("Apple HEIC photo converted to JPEG successfully!");
        setTimeout(() => setMsg(null), 3500);
      }

      setConvertingHeic(false);

      // If both converters failed:
      if (activeFile === file && !convertedDataUrl) {
        setErr("Could not decode this HEIC file for web preview. Please check that the file is not corrupted.");
        setPreview(null);
        setSelectedFile(null);
        return;
      }
    }

    try {
      const optimized = await compressImageFile(activeFile);
      setSelectedFile(optimized);
      setPreview(URL.createObjectURL(optimized));
    } catch {
      setSelectedFile(activeFile);
      setPreview(URL.createObjectURL(activeFile));
    }
  };

  const handleDelete = async (id, photoTitle) => {
    if (!window.confirm(`Are you sure you want to permanently delete "${photoTitle || "this item"}" from the gallery?`)) {
      return;
    }
    setMsg(null);
    setErr(null);
    try {
      await onDeletePhoto(id);
      setMsg(`"${photoTitle || id}" deleted successfully from gallery & database.`);
      setTimeout(() => setMsg(null), 4000);
    } catch (e) {
      setErr(e.message || "Failed to delete item.");
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files && e.target.files[0];
    processFile(file);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);

    if (!title.trim()) {
      setErr("Title is required.");
      return;
    }

    if (mode === "file" && !selectedFile) {
      setErr("Please select or drop a photo or video file to upload.");
      return;
    }

    if (mode === "url" && !mediaUrl.trim()) {
      setErr("Please enter a valid photo or video URL.");
      return;
    }

    setSubmitting(true);
    try {
      let payload;
      const isUrlVideo = mode === "url" && isVideoUrl(mediaUrl.trim());
      if (mode === "file" && selectedFile) {
        payload = new FormData();
        payload.append("title", title.trim());
        payload.append("category", category);
        payload.append("date", date);
        payload.append("description", description.trim());
        payload.append("mediaType", selectedMediaType);
        payload.append("media", selectedFile);
      } else {
        const trimmedUrl = mediaUrl.trim();
        payload = {
          title: title.trim(),
          category,
          date,
          description: description.trim(),
          mediaType: isUrlVideo ? "video" : "image",
          ...(isUrlVideo ? { videoUrl: trimmedUrl } : { imageUrl: trimmedUrl }),
        };
      }

      await onAddPhoto(payload);
      const postedLabel = (mode === "file" ? selectedMediaType === "video" : isUrlVideo) ? "Video" : "Photo";
      setMsg(`${postedLabel} successfully published to live gallery!`);
      setTitle("");
      setDescription("");
      clearSelection();
    } catch (error) {
      setErr(error.message || "Failed to post to gallery.");
    } finally {
      setSubmitting(false);
    }
  };

  const filteredPhotos = photos || [];
  const previewIsVideo = mode === "file" ? selectedMediaType === "video" : isVideoUrl(preview);
  const previewEmbedUrl = previewIsVideo ? getVideoEmbedUrl(preview) : null;

  return (
    <div className="admin-gallery-wrap">
      {/* Upload Form Card */}
      <div className="admin-gallery-form-card">
        <div className="admin-gallery-header-row">
          <div>
            <h3>
              <i className="bi bi-cloud-arrow-up-fill text-primary"></i> Post Photo or Video to Gallery
            </h3>
            <p>
              Upload high-resolution corporate photos, event videos, workspace memories, and team highlights to the website.
            </p>
          </div>
          <Link to="/gallery" target="_blank" className="btn btn-outline btn-sm">
            <i className="bi bi-box-arrow-up-right me-1"></i> View Live Gallery
          </Link>
        </div>

        {msg && (
          <div className="banner ok" style={{ marginBottom: 20 }}>
            <i className="bi bi-check-circle-fill me-2"></i> {msg}
          </div>
        )}
        {err && (
          <div className="banner err" style={{ marginBottom: 20 }}>
            <i className="bi bi-exclamation-triangle-fill me-2"></i> {err}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="admin-gallery-grid-2">
            {/* Left Column: Metadata */}
            <div>
              <div className="admin-field-group">
                <label className="admin-label">
                  <i className="bi bi-fonts text-primary"></i> Title *
                </label>
                <div className="admin-input-wrap">
                  <i className="bi bi-card-text"></i>
                  <input
                    type="text"
                    className="admin-input"
                    placeholder="e.g. Annual Tech Symposium 2026"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                <div className="admin-field-group">
                  <label className="admin-label">
                    <i className="bi bi-tags-fill text-primary"></i> Category
                  </label>
                  <div className="admin-input-wrap">
                    <i className="bi bi-folder2-open"></i>
                    <select
                      className="admin-select"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      <option value="Office">Office</option>
                      <option value="Team">Team</option>
                      <option value="Events">Events</option>
                      <option value="Workspace">Workspace</option>
                      <option value="Celebrations">Celebrations</option>
                      <option value="Achievements">Achievements</option>
                      <option value="Training">Training</option>
                      <option value="Projects">Projects</option>
                    </select>
                  </div>
                </div>

                <div className="admin-field-group">
                  <label className="admin-label">
                    <i className="bi bi-calendar3 text-primary"></i> Event Date
                  </label>
                  <div className="admin-input-wrap">
                    <i className="bi bi-calendar-event"></i>
                    <input
                      type="date"
                      className="admin-input"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="admin-field-group">
                <label className="admin-label">
                  <i className="bi bi-chat-square-quote text-primary"></i> Caption / Description (Optional)
                </label>
                <div className="admin-input-wrap">
                  <i className="bi bi-chat-left-text"></i>
                  <input
                    type="text"
                    className="admin-input"
                    placeholder="Brief summary or context about this photo or video..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
              </div>

              <div className="admin-field-group">
                <label className="admin-label">
                  <i className="bi bi-sliders text-primary"></i> Media Source
                </label>
                <div className="admin-mode-pills">
                  <button
                    type="button"
                    className={`admin-mode-pill ${mode === "file" ? "active" : ""}`}
                    onClick={() => {
                      setMode("file");
                      clearSelection();
                    }}
                  >
                    <i className="bi bi-upload"></i> Upload Photo / Video
                  </button>
                  <button
                    type="button"
                    className={`admin-mode-pill ${mode === "url" ? "active" : ""}`}
                    onClick={() => {
                      setMode("url");
                      clearSelection();
                    }}
                  >
                    <i className="bi bi-link-45deg"></i> Use Web Media URL
                  </button>
                </div>

                {mode === "url" && (
                  <div className="admin-input-wrap">
                    <i className="bi bi-globe2"></i>
                    <input
                      type="url"
                      className="admin-input"
                      placeholder="https://example.com/photo.jpg or video.mp4 / YouTube link"
                      value={mediaUrl}
                      onChange={(e) => {
                        setMediaUrl(e.target.value);
                        setPreview(e.target.value);
                      }}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Visual Dropzone / Live Preview */}
            <div>
              <label className="admin-label">
                <i className="bi bi-collection-play text-primary"></i> Media Preview &amp; Upload
              </label>

              {convertingHeic ? (
                <div
                  className="admin-dropzone"
                  style={{
                    cursor: "default",
                    borderColor: "#0284c7",
                    background: "#f0f9ff",
                    padding: "44px 20px",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    textAlign: "center",
                  }}
                >
                  <div className="spinner-border text-primary" style={{ width: 44, height: 44, marginBottom: 14 }}></div>
                  <h4 style={{ color: "#0369a1", fontWeight: 700, margin: "0 0 8px 0" }}>
                    Converting Apple HEIC Photo...
                  </h4>
                  <p style={{ color: "#0284c7", margin: 0, fontSize: "0.95rem" }}>
                    Decoding iPhone camera format to standard JPEG for preview and gallery.
                  </p>
                </div>
              ) : preview ? (
                <div className="admin-preview-card">
                  <div className="admin-preview-img-wrap">
                    {previewIsVideo ? (
                      previewEmbedUrl ? (
                        <iframe
                          src={previewEmbedUrl}
                          title="Video preview"
                          className="admin-preview-img"
                          style={{ border: 0 }}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                        />
                      ) : (
                        <video
                          src={preview}
                          controls
                          playsInline
                          muted
                          className="admin-preview-img"
                          onError={() => setErr("Video preview could not be played by this browser.")}
                        />
                      )
                    ) : (
                      <img
                        src={preview}
                        alt="Upload preview"
                        className="admin-preview-img"
                        onError={(e) => {
                          e.target.style.display = "none";
                          setErr("Image preview could not be rendered by this browser.");
                        }}
                      />
                    )}
                    <span className="admin-preview-badge">
                      {previewIsVideo && <i className="bi bi-play-circle-fill me-1"></i>}
                      {category}
                    </span>
                  </div>
                  <div className="admin-preview-bar">
                    <span className="admin-preview-filename">
                      {selectedFile ? selectedFile.name : (mediaUrl || "Web Media")}
                    </span>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm text-danger"
                      onClick={clearSelection}
                      style={{ fontSize: "0.8rem", padding: "4px 10px" }}
                    >
                      <i className="bi bi-x-circle me-1"></i> Remove
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className={`admin-dropzone ${isDragging ? "dragover" : ""}`}
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current && fileInputRef.current.click()}
                >
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept="image/*,.heic,.heif,image/heic,image/heif,video/mp4,video/webm,video/quicktime,video/x-m4v,video/ogg,.mp4,.webm,.mov,.m4v,.ogg"
                    onChange={handleFileChange}
                    style={{ display: "none" }}
                  />
                  <div className="admin-dropzone-icon">
                    <i className="bi bi-cloud-arrow-up"></i>
                  </div>
                  <h4>Drag &amp; drop photo or video here</h4>
                  <p>or click anywhere to browse from your computer</p>
                  <div className="admin-dropzone-tags">
                    <span className="admin-dropzone-tag">JPG</span>
                    <span className="admin-dropzone-tag">PNG</span>
                    <span className="admin-dropzone-tag">WEBP</span>
                    <span className="admin-dropzone-tag" style={{ background: "#e0f2fe", color: "#0369a1", fontWeight: 700, borderColor: "#7dd3fc" }}>
                      HEIC / iPhone
                    </span>
                    <span className="admin-dropzone-tag" style={{ background: "#f3e8ff", color: "#6b21a8", fontWeight: 700, borderColor: "#d8b4fe" }}>
                      MP4 / WEBM / MOV
                    </span>
                    <span className="admin-dropzone-tag">Up to 25MB</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div style={{ marginTop: 24, paddingTop: 18, borderTop: "1px solid #f1f5f9", display: "flex", justifyContent: "flex-end" }}>
            <button
              type="submit"
              className="admin-publish-btn"
              disabled={submitting}
            >
              {submitting ? (
                <>
                  <span className="spinner-border spinner-border-sm"></span> Publishing to Gallery...
                </>
              ) : (
                <>
                  <i className="bi bi-cloud-check-fill"></i> Post to Gallery
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Existing Media List & Management */}
      <div>
        <div className="admin-gallery-toolbar">
          <div>
            <h3 style={{ fontSize: "1.25rem", fontWeight: 700, margin: 0, color: "#0f172a" }}>
              <i className="bi bi-images me-2 text-primary"></i> Current Gallery Media ({historyData.entry.total ?? 0})
            </h3>
          </div>

          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            {/* Search Box */}
            <div className="admin-search-wrap">
              <i className="bi bi-search"></i>
              <input
                type="text"
                className="admin-search-input"
                placeholder="Search gallery by title..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            {/* Category Filter */}
            <select
              className="admin-select"
              value={filterCat}
              onChange={(e) => setFilterCat(e.target.value)}
              style={{ width: "auto", padding: "8px 14px", height: "auto" }}
            >
              <option value="All">All Categories</option>
              <option value="Office">Office</option>
              <option value="Team">Team</option>
              <option value="Events">Events</option>
              <option value="Workspace">Workspace</option>
              <option value="Celebrations">Celebrations</option>
              <option value="Achievements">Achievements</option>
              <option value="Training">Training</option>
              <option value="Projects">Projects</option>
            </select>
          </div>
        </div>

        <AdminListControls data={historyData} search={false} />
        {!filteredPhotos || filteredPhotos.length === 0 ? (
          <div className="admin-empty">
            <i className="bi bi-images"></i> No media found. Post a new photo or video using the form above!
          </div>
        ) : (
          <div className="admin-photo-grid">
            {filteredPhotos.map((item) => {
              const itemIsVideo = isVideoItem(item);
              const src = getGalleryMediaUrl(item);
              const ytThumb = itemIsVideo ? getVideoThumbnailUrl(src) : null;
              const embedUrl = itemIsVideo && !ytThumb ? getVideoEmbedUrl(src) : null;
              return (
                <div key={item.id} className="admin-photo-card">
                  <div className="admin-photo-img-wrap">
                    {itemIsVideo ? (
                      ytThumb ? (
                        <img src={ytThumb} alt={item.title} className="admin-photo-img" loading="lazy" decoding="async" />
                      ) : embedUrl ? (
                        <iframe
                          src={embedUrl}
                          title={item.title}
                          className="admin-photo-img"
                          style={{ border: 0 }}
                          loading="lazy"
                        />
                      ) : (
                        <video
                          src={src}
                          className="admin-photo-img"
                          muted
                          playsInline
                          preload="metadata"
                        />
                      )
                    ) : (
                      <img src={src} alt={item.title} className="admin-photo-img" loading="lazy" decoding="async" />
                    )}
                    <span className="gallery-badge">
                      {itemIsVideo && <i className="bi bi-play-circle-fill me-1"></i>}
                      {item.category}
                    </span>
                  </div>
                  <div className="admin-photo-body">
                    <h4 className="admin-photo-title">{item.title}</h4>
                    {item.description && <p className="admin-photo-desc">{item.description}</p>}
                    <div className="admin-photo-footer">
                      <span className="admin-photo-date">
                        <i className="bi bi-calendar3 me-1"></i> {item.date || "—"}
                      </span>
                      <button
                        className="admin-del-btn"
                        onClick={() => handleDelete(item.id, item.title)}
                        disabled={deletingId === item.id}
                        title={`Delete ${itemIsVideo ? "video" : "photo"}`}
                      >
                        {deletingId === item.id ? (
                          <span className="spinner-border spinner-border-sm"></span>
                        ) : (
                          <>
                            <i className="bi bi-trash3"></i> Delete
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// ADMIN: OFFER LETTER SENDER & HISTORY
// ============================================================
const INTERN_ROLE_PRESETS = [
  "Full Stack Web Developer Intern",
  "Frontend React Developer Intern",
  "Python & AI Intern",
  "Node.js Backend Developer Intern",
  "UI/UX Designer Intern",
  "Mobile App Developer Intern",
  "Data Science & Analytics Intern",
  "Software Engineering Intern",
];

const WORK_ROLE_PRESETS = [
  "Full Stack Web Developer",
  "Frontend React Developer",
  "Backend Node.js Developer",
  "Python & AI Engineer",
  "UI/UX Designer",
  "Mobile App Developer",
  "QA & Software Test Engineer",
  "Software Engineer",
];

const FIELD_PRESETS = [
  "Web Development & Coding",
  "Full Stack Web Development",
  "Frontend Architecture & UI",
  "Python & Machine Learning",
  "Backend & API Engineering",
  "Mobile App Development",
  "UI/UX & Product Design",
  "Software Quality & Testing",
];

const INTERN_MONTH_PRESETS = [1, 2, 3, 4, 6];
const PROBATION_MONTH_PRESETS = [1, 2, 3, 6, 0];
const MONTH_SELECT_OPTIONS = [1, 2, 3, 4, 5, 6, 9, 12];

function formatOfferDisplayDate(dStr) {
  if (!dStr) return "—";
  try {
    const d = new Date(dStr);
    if (isNaN(d.getTime())) return dStr;
    return d.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return dStr;
  }
}

function AdminOfferSender({
  historyData,
  offers = [],
  onSendOffer,
  onDeleteOffer,
  deletingId,
  prefill,
  onClearPrefill,
}) {
  const getToday = () => new Date().toISOString().slice(0, 10);

  const [offerType, setOfferType] = useState("work");
  const [salutation, setSalutation] = useState("Mr./Ms.");
  const [candidateName, setCandidateName] = useState("");
  const [candidateEmail, setCandidateEmail] = useState("");
  const [role, setRole] = useState(WORK_ROLE_PRESETS[0]);
  const [field, setField] = useState("Web Development & Coding");
  const [startDate, setStartDate] = useState(getToday);

  // Intern duration (months) & computed end date
  const [durationMonths, setDurationMonths] = useState(3);
  const [endDate, setEndDate] = useState(() => addMonthsToIsoDate(getToday(), 3));

  // Work probation period (months), computed end date, editable content & optional compensation
  const [probationMonths, setProbationMonths] = useState(3);
  const [probationCustom, setProbationCustom] = useState(false);
  const [probationContent, setProbationContent] = useState(() => {
    const today = getToday();
    const probEnd = addMonthsToIsoDate(today, 3);
    return buildDefaultProbationContent({
      probationMonths: 3,
      startDateDisplay: formatOfferDisplayDate(today),
      probationEndDateDisplay: formatOfferDisplayDate(probEnd),
    });
  });
  const [compensation, setCompensation] = useState("");
  const [termsCustom, setTermsCustom] = useState(false);
  const [termsContent, setTermsContent] = useState(() => buildDefaultJobTerms({ compensation: "" }));

  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const search = historyData.search;
  const setSearch = historyData.setSearch;
  const historyFilter = historyData.query.type || "all";
  const setHistoryFilter = (value) => historyData.setFilter("type", value === "all" ? "" : value);
  const [viewModalOffer, setViewModalOffer] = useState(null);

  const syncProbationContent = (months, startIso, nextOfferType = offerType) => {
    const probEndIso = months > 0 ? addMonthsToIsoDate(startIso, months) : "";
    setProbationContent(
      buildDefaultProbationContent({
        offerType: nextOfferType,
        probationMonths: months,
        startDateDisplay: formatOfferDisplayDate(startIso),
        probationEndDateDisplay: probEndIso ? formatOfferDisplayDate(probEndIso) : "",
      })
    );
  };

  const switchOfferType = (nextType) => {
    const normalized = normalizeOfferType(nextType);
    setOfferType(normalized);
    setErrorMsg("");
    if (normalized === "work" && (INTERN_ROLE_PRESETS.includes(role) || /\bintern\b/i.test(role))) {
      const stripped = role.replace(/\s*\bintern\b/i, "").trim();
      setRole(WORK_ROLE_PRESETS.includes(stripped) ? stripped : WORK_ROLE_PRESETS[0]);
    } else if (normalized === "intern" && (WORK_ROLE_PRESETS.includes(role) || !/\bintern\b/i.test(role))) {
      const withIntern = `${role.replace(/\s*\bintern\b/i, "").trim()} Intern`;
      setRole(INTERN_ROLE_PRESETS.includes(withIntern) ? withIntern : INTERN_ROLE_PRESETS[0]);
    }
    if (!probationCustom) {
      syncProbationContent(probationMonths, startDate, normalized);
    }
  };

  const handleInternDurationChange = (monthsVal) => {
    const m = Math.max(1, parseMonthsValue(monthsVal, 3));
    setDurationMonths(m);
    if (startDate) {
      setEndDate(addMonthsToIsoDate(startDate, m));
    }
  };

  const handleStartDateChange = (nextStart) => {
    setStartDate(nextStart);
    if (nextStart) {
      setEndDate(addMonthsToIsoDate(nextStart, durationMonths));
      if (!probationCustom) {
        syncProbationContent(probationMonths, nextStart, offerType);
      }
    }
  };

  const handleProbationMonthsChange = (monthsVal) => {
    const m = parseMonthsValue(monthsVal, 0);
    setProbationMonths(m);
    if (!probationCustom) {
      syncProbationContent(m, startDate, offerType);
    }
  };

  useEffect(() => {
    if (prefill) {
      const nextType = normalizeOfferType(prefill.offerType || "intern");
      setOfferType(nextType);
      if (prefill.candidateName) setCandidateName(prefill.candidateName);
      if (prefill.candidateEmail) setCandidateEmail(prefill.candidateEmail);
      if (prefill.role) setRole(prefill.role);
      if (prefill.field) setField(prefill.field);
      if (nextType === "intern" && prefill.durationMonths) {
        const m = Math.max(1, parseMonthsValue(prefill.durationMonths, 3));
        setDurationMonths(m);
        setEndDate(addMonthsToIsoDate(startDate, m));
      }
      if (!probationCustom) {
        syncProbationContent(probationMonths, startDate, nextType);
      }
      setSuccessMsg(
        nextType === "work"
          ? "Candidate details pre-filled from job application!"
          : "Candidate details pre-filled from internship application!"
      );
      const timer = setTimeout(() => setSuccessMsg(""), 4500);
      onClearPrefill?.();
      return () => clearTimeout(timer);
    }
  }, [prefill, onClearPrefill, startDate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSuccessMsg("");
    setErrorMsg("");

    if (!candidateName.trim()) {
      setErrorMsg("Candidate name is required.");
      return;
    }
    if (!candidateEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidateEmail)) {
      setErrorMsg("Please enter a valid candidate email address.");
      return;
    }
    if (!role.trim()) {
      setErrorMsg(offerType === "work" ? "Job role / designation is required." : "Internship role is required.");
      return;
    }
    if (!startDate) {
      setErrorMsg(offerType === "work" ? "Joining date is required." : "Start date is required.");
      return;
    }
    if (offerType === "intern" && !endDate) {
      setErrorMsg("Both start date and end date are required for internship offers.");
      return;
    }

    setSubmitting(true);
    try {
      const probEndIso = probationMonths > 0 ? addMonthsToIsoDate(startDate, probationMonths) : "";
      const res = await onSendOffer({
        offerType,
        candidateName: candidateName.trim(),
        candidateEmail: candidateEmail.trim(),
        salutation,
        role: role.trim(),
        field: (field || role).trim(),
        startDate,
        endDate: offerType === "intern" ? endDate : "",
        durationMonths: offerType === "intern" ? durationMonths : null,
        probationMonths,
        probationEndDate: probEndIso,
        probationContent: probationContent.trim(),
        compensation: offerType === "work" ? formatMonthlyCompensationToLpa(compensation) : "",
        termsContent: offerType === "work" ? termsContent.trim() : "",
      });

      setSuccessMsg(res?.message || `Offer letter successfully emailed to ${candidateEmail}!`);
      setCandidateName("");
      setCandidateEmail("");
    } catch (err) {
      setErrorMsg(err.message || "Failed to send offer letter. Please verify SMTP settings.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUseAsTemplate = (item) => {
    const nextType = normalizeOfferType(item.offerType || "intern");
    setOfferType(nextType);
    if (item.salutation) setSalutation(item.salutation);
    if (item.candidateName) setCandidateName(item.candidateName);
    if (item.candidateEmail) setCandidateEmail(item.candidateEmail);
    if (item.role) setRole(item.role);
    if (item.field) setField(item.field);
    if (nextType === "intern" && item.durationMonths) {
      setDurationMonths(Math.max(1, parseMonthsValue(item.durationMonths, 3)));
    }
    const pMonths = parseMonthsValue(
      item.probationMonths,
      nextType === "work" ? 3 : 0
    );
    setProbationMonths(pMonths);
    if (item.probationContent) {
      setProbationCustom(true);
      setProbationContent(item.probationContent);
    } else {
      setProbationCustom(false);
      syncProbationContent(pMonths, startDate, nextType);
    }
    const comp = nextType === "work" ? item.compensation || "" : "";
    setCompensation(comp);
    if (nextType === "work" && item.termsContent) {
      setTermsCustom(true);
      setTermsContent(item.termsContent);
    } else {
      setTermsCustom(false);
      setTermsContent(buildDefaultJobTerms({ compensation: comp }));
    }
    window.scrollTo({ top: 200, behavior: "smooth" });
  };

  const filteredOffers = offers || [];

  const displayStart = formatOfferDisplayDate(startDate) || "[Start Date]";
  const displayEnd = formatOfferDisplayDate(endDate) || "[End Date]";
  const probationEndIso = probationMonths > 0 ? addMonthsToIsoDate(startDate, probationMonths) : "";
  const displayProbationEnd = probationEndIso ? formatOfferDisplayDate(probationEndIso) : "";
  const displayName = candidateName.trim() || "[Candidate Name]";
  const displayRole = role.trim() || "[Role]";
  const displayField = field.trim() || displayRole;
  const activeRolePresets = offerType === "work" ? WORK_ROLE_PRESETS : INTERN_ROLE_PRESETS;

  return (
    <div className="admin-offer-wrap">
      {/* Top Banner / Info */}
      <div className="admin-offer-card">
        <div className="admin-gallery-header-row">
          <div>
            <h3>
              <i className="bi bi-file-earmark-check text-primary"></i> Offer Letter
            </h3>
            <p>
              Create and send branded Work (Full-Time) or Internship offer letters with configurable duration, probation period, and terms. Delivery history is archived below.
            </p>
          </div>
          <span className="badge bg-primary-subtle text-primary fw-semibold px-3 py-2 rounded-pill">
            <i className="bi bi-award me-1"></i> Official Automated Dispatch
          </span>
        </div>

        {/* Two Sub-Tabs: Work Offer vs Intern Offer */}
        <div className="offer-mode-switcher" role="tablist" aria-label="Offer Letter Type">
          <button
            type="button"
            role="tab"
            aria-selected={offerType === "work"}
            className={`offer-mode-tab ${offerType === "work" ? "active" : ""}`}
            onClick={() => switchOfferType("work")}
          >
            <div className="offer-mode-icon">
              <i className="bi bi-briefcase-fill"></i>
            </div>
            <div>
              <div className="offer-mode-title">Work Offer Letter</div>
              <div className="offer-mode-sub">Full-time employment, joining date &amp; probation</div>
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={offerType === "intern"}
            className={`offer-mode-tab intern-mode ${offerType === "intern" ? "active" : ""}`}
            onClick={() => switchOfferType("intern")}
          >
            <div className="offer-mode-icon">
              <i className="bi bi-mortarboard-fill"></i>
            </div>
            <div>
              <div className="offer-mode-title">Intern Offer Letter</div>
              <div className="offer-mode-sub">Internship duration (months), dates &amp; probation</div>
            </div>
          </button>
        </div>

        {successMsg && (
          <div className="banner ok" style={{ marginBottom: 20 }}>
            <i className="bi bi-check-circle-fill me-2"></i> {successMsg}
          </div>
        )}
        {errorMsg && (
          <div className="banner warn" style={{ marginBottom: 20 }}>
            <i className="bi bi-exclamation-triangle-fill me-2"></i> {errorMsg}
          </div>
        )}

        <div className="admin-offer-grid">
          {/* Structured Form */}
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Section 1: Candidate Details */}
            <div className="offer-form-section">
              <div className="offer-section-head">
                <div className="offer-section-title">
                  <span className="offer-step-num">1</span> Candidate Details
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "130px 1fr", gap: 12 }}>
                <div>
                  <label className="form-label" style={{ fontWeight: 600, fontSize: "13px" }}>
                    Salutation
                  </label>
                  <select
                    className="form-control"
                    value={salutation}
                    onChange={(e) => setSalutation(e.target.value)}
                  >
                    <option value="Mr./Ms.">Mr./Ms.</option>
                    <option value="Mr.">Mr.</option>
                    <option value="Ms.">Ms.</option>
                  </select>
                </div>
                <div>
                  <label className="form-label" style={{ fontWeight: 600, fontSize: "13px" }}>
                    Candidate Full Name <span className="text-danger">*</span>
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. John Doe"
                    value={candidateName}
                    onChange={(e) => setCandidateName(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div>
                <label className="form-label" style={{ fontWeight: 600, fontSize: "13px" }}>
                  Candidate Email Address <span className="text-danger">*</span>
                </label>
                <input
                  type="email"
                  className="form-control"
                  placeholder="candidate@gmail.com"
                  value={candidateEmail}
                  onChange={(e) => setCandidateEmail(e.target.value)}
                  required
                />
                <small className="text-muted" style={{ fontSize: "11.5px" }}>
                  The official {offerType === "work" ? "work" : "internship"} offer letter email will be dispatched to this address.
                </small>
              </div>
            </div>

            {/* Section 2: Role & Domain */}
            <div className="offer-form-section">
              <div className="offer-section-head">
                <div className="offer-section-title">
                  <span className="offer-step-num">2</span> Role &amp; {offerType === "work" ? "Department" : "Domain"}
                </div>
              </div>

              <div>
                <label className="form-label" style={{ fontWeight: 600, fontSize: "13px" }}>
                  {offerType === "work" ? "Job Role / Designation" : "Internship Role / Designation"}{" "}
                  <span className="text-danger">*</span>
                </label>
                <input
                  type="text"
                  className="form-control"
                  placeholder={offerType === "work" ? "e.g. Full Stack Web Developer" : "e.g. Full Stack Web Developer Intern"}
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  required
                />
                <div className="admin-preset-pills">
                  {activeRolePresets.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`admin-preset-pill ${role === p ? "active" : ""}`}
                      onClick={() => {
                        setRole(p);
                        if (!field || field === "Web Development & Coding") {
                          const matched = FIELD_PRESETS.find((f) =>
                            p.toLowerCase().includes("python")
                              ? f.includes("Python")
                              : p.toLowerCase().includes("react")
                              ? f.includes("Frontend")
                              : p.toLowerCase().includes("ui")
                              ? f.includes("UI/UX")
                              : false
                          );
                          if (matched) setField(matched);
                        }
                      }}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="form-label" style={{ fontWeight: 600, fontSize: "13px" }}>
                  {offerType === "work" ? "Department / Field" : "Field / Domain Contribution"}{" "}
                  <span className="text-danger">*</span>
                </label>
                <input
                  type="text"
                  className="form-control"
                  placeholder="e.g. Web Development & Coding"
                  value={field}
                  onChange={(e) => setField(e.target.value)}
                  required
                />
                <div className="admin-preset-pills">
                  {FIELD_PRESETS.map((f) => (
                    <button
                      key={f}
                      type="button"
                      className={`admin-preset-pill ${field === f ? "active" : ""}`}
                      onClick={() => setField(f)}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Section 3: Schedule & Duration */}
            <div className="offer-form-section">
              <div className="offer-section-head">
                <div className="offer-section-title">
                  <span className="offer-step-num">3</span>{" "}
                  {offerType === "work" ? "Joining Date & Compensation" : "Internship Duration & Dates"}
                </div>
              </div>

              {offerType === "intern" ? (
                <>
                  <div>
                    <label className="form-label" style={{ fontWeight: 600, fontSize: "13px" }}>
                      Internship Duration (Months) <span className="text-danger">*</span>
                    </label>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 120px", gap: 10, alignItems: "center" }}>
                      <select
                        className="form-control"
                        value={MONTH_SELECT_OPTIONS.includes(durationMonths) ? durationMonths : "custom"}
                        onChange={(e) => {
                          if (e.target.value !== "custom") {
                            handleInternDurationChange(Number(e.target.value));
                          }
                        }}
                      >
                        {MONTH_SELECT_OPTIONS.map((m) => (
                          <option key={m} value={m}>
                            {formatMonthsLabel(m)}
                          </option>
                        ))}
                        {!MONTH_SELECT_OPTIONS.includes(durationMonths) && (
                          <option value="custom">{formatMonthsLabel(durationMonths)} (Custom)</option>
                        )}
                      </select>
                      <input
                        type="number"
                        min="1"
                        max="36"
                        className="form-control"
                        value={durationMonths}
                        onChange={(e) => handleInternDurationChange(e.target.value)}
                        aria-label="Custom internship months"
                        title="Months"
                      />
                    </div>
                    <div className="admin-preset-pills">
                      {INTERN_MONTH_PRESETS.map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={`admin-preset-pill ${durationMonths === m ? "active" : ""}`}
                          onClick={() => handleInternDurationChange(m)}
                        >
                          {formatMonthsLabel(m)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                    <div>
                      <label className="form-label" style={{ fontWeight: 600, fontSize: "13px" }}>
                        Internship Start Date <span className="text-danger">*</span>
                      </label>
                      <input
                        type="date"
                        className="form-control"
                        value={startDate}
                        onChange={(e) => handleStartDateChange(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label className="form-label" style={{ fontWeight: 600, fontSize: "13px" }}>
                        Internship End Date <span className="text-danger">*</span>
                      </label>
                      <input
                        type="date"
                        className="form-control"
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                  <div>
                    <label className="form-label" style={{ fontWeight: 600, fontSize: "13px" }}>
                      Date of Joining <span className="text-danger">*</span>
                    </label>
                    <input
                      type="date"
                      className="form-control"
                      value={startDate}
                      onChange={(e) => handleStartDateChange(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontWeight: 600, fontSize: "13px" }}>
                      Monthly Salary <span className="text-muted" style={{ fontWeight: 400 }}>(Optional &middot; Auto LPA)</span>
                    </label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="e.g. 12000 or 25000"
                      value={compensation}
                      onChange={(e) => {
                        const nextComp = e.target.value;
                        setCompensation(nextComp);
                        if (!termsCustom) {
                          setTermsContent(buildDefaultJobTerms({ compensation: nextComp }));
                        }
                      }}
                    />
                    {compensation.trim() ? (
                      <small className="text-primary fw-semibold" style={{ fontSize: "11.5px", display: "block", marginTop: 4 }}>
                        CTC: {formatMonthlyCompensationToLpa(compensation)}
                      </small>
                    ) : null}
                  </div>
                </div>
              )}
            </div>

            {/* Section 4: Probation Period (Available for BOTH Work and Intern) */}
            <div className="offer-form-section">
              <div className="offer-section-head">
                <div className="offer-section-title">
                  <span className="offer-step-num">4</span> Probation Period &amp; Content
                </div>
                <span className="badge bg-primary-subtle text-primary" style={{ fontSize: "11px" }}>
                  {probationMonths > 0 ? formatMonthsLabel(probationMonths) : "No Probation"}
                </span>
              </div>

              <div>
                <label className="form-label" style={{ fontWeight: 600, fontSize: "13px" }}>
                  Probation Period (Months)
                </label>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 120px", gap: 10, alignItems: "center" }}>
                  <select
                    className="form-control"
                    value={
                      probationMonths === 0 || MONTH_SELECT_OPTIONS.includes(probationMonths)
                        ? probationMonths
                        : "custom"
                    }
                    onChange={(e) => {
                      if (e.target.value !== "custom") {
                        handleProbationMonthsChange(Number(e.target.value));
                      }
                    }}
                  >
                    <option value={0}>No Probation</option>
                    {MONTH_SELECT_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {formatMonthsLabel(m)}
                      </option>
                    ))}
                    {probationMonths > 0 && !MONTH_SELECT_OPTIONS.includes(probationMonths) && (
                      <option value="custom">{formatMonthsLabel(probationMonths)} (Custom)</option>
                    )}
                  </select>
                  <input
                    type="number"
                    min="0"
                    max="24"
                    className="form-control"
                    value={probationMonths}
                    onChange={(e) => handleProbationMonthsChange(e.target.value)}
                    aria-label="Custom probation months"
                    title="Probation Months (0 for none)"
                  />
                </div>
                <div className="admin-preset-pills">
                  {PROBATION_MONTH_PRESETS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`admin-preset-pill ${probationMonths === m ? "active" : ""}`}
                      onClick={() => handleProbationMonthsChange(m)}
                    >
                      {formatMonthsLabel(m)}
                    </button>
                  ))}
                </div>
                {probationMonths > 0 && displayProbationEnd && (
                  <small className="text-muted" style={{ fontSize: "11.5px", display: "block", marginTop: 4 }}>
                    Probation ends on <strong>{displayProbationEnd}</strong> ({formatMonthsLabel(probationMonths)} from {offerType === "work" ? "joining" : "start"} date)
                  </small>
                )}
              </div>

              {probationMonths > 0 && probationContent ? (
                <div
                  style={{
                    background: "#ffffff",
                    border: "1px solid #e2e8f0",
                    borderLeft: "3px solid #0d6efd",
                    borderRadius: 8,
                    padding: "10px 12px",
                    fontSize: "12px",
                    lineHeight: 1.55,
                    color: "#475569",
                  }}
                >
                  <div style={{ fontWeight: 700, color: "#0f172a", marginBottom: 3, fontSize: "11.5px", textTransform: "uppercase" }}>
                    Auto-included Probation Clause
                  </div>
                  {probationContent}
                </div>
              ) : (
                <small className="text-muted" style={{ fontSize: "11.5px" }}>
                  No probation clause will be included in the letter. Select months above to add it automatically.
                </small>
              )}
            </div>

            {/* Section 5: Job Offer Terms & Conditions (Work Offer only) */}
            {offerType === "work" && (
              <div className="offer-form-section">
                <div className="offer-section-head">
                  <div className="offer-section-title">
                    <span className="offer-step-num">5</span> Terms &amp; Conditions (Job Offer)
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ padding: "3px 10px", fontSize: "11.5px" }}
                    onClick={() => {
                      setTermsCustom(false);
                      setTermsContent(buildDefaultJobTerms({ compensation }));
                    }}
                  >
                    <i className="bi bi-arrow-counterclockwise me-1"></i> Reset Default
                  </button>
                </div>
                <textarea
                  className="form-control"
                  rows={6}
                  value={termsContent}
                  onChange={(e) => {
                    setTermsCustom(true);
                    setTermsContent(e.target.value);
                  }}
                  placeholder="Enter Job Offer Terms & Conditions (1 line per clause)..."
                />
                <small className="text-muted" style={{ fontSize: "11.5px", display: "block", marginTop: 6 }}>
                  Includes fixed salary, 1-month prior relieving notice &amp; salary hold until relieving, and original certificate submission upon acceptance. Candidates receive an Accept Offer button in their email.
                </small>
              </div>
            )}

            <div style={{ display: "flex", gap: 12, marginTop: 4 }}>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting}
                style={{ flex: 1, padding: "12px 20px" }}
              >
                {submitting ? (
                  <>
                    <span className="spinner-border spinner-border-sm me-2" role="status"></span>
                    Sending Offer Letter...
                  </>
                ) : (
                  <>
                    <i className="bi bi-send-fill me-2"></i>{" "}
                    {offerType === "work" ? "Send Work Offer Letter" : "Send Intern Offer Letter"}
                  </>
                )}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setCandidateName("");
                  setCandidateEmail("");
                  setCompensation("");
                  setErrorMsg("");
                  setSuccessMsg("");
                }}
              >
                Clear
              </button>
            </div>
          </form>

          {/* Live Preview Paper */}
          <div className="admin-offer-preview-box">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 8, flexWrap: "wrap" }}>
              <strong style={{ fontSize: "13px", color: "#475569", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                <i className="bi bi-eye me-1 text-primary"></i> Live {offerType === "work" ? "Work" : "Intern"} Offer Preview
              </strong>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span className="badge bg-secondary-subtle text-secondary" style={{ fontSize: "11px" }}>
                  Auto-updated
                </span>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ padding: "3px 9px", fontSize: "11.5px" }}
                  onClick={() => window.print()}
                  title="Print or Save as PDF"
                >
                  <i className="bi bi-printer me-1"></i> Print
                </button>
              </div>
            </div>

            <div className="offer-preview-summary">
              <div className="offer-summary-chip">
                <span>Offer Type</span>
                <strong>{offerType === "work" ? "Work (Full-Time)" : "Internship"}</strong>
              </div>
              <div className="offer-summary-chip">
                <span>{offerType === "work" ? "Joining Date" : "Duration"}</span>
                <strong>{offerType === "work" ? displayStart : formatMonthsLabel(durationMonths)}</strong>
              </div>
              <div className="offer-summary-chip">
                <span>Probation</span>
                <strong>{probationMonths > 0 ? formatMonthsLabel(probationMonths) : "No Probation"}</strong>
              </div>
            </div>

            <OfficialOfferLetterPaper
              offerType={offerType}
              candidateName={displayName}
              salutation={salutation}
              role={displayRole}
              field={displayField}
              startDate={displayStart}
              endDate={offerType === "intern" && displayEnd !== "[End Date]" ? displayEnd : ""}
              durationMonths={offerType === "intern" ? durationMonths : null}
              probationMonths={probationMonths}
              probationEndDate={displayProbationEnd}
              probationContent={probationContent}
              compensation={offerType === "work" ? compensation : ""}
              termsContent={offerType === "work" ? termsContent : ""}
              date={new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}
              isOngoing={true}
              style={{
                boxShadow: "0 10px 30px rgba(0, 0, 0, 0.08)",
                border: "1px solid #cbd5e1",
              }}
            />
          </div>
        </div>
      </div>

      {/* Sent History Table */}
      <div className="admin-offer-card">
        <div className="admin-gallery-toolbar" style={{ marginBottom: 16 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 700, color: "#0f172a" }}>
              <i className="bi bi-clock-history text-primary me-2"></i> Sent Offer Letters History
            </h3>
            <span style={{ fontSize: "13px", color: "#64748b" }}>
              Archived records of all letters delivered to candidates ({historyData.entry.total ?? 0} matching records)
            </span>
          </div>

          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <div className="admin-preset-pills" style={{ marginTop: 0 }}>
              {[
                { id: "all", label: "All" },
                { id: "work", label: "Work" },
                { id: "intern", label: "Intern" },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`admin-preset-pill ${historyFilter === f.id ? "active" : ""}`}
                  onClick={() => setHistoryFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div style={{ position: "relative" }}>
              <i className="bi bi-search" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "#94a3b8" }}></i>
              <input
                type="text"
                className="form-control form-control-sm"
                placeholder="Search candidate or role..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ paddingLeft: 34, width: 220 }}
              />
            </div>
          </div>
        </div>

        <AdminListControls data={historyData} search={false} />
        {!filteredOffers.length ? (
          <div className="admin-empty">
            <i className="bi bi-envelope-paper"></i> No offer letters match the current filters.
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Sent Date</th>
                  <th>Type</th>
                  <th>Candidate</th>
                  <th>Email</th>
                  <th>Role &amp; Domain</th>
                  <th>Period / Probation</th>
                  <th>Ref ID</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredOffers.map((o) => {
                  const oType = normalizeOfferType(o.offerType || "intern");
                  return (
                    <tr key={o.id}>
                      <td className="admin-date">{fmtDate(o.createdAt)}</td>
                      <td>
                        <span
                          className={`badge rounded-pill fw-semibold px-2 py-1 ${
                            oType === "work"
                              ? "bg-primary-subtle text-primary"
                              : "bg-info-subtle text-info-emphasis"
                          }`}
                          style={{ fontSize: "11.5px" }}
                        >
                          {oType === "work" ? "Work" : "Intern"}
                        </span>
                      </td>
                      <td>
                        <strong>{o.salutation || ""} {o.candidateName}</strong>
                      </td>
                      <td>
                        <a href={`mailto:${o.candidateEmail}`}>{o.candidateEmail}</a>
                      </td>
                      <td>
                        <strong>{o.role}</strong>
                        {o.field && <p className="admin-note" style={{ margin: "2px 0 0" }}>{o.field}</p>}
                      </td>
                      <td>
                        {oType === "work" ? (
                          <div className="admin-note">
                            <div>Joining: {o.startDate}</div>
                            <div>
                              Probation:{" "}
                              <strong>
                                {parseMonthsValue(o.probationMonths, 0) > 0
                                  ? formatMonthsLabel(o.probationMonths)
                                  : "None"}
                              </strong>
                            </div>
                          </div>
                        ) : (
                          <div className="admin-note">
                            {o.durationMonths ? (
                              <div><strong>{formatMonthsLabel(o.durationMonths)}</strong></div>
                            ) : null}
                            <div>
                              {o.startDate} &mdash; {o.endDate}
                            </div>
                            {parseMonthsValue(o.probationMonths, 0) > 0 && (
                              <div>
                                Probation: <strong>{formatMonthsLabel(o.probationMonths)}</strong>
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td>
                        <code style={{ fontSize: "12px", background: "#f1f5f9", padding: "2px 6px", borderRadius: 4 }}>
                          {o.refId || "—"}
                        </code>
                      </td>
                      <td>
                        {String(o.status || "").toLowerCase() === "accepted" ? (
                          <div>
                            <span className="badge bg-success-subtle text-success fw-bold px-2 py-1 rounded-pill">
                              <i className="bi bi-patch-check-fill me-1"></i> Accepted
                            </span>
                            {o.acceptedAt && (
                              <div className="admin-note" style={{ marginTop: 3, fontSize: "11px" }}>
                                {fmtDate(o.acceptedAt)}
                              </div>
                            )}
                          </div>
                        ) : String(o.status || "").toLowerCase() === "rejected" ? (
                          <div>
                            <span className="badge bg-danger-subtle text-danger fw-bold px-2 py-1 rounded-pill">
                              <i className="bi bi-x-octagon-fill me-1"></i> Rejected
                            </span>
                            {o.rejectReason && (
                              <div className="admin-note" style={{ marginTop: 3, fontSize: "11px", maxWidth: 160 }} title={o.rejectReason}>
                                {o.rejectReason}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="badge bg-warning-subtle text-warning-emphasis fw-bold px-2 py-1 rounded-pill">
                            <i className="bi bi-hourglass-split me-1"></i> {o.status || "Pending"}
                          </span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{ padding: "4px 8px", fontSize: "12px" }}
                            onClick={() => setViewModalOffer(o)}
                            title="View Full Offer Letter"
                          >
                            <i className="bi bi-eye"></i> View
                          </button>
                          {o.acceptToken && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              style={{ padding: "4px 8px", fontSize: "12px" }}
                              onClick={() => {
                                const url = `${window.location.origin}/offer-accept/${o.acceptToken}`;
                                navigator.clipboard?.writeText(url);
                                setSuccessMsg(`Copied Offer Acceptance Link for ${o.candidateName}!`);
                              }}
                              title="Copy Candidate Accept Link"
                            >
                              <i className="bi bi-link-45deg"></i> Accept Link
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{ padding: "4px 8px", fontSize: "12px" }}
                            onClick={() => handleUseAsTemplate(o)}
                            title="Load Details into Form"
                          >
                            <i className="bi bi-pencil-square"></i> Use
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm text-danger"
                            style={{ padding: "4px 8px", fontSize: "12px" }}
                            disabled={deletingId === o.id}
                            onClick={() => onDeleteOffer(o.id)}
                            title="Delete Record"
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

      {/* Modal: View Offer Letter */}
      {viewModalOffer && (
        <div className="admin-modal-overlay" onClick={() => setViewModalOffer(null)}>
          <div className="admin-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="admin-modal-header">
              <h4 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 700 }}>
                <i className="bi bi-file-earmark-check text-primary me-2"></i>
                {normalizeOfferType(viewModalOffer.offerType || "intern") === "work"
                  ? "Work Offer Letter"
                  : "Intern Offer Letter"}{" "}
                &mdash; {viewModalOffer.candidateName}
              </h4>
              <button
                type="button"
                className="btn-close"
                onClick={() => setViewModalOffer(null)}
                aria-label="Close"
              ></button>
            </div>
            <div className="admin-modal-body">
              <OfficialOfferLetterPaper
                offerType={viewModalOffer.offerType || "intern"}
                candidateName={viewModalOffer.candidateName}
                salutation={viewModalOffer.salutation || "Mr./Ms."}
                role={viewModalOffer.role}
                field={viewModalOffer.field || viewModalOffer.role}
                startDate={viewModalOffer.startDate}
                endDate={viewModalOffer.endDate}
                durationMonths={viewModalOffer.durationMonths}
                probationMonths={viewModalOffer.probationMonths}
                probationEndDate={viewModalOffer.probationEndDate}
                probationContent={viewModalOffer.probationContent}
                compensation={viewModalOffer.compensation}
                termsContent={viewModalOffer.termsContent || ""}
                accepted={String(viewModalOffer.status || "").toLowerCase() === "accepted"}
                acceptedAt={viewModalOffer.acceptedAt || ""}
                rejected={String(viewModalOffer.status || "").toLowerCase() === "rejected"}
                rejectedAt={viewModalOffer.rejectedAt || ""}
                date={fmtDate(viewModalOffer.createdAt)}
                isOngoing={true}
                style={{
                  boxShadow: "0 10px 30px rgba(0, 0, 0, 0.08)",
                  border: "1px solid #cbd5e1",
                }}
              />
            </div>
            <div className="admin-modal-footer">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => window.print()}
              >
                <i className="bi bi-printer me-1"></i> Print / Save PDF
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setViewModalOffer(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Admin() {
  // Start locked; only a successful server check unlocks the dashboard.
  // (Trusting localStorage alone let anyone with devtools open /admin.)
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const [tab, setTab] = useState("applications");
  const [sessions, setSessions] = useState(null);
  const [revoking, setRevoking] = useState("");
  const [deletingTour, setDeletingTour] = useState("");
  const [deletingPhotoId, setDeletingPhotoId] = useState("");
  const [deletingOfferId, setDeletingOfferId] = useState("");
  const [offerPrefill, setOfferPrefill] = useState(null);
  const [deletingAdId, setDeletingAdId] = useState("");
  const [deletingExpenseId, setDeletingExpenseId] = useState("");
  const [financeUnlocked, setFinanceUnlocked] = useState(false);
  const [financePasscode, setFinancePasscode] = useState("");
  const [showFinancePass, setShowFinancePass] = useState(false);
  const [unlockingFinance, setUnlockingFinance] = useState(false);
  const [financeLockErr, setFinanceLockErr] = useState("");
  const [busyMemberId, setBusyMemberId] = useState("");
  const [error, setError] = useState("");
  const [dbWarn, setDbWarn] = useState("");
  const [checkErr, setCheckErr] = useState("");

  const data = useAdminData(tab, Boolean(user), () => setUser(null), tab === "finance" && !financeUnlocked);
  const tabData = (name) => data.entries[name]?.data ?? null;
  const apps = tabData("applications");
  const leads = tabData("leads");
  const authlog = tabData("authlog");
  const interns = tabData("interns");
  const tours = tabData("tours");
  const galleryPhotos = tabData("gallery");
  const offers = tabData("offers");
  const ads = tabData("ads");
  const expenses = tabData("finance");
  const attendanceData = tabData("attendance");
  const setAds = (updater) => data.updateData("ads", updater);
  const setExpenses = (updater) => data.updateData("finance", updater);
  const setAttendanceData = (updater) => data.updateData("attendance", updater);
  const [sessionRevision, setSessionRevision] = useState(0);
  const [checkRevision, setCheckRevision] = useState(0);
  const load = () => {
    setError("");
    data.reload(tab, true);
    if (tab === "authlog") setSessionRevision((value) => value + 1);
  };

  // Verify access with a small authenticated response, never an entire table.
  useEffect(() => {
    const controller = new AbortController();
    const saved = getSavedUser();
    setCheckErr("");
    if (!saved) {
      setChecking(false);
      return;
    }
    setChecking(true);
    getHealth({ signal: controller.signal })
      .then((health) => {
        if (controller.signal.aborted) return;
        setUser(saved);
        setDbWarn(health?.storage === "memory" || health?.db === "unavailable"
          ? "Database is not connected. New submissions are stored temporarily and may disappear."
          : "");
        setChecking(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error.status === 401) clearSession();
        else setCheckErr(error.message || "Could not check your session. Please retry.");
        setChecking(false);
      });
    return () => controller.abort();
  }, [checkRevision]);

  useEffect(() => {
    if (!user || tab !== "authlog") return;
    const controller = new AbortController();
    getSessions({ signal: controller.signal }).then((rows) => {
      if (!controller.signal.aborted) setSessions(rows);
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) setUser(null);
      setError(error.message || "Could not load active sessions.");
    });
    return () => controller.abort();
  }, [user, tab, sessionRevision]);

  useEffect(() => {
    setError("");
    if (!user || tab !== "finance") return;
    const controller = new AbortController();
    getFinanceLockStatus({ signal: controller.signal }).then((status) => {
      if (!controller.signal.aborted) setFinanceUnlocked(Boolean(status?.unlocked));
    }).catch((error) => {
      if (!controller.signal.aborted) setFinanceLockErr(error.message);
    });
    return () => controller.abort();
  }, [user, tab]);

  useEffect(() => {
    if (tab === "finance" && data.entry.status === 403) {
      clearFinanceToken();
      setFinanceUnlocked(false);
      setFinanceLockErr("Finance access expired. Please unlock again.");
    }
  }, [tab, data.entry.status]);

  const removeTour = (id) => {
    setDeletingTour(id);
    deleteTourEnquiry(id)
      .then(() => data.reload("tours", true))
      .catch((e) => setError(e.message))
      .finally(() => setDeletingTour(""));
  };

  const handleAddPhoto = async (payload) => {
    const res = await postGalleryPhoto(payload);
    if (res && res.item) {
      data.reload("gallery", true);
    }
    return res;
  };

  const handleDeletePhoto = async (id) => {
    setDeletingPhotoId(id);
    setError("");
    try {
      await deleteGalleryPhoto(id);
      data.reload("gallery", true);
      return true;
    } catch (e) {
      setError(e.message || "Failed to delete photo.");
      throw e;
    } finally {
      setDeletingPhotoId("");
    }
  };

  const handleSendOffer = async (payload) => {
    const res = await postSendOffer(payload);
    if (res && res.offer) {
      data.reload("offers", true);
    }
    return res;
  };

  const handleDeleteOffer = (id) => {
    if (window.confirm("Are you sure you want to remove this offer letter from history?")) {
      setDeletingOfferId(id);
      deleteOffer(id)
        .then(() => data.reload("offers", true))
        .catch((e) => setError(e.message))
        .finally(() => setDeletingOfferId(""));
    }
  };

  const handlePrepareOfferFromIntern = (intern) => {
    setOfferPrefill({
      offerType: "intern",
      candidateName: intern.name,
      candidateEmail: intern.email,
      role: intern.domain ? `${intern.domain} Intern` : "Software Developer Intern",
      field: intern.domain || "Web Development & Coding",
      durationMonths: parseMonthsValue(intern.duration, 3) || 3,
    });
    setTab("offers");
  };

  const handlePrepareOfferFromJob = (app) => {
    setOfferPrefill({
      offerType: "work",
      candidateName: app.name,
      candidateEmail: app.email,
      role: app.position || "Software Developer",
      field: "Software Development",
    });
    setTab("offers");
  };

  const handleAddAd = async (payload) => {
    const res = await postAdminAd(payload);
    if (res && res.item) {
      setAds((prev) => [res.item, ...(prev || [])]);
    }
    return res;
  };

  const handleUpdateAd = async (id, payload) => {
    const res = await putAdminAd(id, payload);
    if (res && res.item) {
      setAds((prev) => (prev || []).map((a) => (a.id === id ? res.item : a)));
    }
    return res;
  };

  const handleToggleAd = async (id) => {
    const res = await toggleAdminAd(id);
    if (res && res.item) {
      setAds((prev) => (prev || []).map((a) => (a.id === id ? res.item : a)));
    }
    return res;
  };

  const handleDeleteAd = async (id) => {
    setDeletingAdId(id);
    try {
      await deleteAdminAd(id);
      setAds((prev) => (prev || []).filter((a) => a.id !== id));
    } finally {
      setDeletingAdId("");
    }
  };

  const handleAddExpense = async (payload) => {
    const res = await postExpense(payload);
    if (res && res.item) {
      setExpenses((prev) => [res.item, ...(prev || [])]);
    }
    return res;
  };

  const handleUpdateExpense = async (id, payload) => {
    const res = await putExpense(id, payload);
    if (res && res.item) {
      setExpenses((prev) => (prev || []).map((e) => (e.id === id ? res.item : e)));
    }
    return res;
  };

  const handleImportExpenses = async (rows) => {
    const res = await postImportExpenses(rows);
    if (res && Array.isArray(res.items)) {
      setExpenses((prev) => [...res.items, ...(prev || [])]);
    }
    return res;
  };

  const handleDeleteExpense = (id) => {
    if (window.confirm("Are you sure you want to delete this expense record?")) {
      setDeletingExpenseId(id);
      deleteExpense(id)
        .then(() =>
          setExpenses((prev) =>
            (prev || []).filter((e) => String(e.id || e._id || "").trim() !== String(id).trim())
          )
        )
        .catch((e) => setError(e.message))
        .finally(() => setDeletingExpenseId(""));
    }
  };

  const handleUnlockFinance = async (e) => {
    e.preventDefault();
    setFinanceLockErr("");
    if (!financePasscode) {
      setFinanceLockErr("Please enter the Finance passcode.");
      return;
    }
    setUnlockingFinance(true);
    try {
      const res = await postUnlockFinance(financePasscode);
      if (res?.financeToken) {
        setFinanceToken(res.financeToken);
      }
      setFinancePasscode("");
      setFinanceUnlocked(true);
      setExpenses(null);
      data.reload("finance", true);
    } catch (err) {
      setFinanceLockErr(err.message || "Incorrect Finance passcode.");
    } finally {
      setUnlockingFinance(false);
    }
  };

  const handleLockFinance = () => {
    postLockFinance().catch(() => {});
    clearFinanceToken();
    setFinanceUnlocked(false);
    setExpenses([]);
  };

  const handleChangeFinanceLock = async (payload) => {
    return postChangeFinanceLock(payload);
  };

  const handleAddMember = async (payload) => {
    const res = await postAttendanceMember(payload);
    if (res?.item) {
      setAttendanceData((prev) => ({
        members: [res.item, ...(prev?.members || [])],
        records: prev?.records || [],
        workReports: prev?.workReports || [],
      }));
    }
    return res;
  };

  const handleBulkAddMembers = async (membersList) => {
    const res = await postAttendanceMembersBulk(membersList);
    if (res?.added?.length) {
      setAttendanceData((prev) => ({
        members: [...res.added, ...(prev?.members || [])],
        records: prev?.records || [],
        workReports: prev?.workReports || [],
      }));
    }
    return res;
  };

  const handleUpdateMember = async (id, payload) => {
    const res = await putAttendanceMember(id, payload);
    if (res?.item) {
      setAttendanceData((prev) => ({
        members: (prev?.members || []).map((m) => (m.id === id ? res.item : m)),
        records: prev?.records || [],
      }));
    }
    return res;
  };

  const handleDeleteMember = (id) => {
    if (window.confirm("Remove this member and their attendance records?")) {
      setBusyMemberId(id);
      deleteAttendanceMember(id)
        .then(() =>
          setAttendanceData((prev) => ({
            members: (prev?.members || []).filter((m) => m.id !== id),
            records: (prev?.records || []).filter((r) => r.memberId !== id),
          }))
        )
        .catch((e) => setError(e.message))
        .finally(() => setBusyMemberId(""));
    }
  };

  const handleMarkAttendance = async (payload) => {
    const res = await postMarkAttendance(payload);
    if (res && Array.isArray(res.records)) {
      setAttendanceData((prev) => ({
        members: prev?.members || [],
        records: res.records,
      }));
    }
    return res;
  };

  const signOut = () => {
    postLogout().catch(() => {}); // record logout event server-side
    clearSession();
    clearFinanceToken();
    setFinanceUnlocked(false);
    setSessions(null);
    setUser(null);
  };

  const revokeSession = (tokenPreview) => {
    setRevoking(tokenPreview);
    postRevokeSession(tokenPreview)
      .then(() => {
        setSessions((prev) => (prev || []).filter((s) => s.tokenPreview !== tokenPreview));
        data.reload("authlog", true);
      })
      .catch((e) => setError(e.message))
      .finally(() => setRevoking(""));
  };

  if (checking) {
    return (
      <div className="section admin-guard">
        <div className="container" style={{ textAlign: "center" }}>
          <div className="admin-empty">
            <i className="bi bi-hourglass-split"></i> Checking session…
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="section admin-guard">
        <div className="container" style={{ textAlign: "center" }}>
          <div className="info-card" style={{ maxWidth: 520, margin: "0 auto" }}>
            <div className="icon" style={{ margin: "0 auto 14px" }}>
              <i className="bi bi-shield-lock"></i>
            </div>
            {/* The only public view of /admin — it must own the page <h1>.
                Inline fontSize keeps the old <h2> look exactly. */}
            <h1 style={{ marginBottom: 8, fontSize: "1.5rem" }}>Admin area</h1>
            <p style={{ color: "var(--muted)", marginBottom: 22 }}>
              Please sign in with the admin account to view job applications
              and enquiries.
            </p>
            {checkErr && (
              <div className="banner err" style={{ marginBottom: 22, textAlign: "left" }}>
                <i className="bi bi-exclamation-triangle me-1"></i> {checkErr}
              </div>
            )}
            {checkErr && <button type="button" className="btn btn-outline" style={{ marginRight: 12 }} onClick={() => setCheckRevision((value) => value + 1)}>Retry connection</button>}
            <Link to="/login" className="btn btn-primary btn-lg">
              Go to Sign In <i className="bi bi-box-arrow-in-right"></i>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHero
        eyebrow="TCT Admin"
        title="Applications & Enquiries"
        text="Signed in as admin — review job applicants, download resumes and read website enquiries."
        crumb="Admin"
      />

      <section className="section" style={{ paddingTop: 34 }}>
        <div className="container">
          <div className="admin-bar">
            <div className="tech-tabs" role="tablist" style={{ margin: 0 }}>
              <button
                role="tab"
                aria-selected={tab === "applications"}
                className={`tech-tab ${tab === "applications" ? "active" : ""}`}
                onClick={() => setTab("applications")}
              >
                <i className="bi bi-briefcase me-1"></i> Job Applications
                {apps && <span className="admin-count">{data.entries.applications?.total ?? apps.length}</span>}
              </button>
              <button
                role="tab"
                aria-selected={tab === "leads"}
                className={`tech-tab ${tab === "leads" ? "active" : ""}`}
                onClick={() => setTab("leads")}
              >
                <i className="bi bi-envelope me-1"></i> Quote Enquiries
                {leads && <span className="admin-count">{data.entries.leads?.total ?? leads.length}</span>}
              </button>
              <button
                role="tab"
                aria-selected={tab === "interns"}
                className={`tech-tab ${tab === "interns" ? "active" : ""}`}
                onClick={() => setTab("interns")}
              >
                <i className="bi bi-mortarboard me-1"></i> Internships
                {interns && <span className="admin-count">{data.entries.interns?.total ?? interns.length}</span>}
              </button>
              <button
                role="tab"
                aria-selected={tab === "tours"}
                className={`tech-tab ${tab === "tours" ? "active" : ""}`}
                onClick={() => setTab("tours")}
              >
                <i className="bi bi-airplane-engines me-1"></i> Tour Enquiries
                {tours && <span className="admin-count">{data.entries.tours?.total ?? tours.length}</span>}
              </button>
              <button
                role="tab"
                aria-selected={tab === "gallery"}
                className={`tech-tab ${tab === "gallery" ? "active" : ""}`}
                onClick={() => setTab("gallery")}
              >
                <i className="bi bi-images me-1"></i> Photo Gallery
                {galleryPhotos && <span className="admin-count">{data.entries.gallery?.total ?? galleryPhotos.length}</span>}
              </button>
              <button
                role="tab"
                aria-selected={tab === "offers"}
                className={`tech-tab ${tab === "offers" ? "active" : ""}`}
                onClick={() => setTab("offers")}
              >
                <i className="bi bi-file-earmark-check me-1"></i> Offer Letter
                {offers && <span className="admin-count">{data.entries.offers?.total ?? offers.length}</span>}
              </button>
              <button
                role="tab"
                aria-selected={tab === "finance"}
                className={`tech-tab ${tab === "finance" ? "active" : ""}`}
                onClick={() => setTab("finance")}
              >
                <i className={`bi ${financeUnlocked ? "bi-wallet2" : "bi-shield-lock-fill"} me-1`}></i> Finance &amp; Expenses
                {financeUnlocked && expenses && <span className="admin-count">{expenses.length}</span>}
              </button>
              <button
                role="tab"
                aria-selected={tab === "attendance"}
                className={`tech-tab ${tab === "attendance" ? "active" : ""}`}
                onClick={() => setTab("attendance")}
              >
                <i className="bi bi-calendar2-check me-1"></i> Attendance
                {attendanceData && <span className="admin-count">{attendanceData.members.length}</span>}
              </button>
              <button
                role="tab"
                aria-selected={tab === "ads"}
                className={`tech-tab ${tab === "ads" ? "active" : ""}`}
                onClick={() => setTab("ads")}
              >
                <i className="bi bi-megaphone me-1"></i> Advertisements & Popups
                {ads && <span className="admin-count">{ads.length}</span>}
              </button>
              <button
                role="tab"
                aria-selected={tab === "authlog"}
                className={`tech-tab ${tab === "authlog" ? "active" : ""}`}
                onClick={() => setTab("authlog")}
              >
                <i className="bi bi-clock-history me-1"></i> Login Activity
              </button>
            </div>
            <div className="admin-bar-actions">
              <button className="btn btn-outline btn-sm" onClick={load} disabled={data.busy}>
                <i className="bi bi-arrow-clockwise"></i> Refresh
              </button>
              <button className="btn btn-outline btn-sm" onClick={signOut}>
                <i className="bi bi-box-arrow-right"></i> Sign out
              </button>
            </div>
          </div>

          {(error || data.entry.error) && (
            <div className="banner err" style={{ marginBottom: 16 }}>
              <i className="bi bi-exclamation-triangle me-1"></i> {error || data.entry.error}
              <button type="button" className="btn btn-outline btn-sm" onClick={load}>Retry</button>
            </div>
          )}

          {dbWarn && (
            <div className="banner warn" style={{ marginBottom: 16 }}>
              <i className="bi bi-database-exclamation me-1"></i> {dbWarn}
            </div>
          )}

          {data.paged && !["offers", "gallery"].includes(tab) && <AdminListControls data={data} />}
          <Suspense fallback={<div className="admin-empty" role="status">Loading tools…</div>}>
          <div aria-busy={Boolean(data.busy)}>
          {data.entry.error && !data.entry.data ? (
            <div className="admin-empty">This section could not be loaded. Use Retry above.</div>
          ) : tab === "applications" ? (
            apps === null ? (
              <div className="admin-empty">
                <i className="bi bi-hourglass-split"></i> Loading…
              </div>
            ) : (
              <ApplicationsTable rows={apps} onPrepareOffer={handlePrepareOfferFromJob} />
            )
          ) : tab === "leads" ? (
            leads === null ? (
              <div className="admin-empty">
                <i className="bi bi-hourglass-split"></i> Loading…
              </div>
            ) : (
              <LeadsTable rows={leads} />
            )
          ) : tab === "interns" ? (
            interns === null ? (
              <div className="admin-empty">
                <i className="bi bi-hourglass-split"></i> Loading…
              </div>
            ) : (
              <InternshipsTable rows={interns} onPrepareOffer={handlePrepareOfferFromIntern} />
            )
          ) : tab === "tours" ? (
            tours === null ? (
              <div className="admin-empty">
                <i className="bi bi-hourglass-split"></i> Loading…
              </div>
            ) : (
              <TourEnquiriesTable
                rows={tours}
                onDelete={removeTour}
                busyId={deletingTour}
              />
            )
          ) : tab === "gallery" ? (
            galleryPhotos === null ? (
              <div className="admin-empty">
                <i className="bi bi-hourglass-split"></i> Loading…
              </div>
            ) : (
              <AdminGalleryManager
                historyData={data}
                photos={galleryPhotos}
                onAddPhoto={handleAddPhoto}
                onDeletePhoto={handleDeletePhoto}
                deletingId={deletingPhotoId}
              />
            )
          ) : tab === "offers" ? (
            offers === null ? (
              <div className="admin-empty">
                <i className="bi bi-hourglass-split"></i> Loading…
              </div>
            ) : (
              <AdminOfferSender
                historyData={data}
                offers={offers}
                onSendOffer={handleSendOffer}
                onDeleteOffer={handleDeleteOffer}
                deletingId={deletingOfferId}
                prefill={offerPrefill}
                onClearPrefill={() => setOfferPrefill(null)}
              />
            )
          ) : tab === "finance" ? (
            !financeUnlocked ? (
              <div className="admin-offer-card" style={{ maxWidth: 480, margin: "20px auto", textAlign: "center", padding: "34px 28px" }}>
                <div
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: 18,
                    background: "linear-gradient(135deg, #0f172a, #1e3a8a)",
                    color: "#ffffff",
                    display: "grid",
                    placeItems: "center",
                    fontSize: 28,
                    margin: "0 auto 16px",
                    boxShadow: "0 10px 24px rgba(15, 23, 42, 0.18)",
                  }}
                >
                  <i className="bi bi-shield-lock-fill"></i>
                </div>
                <h3 style={{ margin: "0 0 8px", fontSize: "1.35rem", fontWeight: 800, color: "#0f172a" }}>
                  Finance Vault Locked
                </h3>
                <p style={{ color: "#64748b", fontSize: "13.5px", marginBottom: 20 }}>
                  Enter your dedicated Finance Lock passcode to view company expenses, monthly totals, and Excel imports.
                </p>

                {financeLockErr && (
                  <div className="banner err" style={{ marginBottom: 16, textAlign: "left" }}>
                    <i className="bi bi-exclamation-triangle-fill me-1"></i> {financeLockErr}
                  </div>
                )}

                <form onSubmit={handleUnlockFinance} style={{ display: "flex", flexDirection: "column", gap: 12, textAlign: "left" }}>
                  <div style={{ position: "relative" }}>
                    <input
                      type={showFinancePass ? "text" : "password"}
                      className="form-control"
                      style={{ paddingRight: 40, padding: "11px 40px 11px 14px" }}
                      placeholder="Enter Finance Passcode..."
                      value={financePasscode}
                      onChange={(e) => setFinancePasscode(e.target.value)}
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => setShowFinancePass((v) => !v)}
                      style={{
                        position: "absolute",
                        right: 12,
                        top: "50%",
                        transform: "translateY(-50%)",
                        border: "none",
                        background: "transparent",
                        color: "#64748b",
                        cursor: "pointer",
                      }}
                      aria-label={showFinancePass ? "Hide passcode" : "Show passcode"}
                    >
                      <i className={`bi ${showFinancePass ? "bi-eye-slash" : "bi-eye"}`}></i>
                    </button>
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={unlockingFinance} style={{ padding: "11px 18px" }}>
                    {unlockingFinance ? "Verifying…" : <><i className="bi bi-unlock-fill me-1"></i> Unlock Finance Dashboard</>}
                  </button>
                </form>
              </div>
            ) : expenses === null ? (
              <div className="admin-empty">
                <i className="bi bi-hourglass-split"></i> Loading…
              </div>
            ) : (
              <AdminFinanceManager
                expenses={expenses}
                onAddExpense={handleAddExpense}
                onUpdateExpense={handleUpdateExpense}
                onImportExpenses={handleImportExpenses}
                onDeleteExpense={handleDeleteExpense}
                onLockFinance={handleLockFinance}
                onChangeFinanceLock={handleChangeFinanceLock}
                deletingId={deletingExpenseId}
              />
            )
          ) : tab === "attendance" ? (
            attendanceData === null ? (
              <div className="admin-empty">
                <i className="bi bi-hourglass-split"></i> Loading…
              </div>
            ) : (
              <AdminAttendanceManager
                members={attendanceData.members}
                records={attendanceData.records}
                workReports={attendanceData.workReports || []}
                onAddMember={handleAddMember}
                onBulkAddMembers={handleBulkAddMembers}
                onUpdateMember={handleUpdateMember}
                onDeleteMember={handleDeleteMember}
                onMarkAttendance={handleMarkAttendance}
                busyMemberId={busyMemberId}
              />
            )
          ) : tab === "ads" ? (
            ads === null ? (
              <div className="admin-empty">
                <i className="bi bi-hourglass-split"></i> Loading…
              </div>
            ) : (
              <AdminAdsManager
                ads={ads}
                onAddAd={handleAddAd}
                onUpdateAd={handleUpdateAd}
                onToggleAd={handleToggleAd}
                onDeleteAd={handleDeleteAd}
                deletingId={deletingAdId}
              />
            )
          ) : authlog === null ? (
            <div className="admin-empty">
              <i className="bi bi-hourglass-split"></i> Loading…
            </div>
          ) : (
            <>
              <h3 className="careers-col-title" style={{ fontSize: "1.05rem", marginTop: 6 }}>
                <i className="bi bi-hdd-network"></i> Active Sessions
              </h3>
              {sessions === null ? (
                <div className="admin-empty">
                  <i className="bi bi-hourglass-split"></i> Loading…
                </div>
              ) : (
                <SessionsPanel
                  sessions={sessions}
                  onRevoke={revokeSession}
                  busyPreview={revoking}
                />
              )}

              <h3 className="careers-col-title" style={{ fontSize: "1.05rem", marginTop: 26 }}>
                <i className="bi bi-clock-history"></i> Login Activity
              </h3>
              <AuthLogTable rows={authlog} />
            </>
          )}
          </div>
          </Suspense>
        </div>
      </section>
    </>
  );
}
