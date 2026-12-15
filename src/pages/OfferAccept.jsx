import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getOfferByAcceptToken, postAcceptOffer, postRejectOffer } from "../api.js";
import { OfficialOfferLetterPaper } from "../components/OfficialOfferLetter.jsx";

export default function OfferAccept() {
  const { token } = useParams();
  const [loading, setLoading] = useState(true);
  const [offer, setOffer] = useState(null);
  const [error, setError] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await getOfferByAcceptToken(token);
        if (active) setOffer(res.offer || null);
      } catch (err) {
        if (active) setError(err.message || "Offer letter link is invalid or expired.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  const isAccepted = String(offer?.status || "").toLowerCase() === "accepted";
  const isRejected = String(offer?.status || "").toLowerCase() === "rejected";

  const handleAccept = async (e) => {
    e.preventDefault();
    if (!agreed) {
      setError("Please tick the checkbox to confirm you accept all Terms & Conditions.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const res = await postAcceptOffer(token, { agreed: true });
      setOffer((prev) =>
        prev
          ? { ...prev, status: res.status || "Accepted", acceptedAt: res.acceptedAt || new Date().toISOString() }
          : prev
      );
      setSuccessMsg(res.message || "Offer Letter accepted successfully!");
    } catch (err) {
      setError(err.message || "Could not accept offer letter. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    setError("");
    setRejecting(true);
    try {
      const res = await postRejectOffer(token, { reason: rejectReason.trim() });
      setOffer((prev) =>
        prev
          ? {
              ...prev,
              status: res.status || "Rejected",
              rejectedAt: res.rejectedAt || new Date().toISOString(),
              rejectReason: res.rejectReason || rejectReason.trim(),
            }
          : prev
      );
      setShowRejectBox(false);
      setSuccessMsg(res.message || "Offer Letter declined.");
    } catch (err) {
      setError(err.message || "Could not decline offer letter. Please try again.");
    } finally {
      setRejecting(false);
    }
  };

  return (
    <section className="section" style={{ paddingTop: 44, paddingBottom: 72, background: "#f8fafc", minHeight: "80vh" }}>
      <div className="container" style={{ maxWidth: 820 }}>
        {loading ? (
          <div className="admin-offer-card" style={{ textAlign: "center", padding: 48 }}>
            <i className="bi bi-hourglass-split text-primary" style={{ fontSize: 32 }}></i>
            <p style={{ marginTop: 12, color: "#64748b", fontWeight: 600 }}>Loading your Official Offer Letter…</p>
          </div>
        ) : !offer ? (
          <div className="admin-offer-card" style={{ textAlign: "center", padding: 48 }}>
            <i className="bi bi-exclamation-triangle-fill text-danger" style={{ fontSize: 36 }}></i>
            <h3 style={{ marginTop: 12, fontWeight: 800 }}>Offer Link Unavailable</h3>
            <p style={{ color: "#64748b" }}>{error || "This offer letter link is invalid or has expired."}</p>
            <Link to="/" className="btn btn-primary btn-sm" style={{ marginTop: 10 }}>
              Back to Home
            </Link>
          </div>
        ) : (
          <>
            {isAccepted && (
              <div className="banner ok" style={{ marginBottom: 18, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <span>
                  <i className="bi bi-patch-check-fill me-2"></i>
                  <strong>Offer Accepted!</strong> {successMsg || "Your acceptance has been recorded by Trend Code Technology."}
                </span>
                {offer.acceptedAt && (
                  <span style={{ fontSize: "12.5px", fontWeight: 600 }}>
                    Accepted on{" "}
                    {new Date(offer.acceptedAt).toLocaleString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: true,
                    })}
                  </span>
                )}
              </div>
            )}

            {isRejected && (
              <div className="banner err" style={{ marginBottom: 18, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <span>
                  <i className="bi bi-x-octagon-fill me-2"></i>
                  <strong>Offer Declined / Rejected.</strong>{" "}
                  {offer.rejectReason ? `Reason: ${offer.rejectReason}` : "You have declined this offer letter."}
                </span>
                {offer.rejectedAt && (
                  <span style={{ fontSize: "12.5px", fontWeight: 600 }}>
                    Declined on{" "}
                    {new Date(offer.rejectedAt).toLocaleString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: true,
                    })}
                  </span>
                )}
              </div>
            )}

            {error && (
              <div className="banner err" style={{ marginBottom: 16 }}>
                <i className="bi bi-exclamation-triangle-fill me-2"></i> {error}
              </div>
            )}

            <OfficialOfferLetterPaper
              offerType={offer.offerType || "work"}
              candidateName={offer.candidateName}
              salutation={offer.salutation || "Mr./Ms."}
              role={offer.role}
              field={offer.field}
              date={
                offer.createdAt
                  ? new Date(offer.createdAt).toLocaleDateString("en-GB", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })
                  : ""
              }
              startDate={offer.startDate}
              endDate={offer.endDate || ""}
              durationMonths={offer.durationMonths}
              probationMonths={offer.probationMonths}
              probationEndDate={offer.probationEndDate || ""}
              probationContent={offer.probationContent || ""}
              compensation={offer.compensation || ""}
              termsContent={offer.termsContent || ""}
              accepted={isAccepted}
              acceptedAt={offer.acceptedAt || ""}
              rejected={isRejected}
              rejectedAt={offer.rejectedAt || ""}
            />

            {!isAccepted && !isRejected && (
              <form
                onSubmit={handleAccept}
                className="admin-offer-card"
                style={{ marginTop: 22, borderTop: "4px solid #16a34a" }}
              >
                <h4 style={{ margin: "0 0 8px", fontSize: "1.1rem", fontWeight: 800, color: "#0f172a" }}>
                  <i className="bi bi-check2-square text-success me-2"></i>
                  Respond to Your Official Offer Letter
                </h4>
                <p style={{ margin: "0 0 14px", fontSize: "13.5px", color: "#475569" }}>
                  Ref: <code>{offer.refId}</code> &middot; Please review the Terms &amp; Conditions above before accepting or declining.
                </p>

                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 10,
                    background: "#f8fafc",
                    border: "1px solid #cbd5e1",
                    borderRadius: 10,
                    padding: "12px 14px",
                    cursor: "pointer",
                    marginBottom: 16,
                    fontSize: "13.5px",
                    color: "#1e293b",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={agreed}
                    onChange={(e) => setAgreed(e.target.checked)}
                    style={{ marginTop: 3, width: 17, height: 17 }}
                  />
                  <span>
                    I, <strong>{offer.candidateName}</strong>, have read and agree to all Terms &amp; Conditions of this Offer Letter, including the mandatory 1-month notice period, 2-month salary freeze/release policy, and original certificate submission upon acceptance.
                  </span>
                </label>

                <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    type="submit"
                    className="btn btn-primary btn-lg"
                    disabled={submitting || rejecting}
                    style={{
                      background: "linear-gradient(135deg, #16a34a 0%, #059669 100%)",
                      borderColor: "#16a34a",
                    }}
                  >
                    <i className="bi bi-patch-check-fill me-2"></i>
                    {submitting ? "Submitting Acceptance…" : "Accept Job Offer Letter"}
                  </button>

                  <button
                    type="button"
                    className="btn btn-outline btn-lg text-danger"
                    disabled={submitting || rejecting}
                    style={{ borderColor: "#fca5a5" }}
                    onClick={() => setShowRejectBox((v) => !v)}
                  >
                    <i className="bi bi-x-circle me-2"></i>
                    Decline / Reject Offer
                  </button>
                </div>

                {showRejectBox && (
                  <div
                    style={{
                      marginTop: 16,
                      padding: 14,
                      borderRadius: 10,
                      background: "#fef2f2",
                      border: "1px solid #fecaca",
                    }}
                  >
                    <label className="form-label" style={{ color: "#991b1b" }}>
                      Reason for declining (Optional)
                    </label>
                    <textarea
                      className="form-control"
                      rows={2}
                      placeholder="Optional note / reason..."
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      style={{ marginBottom: 10 }}
                    />
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ background: "#dc2626", borderColor: "#dc2626" }}
                        disabled={rejecting}
                        onClick={handleReject}
                      >
                        {rejecting ? "Declining…" : "Confirm Reject Offer"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setShowRejectBox(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </form>
            )}
          </>
        )}
      </div>
    </section>
  );
}
