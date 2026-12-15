import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getOfferByAcceptToken, postAcceptOffer } from "../api.js";
import { OfficialOfferLetterPaper } from "../components/OfficialOfferLetter.jsx";

export default function OfferAccept() {
  const { token } = useParams();
  const [loading, setLoading] = useState(true);
  const [offer, setOffer] = useState(null);
  const [error, setError] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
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
            />

            {!isAccepted && (
              <form
                onSubmit={handleAccept}
                className="admin-offer-card"
                style={{ marginTop: 22, borderTop: "4px solid #16a34a" }}
              >
                <h4 style={{ margin: "0 0 8px", fontSize: "1.1rem", fontWeight: 800, color: "#0f172a" }}>
                  <i className="bi bi-check2-square text-success me-2"></i>
                  Accept Your Official Offer Letter
                </h4>
                <p style={{ margin: "0 0 14px", fontSize: "13.5px", color: "#475569" }}>
                  Ref: <code>{offer.refId}</code> &middot; Please review the Terms &amp; Conditions above before accepting.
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
                    I, <strong>{offer.candidateName}</strong>, have read and agree to all Terms &amp; Conditions of this Offer Letter, including the 1-month prior relieving notice &amp; notice-period salary hold policy and submission of original certificates upon acceptance.
                  </span>
                </label>

                <button
                  type="submit"
                  className="btn btn-primary btn-lg"
                  disabled={submitting}
                  style={{
                    background: "linear-gradient(135deg, #16a34a 0%, #059669 100%)",
                    borderColor: "#16a34a",
                  }}
                >
                  <i className="bi bi-patch-check-fill me-2"></i>
                  {submitting ? "Submitting Acceptance…" : "Accept Job Offer Letter"}
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </section>
  );
}
