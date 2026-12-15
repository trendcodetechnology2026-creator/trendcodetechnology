import express from "express";
import dns from "dns";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import nodemailer from "nodemailer";
import dotenv from "dotenv";
import multer from "multer";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { DEFAULT_PUBLIC_SITE_URL, normalizeSiteUrl } from "../shared/site.js";
import {
  addMonthsToIsoDate,
  buildDefaultJobTerms,
  buildDefaultProbationContent,
  formatMonthlyCompensationToLpa,
  formatMonthsLabel,
  normalizeOfferType,
  parseMonthsValue,
  parseOfferTermsLines,
} from "../shared/offer.js";
import { sendWhatsApp, whatsappMode } from "./whatsapp.js";
import { parseAdminListQuery, paginateArray, buildListPagePipeline, pageEnvelope } from "./admin-pagination.js";
import { readListSnapshot, invalidateListSnapshot } from "./list-snapshot.js";

// load server/.env if present (email notifications). Values already set in
// the environment (Vercel dashboard env vars) always win — dotenv never
// overrides them.
dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), ".env") });

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IS_SERVERLESS = Boolean(process.env.VERCEL); // set by Vercel runtime
const app = express();
const requestedPort = Number(process.env.PORT);
const PORT = Number.isInteger(requestedPort) && requestedPort > 0 ? requestedPort : 4000;
const LOCAL_PUBLIC_SITE_URL =
  process.env.NODE_ENV === "production" ? `http://localhost:${PORT}` : "http://localhost:5173";
const PUBLIC_SITE_URL = normalizeSiteUrl(
  process.env.PUBLIC_SITE_URL,
  IS_SERVERLESS ? DEFAULT_PUBLIC_SITE_URL : LOCAL_PUBLIC_SITE_URL
);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});
const defaultJsonParser = express.json({ limit: "100kb" });
app.use((req, res, next) => {
  if (
    req.path.startsWith("/api/admin/attendance/members") ||
    req.path === "/api/admin/finance/import"
  ) {
    return next();
  }
  return defaultJsonParser(req, res, next);
});

// ---------- storage ----------
// Three backends, picked automatically:
//   1. MongoDB   — MONGODB_URI set (production on Vercel): durable and shared
//                  by every serverless instance, so the admin panel, sessions
//                  and login-activity log survive cold starts.
//   2. memory    — Vercel without MONGODB_URI: lives only as long as one warm
//                  instance (best effort — data can vanish on cold start).
//   3. JSON file — local dev: server/data/*.json
const DATA_DIR = process.env.TCT_DATA_DIR || path.join(__dirname, "data");
if (!IS_SERVERLESS && !fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const FILES = {
  leads: path.join(DATA_DIR, "leads.json"),
  messages: path.join(DATA_DIR, "messages.json"),
  applications: path.join(DATA_DIR, "applications.json"),
  internships: path.join(DATA_DIR, "internships.json"),
  "tour-enquiries": path.join(DATA_DIR, "tour-enquiries.json"),
  gallery: path.join(DATA_DIR, "gallery.json"),
  offers: path.join(DATA_DIR, "offers.json"),
  ads: path.join(DATA_DIR, "ads.json"),
  expenses: path.join(DATA_DIR, "expenses.json"),
  team: path.join(DATA_DIR, "team.json"),
  attendance: path.join(DATA_DIR, "attendance.json"),
  attendanceMeta: path.join(DATA_DIR, "attendance-meta.json"),
  workReports: path.join(DATA_DIR, "work-reports.json"),
  memberSessions: path.join(DATA_DIR, "member-sessions.json"),
  financeConfig: path.join(DATA_DIR, "finance-config.json"),
  financeSessions: path.join(DATA_DIR, "finance-sessions.json"),
};
// A developer machine can hold the real connection string (server/.env) without
// its own test submissions landing in the live database: locally the file store
// is used unless USE_MONGODB=1 is set explicitly. On Vercel the variable is
// always honoured, so production is unaffected.
const MONGO_URI =
  IS_SERVERLESS || process.env.USE_MONGODB === "1"
    ? (process.env.MONGODB_URI || "").trim()
    : "";

// Several home/office networks refuse SRV lookups, which `mongodb+srv://` needs,
// so USE_MONGODB=1 would fail locally with "querySrv ECONNREFUSED". Only local
// runs are affected — the Vercel resolver is fine.
if (MONGO_URI && !IS_SERVERLESS) {
  try {
    dns.setServers(["8.8.8.8", "1.1.1.1"]);
  } catch {
    /* keep the system resolver */
  }
}
const MEMORY = {
  leads: [],
  messages: [],
  applications: [],
  internships: [],
  "tour-enquiries": [],
  gallery: [],
  offers: [],
  ads: [],
  expenses: [],
  team: [],
  attendance: [],
  workReports: [],
  memberSessions: [],
  financeConfig: [],
  financeSessions: [],
  authlog: [],
  sessions: [],
};

// Resume uploads — disk locally, memory on serverless (email still gets the
// attachment, but the file can't be persisted or re-downloaded there).
const UPLOAD_DIR = path.join(DATA_DIR, "resumes");
if (!IS_SERVERLESS && !fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}
const resumeStorage = IS_SERVERLESS
  ? multer.memoryStorage()
  : multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
      filename: (_req, file, cb) => {
        const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
        cb(null, `${Date.now()}-${safe}`);
      },
    });
const uploadResume = multer({
  storage: resumeStorage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB (Vercel caps body at ~4.5 MB)
  fileFilter: (_req, file, cb) => {
    const ok = /\.(pdf|doc|docx)$/i.test(file.originalname);
    cb(ok ? null : new Error("Only PDF / DOC / DOCX files are allowed."), ok);
  },
});

// Gallery image uploads — memory storage so photos work across both local dev & Vercel serverless
const uploadGallery = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB limit for photos (handles high-res camera / HEIC files)
  fileFilter: (_req, file, cb) => {
    const mime = String(file.mimetype || "").toLowerCase();
    const isSvg = mime.includes("svg") || /\.svg$/i.test(file.originalname || "");
    const isImage =
      !isSvg &&
      ((mime.startsWith("image/") ||
        mime.includes("heic") ||
        mime.includes("heif")) ||
        /\.(jpg|jpeg|png|webp|gif|heic|heif)$/i.test(file.originalname));
    cb(
      isImage
        ? null
        : new Error("Only raster image files (JPG, PNG, WebP, HEIC, GIF) are allowed."),
      Boolean(isImage)
    );
  },
});

// Gallery media uploads (photos & videos) — memory storage
const uploadGalleryMedia = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB limit
  fileFilter: (_req, file, cb) => {
    const mime = String(file.mimetype || "").toLowerCase();
    const name = file.originalname || "";
    const isSvg = mime.includes("svg") || /\.svg$/i.test(name);
    const isImage =
      !isSvg &&
      (mime.startsWith("image/") ||
        mime.includes("heic") ||
        mime.includes("heif") ||
        /\.(jpg|jpeg|png|webp|gif|heic|heif)$/i.test(name));
    const isVideo =
      mime.startsWith("video/") ||
      /\.(mp4|webm|mov|m4v|ogg|ogv)$/i.test(name);
    cb(
      isImage || isVideo
        ? null
        : new Error("Only image (JPG, PNG, WebP, HEIC, GIF) or video (MP4, WebM, MOV, M4V, OGG) files are allowed."),
      Boolean(isImage || isVideo)
    );
  },
});

// Simple per-IP rate limiter for public form submission endpoints
const PUBLIC_RATE_STORE = new Map();
function rateLimitPublic(maxHits = 25, windowMs = 15 * 60 * 1000) {
  return (req, res, next) => {
    const ip =
      String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
      req.ip ||
      "unknown";
    const now = Date.now();
    const entry = PUBLIC_RATE_STORE.get(ip);
    if (!entry || now > entry.resetAt) {
      PUBLIC_RATE_STORE.set(ip, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (entry.count >= maxHits) {
      return res.status(429).json({
        error: "Too many submissions from this IP. Please wait a few minutes and try again.",
      });
    }
    entry.count += 1;
    next();
  };
}

// --- MongoDB (optional) ----------------------------------------------------
// The connection promise is cached on globalThis so every warm serverless
// invocation reuses the same pool instead of reconnecting per request.
const MONGO_RETRY_MS = 15_000; // reads: after a failed connect, stop retrying
const MONGO_WRITE_PROBE_MS = 10_000; // writes: retry at most this often
// `fresh` (used by writes) shortens the cooldown so a record is never kept in
// memory while the database is already reachable again — after an Atlas blip
// the old long cooldown made writes and reads disagree for a whole minute.
async function getDb({ fresh = false } = {}) {
  if (!MONGO_URI) return null;
  const g = globalThis;
  if (!g.__tctMongoDb) {
    // A blocked/unreachable Atlas would otherwise cost serverSelectionTimeoutMS
    // on EVERY request (login does 3-4 storage calls → 30s+ hangs).
    const wait = fresh ? MONGO_WRITE_PROBE_MS : MONGO_RETRY_MS;
    if (Date.now() - (g.__tctMongoFailAt || 0) < wait) return null;
    g.__tctMongoFailAt = 0; // allow the attempt below to actually run
    g.__tctMongoDb = (async () => {
      const { MongoClient } = await import("mongodb");
      const client = new MongoClient(MONGO_URI, {
        maxPoolSize: 5,
        serverSelectionTimeoutMS: 3000, // keep a blocked Atlas from stalling forms
      });
      await client.connect();
      g.__tctMongoOk = true;
      g.__tctMongoErr = "";
      console.log("[db] MongoDB connected");
      return client.db();
    })().catch((err) => {
      g.__tctMongoDb = null; // retry after MONGO_RETRY_MS, not on every call
      g.__tctMongoFailAt = Date.now();
      g.__tctMongoOk = false;
      // Keep the last reason around so /api/health?connect=1 can report it
      // (this is how we tell an Atlas IP-allowlist block from a bad password).
      g.__tctMongoErr = String(err && err.message ? err.message : err).slice(0, 300);
      throw err;
    });
  }
  try {
    return await g.__tctMongoDb;
  } catch (err) {
    console.error(
      `[db] MongoDB unavailable — using ${IS_SERVERLESS ? "memory" : "file"} storage (${err.message})`
    );
    return null;
  }
}

// Read-only status for /api/health — never triggers a connection itself.
function dbStatus() {
  if (!MONGO_URI) return "not-configured";
  const g = globalThis;
  if (g.__tctMongoOk) return "connected";
  if (g.__tctMongoFailAt) return "unavailable";
  return "not-tried-yet";
}

// Force a fresh connect attempt (ignores the 60s fail cache) so ops can tell
// whether Atlas is reachable again without waiting for the cache to expire.
async function probeDb() {
  if (!MONGO_URI) return "not-configured";
  const g = globalThis;
  // Clear the fail cache so this is a real attempt, not a cached "no".
  g.__tctMongoFailAt = 0;
  g.__tctMongoDb = null;
  try {
    await getDb();
  } catch {
    /* getDb already logged and stored the reason */
  }
  return dbStatus();
}

// Every list lives in one Mongo document per key: { _id: "leads", items: [] }
const listKey = (file) => path.basename(file, ".json");

async function listGet(file) {
  const key = listKey(file);
  const db = await getDb();
  if (db) {
    const doc = await db.collection("lists").findOne({ _id: key });
    return (doc && doc.items) || [];
  }
  if (IS_SERVERLESS) return MEMORY[key] || [];
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}

async function listSet(file, list) {
  invalidateListSnapshot(file);
  const key = listKey(file);
  const db = await getDb({ fresh: true }); // write: prefer the DB over memory
  if (db) {
    await db
      .collection("lists")
      .updateOne({ _id: key }, { $set: { items: list } }, { upsert: true });
    return;
  }
  if (IS_SERVERLESS) {
    MEMORY[key] = list;
    return;
  }
  try {
    fs.writeFileSync(file, JSON.stringify(list, null, 2));
  } catch (err) {
    // Read-only filesystem: still accept the record, just log it loudly so
    // nothing is silently lost.
    console.warn(`[storage] persist failed for ${key}:`, err.message);
    console.log("[storage]", JSON.stringify(list[list.length - 1]));
  }
}

// Atomic append — no read-modify-write race when two requests land together.
// `max` keeps the list bounded (e.g. the last 500 login events).
async function listAppend(file, item, max = 0) {
  const key = listKey(file);
  const db = await getDb({ fresh: true }); // write: prefer the DB over memory
  if (db) {
    const col = db.collection("lists");
    if (max > 0) {
      await col.updateOne(
        { _id: key },
        [
          {
            $set: {
              items: {
                $slice: [{ $concatArrays: [{ $ifNull: ["$items", []] }, [item]] }, -max],
              },
            },
          },
        ],
        { upsert: true }
      );
    } else {
      await col.updateOne({ _id: key }, { $push: { items: item } }, { upsert: true });
    }
    return;
  }
  const list = await listGet(file);
  list.push(item);
  if (max > 0 && list.length > max) list.splice(0, list.length - max);
  await listSet(file, list);
}

// --- same names the routes already use (now async — callers await) ---------
const readList = (file) => listGet(file);
const writeList = (file, list) => listSet(file, list);
const appendList = (file, item, max = 0) => listAppend(file, item, max);

async function readAdminPage(file, options) {
  const key = listKey(file);
  const db = await getDb();
  if (db) {
    const [result] = await db.collection("lists").aggregate(buildListPagePipeline(key, options), {
      maxTimeMS: 10000,
      collation: { locale: "simple" },
    }).toArray();
    return pageEnvelope(result?.rows || [], result?.count?.[0]?.value || 0, options);
  }
  const rows = IS_SERVERLESS ? MEMORY[key] || [] : await readListSnapshot(file);
  return paginateArray(rows, key, options);
}

// Legacy callers keep their array response; the dashboard opts into bounded pages.
function adminListRoute(file, { map = (row) => row, legacyLimit = 0, seed } = {}) {
  return async (req, res, next) => {
    try {
      const options = parseAdminListQuery(req.query);
      res.setHeader("Cache-Control", "private, no-store");
      if (seed) {
        const db = await getDb();
        if (db) {
          await db.collection("lists").updateOne(
            { _id: listKey(file) }, { $setOnInsert: { items: seed } }, { upsert: true }
          );
        } else if (!IS_SERVERLESS && !fs.existsSync(file)) {
          await listSet(file, [...seed]);
        }
      }
      if (options.paged) {
        const page = await readAdminPage(file, options);
        return res.json({ ...page, items: page.items.map(map) });
      }
      let rows = (await readList(file)).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
      if (legacyLimit) rows = rows.slice(0, legacyLimit);
      return res.json(rows.map(map));
    } catch (error) {
      if (error.status === 400) return res.status(400).json({ error: error.message });
      next(error);
    }
  };
}

// Reads list, initializing with defaultSeed ONLY if the key/file has never been created.
// If the collection or file exists with 0 items ([]), it honors the empty list and never resurrects seeds.
async function readListWithSeed(file, defaultSeed = []) {
  const key = listKey(file);
  const db = await getDb();
  if (db) {
    const doc = await db.collection("lists").findOne({ _id: key });
    if (!doc) {
      const initial = Array.isArray(defaultSeed) ? [...defaultSeed] : [];
      try {
        await db.collection("lists").updateOne(
          { _id: key },
          { $set: { items: initial, initializedAt: new Date().toISOString() } },
          { upsert: true }
        );
      } catch (err) {
        console.warn(`[storage] mongo seed upsert failed for ${key}:`, err.message);
      }
      return initial;
    }
    return Array.isArray(doc.items) ? doc.items : [];
  }

  if (IS_SERVERLESS) {
    if (MEMORY[key] === undefined || MEMORY[key] === null) {
      MEMORY[key] = Array.isArray(defaultSeed) ? [...defaultSeed] : [];
    }
    return MEMORY[key];
  }

  try {
    if (!fs.existsSync(file)) {
      const initial = Array.isArray(defaultSeed) ? [...defaultSeed] : [];
      fs.writeFileSync(file, JSON.stringify(initial, null, 2));
      return initial;
    }
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.error(`[storage] error reading list ${key}:`, err.message);
    return [];
  }
}

const VALID_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- email notifications ----------
const DEFAULT_SMTP_HOST = "smtp.gmail.com";
const DEFAULT_SMTP_PORT = 465;
const DEFAULT_SMTP_USER = "trendcodetechnology2026@gmail.com";

const SMTP_HOST = process.env.SMTP_HOST || DEFAULT_SMTP_HOST;
const SMTP_PORT = Number(process.env.SMTP_PORT) || DEFAULT_SMTP_PORT;
const SMTP_USER = process.env.SMTP_USER || DEFAULT_SMTP_USER;
const SMTP_PASS = (process.env.SMTP_PASS || "").replace(/\s+/g, "");
const NOTIFY_EMAIL = process.env.NOTIFY_EMAIL || SMTP_USER;

function makeTransport() {
  if (!SMTP_PASS) return null;

  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 25000,
  });
}

const mailer = makeTransport();

console.log(
  mailer
    ? `[mail] SMTP configured → host=${SMTP_HOST} port=${SMTP_PORT} user=${SMTP_USER}`
    : "[mail] SMTP NOT configured"
);

// Vercel stops all work the moment the response is sent, so notifications
// (thank-you mail, owner alerts, WhatsApp) must be awaited BEFORE responding;
// fire-and-forget would be cut off mid-SMTP-send.
const NOTIFY_WAIT_MS = 9000;
function boundedWait(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function runNotifications(fns) {
  const all = Promise.all(
    fns.map((fn) =>
      fn().catch((err) => console.error("[notify] failed:", err?.message || err))
    )
  );
  // Always await notification delivery with a timeout:
  // 1. On Vercel serverless, container freeze drops unawaited network sockets.
  // 2. Bounded wait guarantees the client response is never stalled longer than NOTIFY_WAIT_MS.
  return boundedWait(all, NOTIFY_WAIT_MS);
}

// Attachment for emails — works for both disk (local) and memory (serverless)
function buildResumeAttachment(record, buffer) {
  if (!record.resumeFile) return [];
  const filename = record.resumeFile.replace(/^\d+-/, "");
  const content = buffer || record.resumeBuffer || null;
  if (content) return [{ filename, content }];
  return [{ filename, path: path.join(UPLOAD_DIR, record.resumeFile) }];
}

// ---------- WhatsApp alerts (see server/whatsapp.js) ----------
// Meta WhatsApp Cloud API when configured, CallMeBot as the legacy fallback.
async function notifyWhatsApp(lead) {
  const text =
    `🔔 New enquiry — ${lead.name}\n` +
    `📞 ${lead.phone || "-"}\n` +
    (lead.email ? `📧 ${lead.email}\n` : "") +
    `🛠 ${lead.service || "-"}\n\n` +
    `${String(lead.message || "").slice(0, 300)}`;
  const result = await sendWhatsApp(text);
  if (result.ok) console.log(`[lead] WhatsApp alert sent for ${lead.name}`);
}

async function notifyNewLead(lead) {
  if (!mailer) {
    console.log(`[lead] ${lead.name} <${lead.email}> — ${lead.service || "general"} (SMTP not configured, saved to file)`);
    return;
  }
  const text = [
    `New enquiry from the website:`,
    ``,
    `Name:    ${lead.name}`,
    `Email:   ${lead.email || "(not provided)"}`,
    `Phone:   ${lead.phone || "-"}`,
    `Service: ${lead.service || "-"}`,
    `Message: ${lead.message}`,
    ``,
    `Time: ${lead.createdAt}`,
  ].join("\n");
  try {
    await mailer.sendMail({
      from: `"TCT Website" <${SMTP_USER}>`,
      to: NOTIFY_EMAIL,
      subject: `🔔 New enquiry — ${lead.name}${lead.service ? ` (${lead.service})` : ""}`,
      text,
      ...(lead.email ? { replyTo: lead.email } : {}),
    });
    console.log(`[lead] emailed notification for ${lead.name}`);
  } catch (err) {
    console.error("[lead] email failed:", err.message);
  }
}

// ---------- thank-you auto reply (company mailbox -> the sender) ----------
// Every form on the site — careers, internship, quote/enquiry — gets a
// "Thank you for your interest" confirmation FROM the company's own mail
// address TO the address the visitor typed into the form, the same way
// other companies' career pages acknowledge applications. Fire-and-forget:
// it must never block or fail the API response.
const escapeHtml = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );

const THANK_YOU_SIGNATURE =
  "<b>Trend Code Technology</b><br>" +
  "We Build Your Future<br>" +
  "+91 93848 47922 · trendcodetechnology2026@gmail.com<br>" +
  "No. 215, 2nd Floor, Shakthi Nagar, Near ICICI Bank, Ganapathy, Coimbatore — 641006";

// Mail assets: the owner drops banners + logo into server/mail-assets/
// (see README.txt there). They are re-read on EVERY send — replace a file any
// time, no restart — and attached with CID so images render inline for every
// recipient without needing a hosted URL. Missing files fall back to the
// styled HTML below.
const MAIL_ASSETS_DIR = path.join(__dirname, "mail-assets");
const MAIL_ASSET_EXTS = [".png", ".jpg", ".jpeg", ".webp"];

function attachMailAsset(attachments, base, cid) {
  for (const ext of MAIL_ASSET_EXTS) {
    const file = path.join(MAIL_ASSETS_DIR, base + ext);
    if (fs.existsSync(file)) {
      attachments.push({ filename: path.basename(file), cid, path: file });
      return true;
    }
  }
  return false;
}

const THANK_YOU_KINDS = {
  tour: {
    subject: "Thank you for your interest — TCT Tourism",
    intro: (detail) =>
      `We've received your tour enquiry${
        detail ? ` for <b>${escapeHtml(detail)}</b>` : ""
      }.`,
    next: "Our travel desk will send you 2–3 itinerary options with final pricing within 24 hours.",
    more:
      "Want it faster? WhatsApp +91 93848 47922 any time — the desk replies 24×7.",
    cta: { label: "Browse tour packages", href: `${PUBLIC_SITE_URL}/tourism` },
  },
  career: {
    subject: "Thank you for your interest — Trend Code Technology",
    intro: (detail) =>
      `We've received your application for <b>${escapeHtml(detail || "the position you applied for")}</b>.`,
    next:
      "Our HR team will review it and get back to you within a few working days.",
    more:
      "While you wait, feel free to browse our other open roles — every application reaches the same HR inbox.",
    cta: { label: "View open positions", href: `${PUBLIC_SITE_URL}/careers` },
  },
  internship: {
    subject: "Thank you for your interest — Trend Code Technology Internship",
    intro: (detail) =>
      `We've received your internship application${
        detail ? ` for the <b>${escapeHtml(detail)}</b> domain` : ""
      }.`,
    next: "Our HR team will review it and contact you about the next steps.",
    more:
      "We run live projects across development, digital marketing, AI and IoT — you are paired with a mentor from day one.",
    cta: { label: "Explore internship tracks", href: `${PUBLIC_SITE_URL}/internship` },
  },
  enquiry: {
    subject: "Thank you for your interest — Trend Code Technology",
    intro: () => "We've received your enquiry.",
    next: "Our team will look into it and reply within 24 hours.",
    more:
      "Need a faster answer? WhatsApp or call +91 93848 47922 — we reply 24×7.",
    cta: { label: "Explore our services", href: `${PUBLIC_SITE_URL}/services` },
  },
};

async function sendThankYou(to, name, kind = "enquiry", detail = "") {
  if (!to || !VALID_EMAIL.test(to)) return;
  if (!mailer) {
    console.log(`[thankyou] SMTP not configured — skipped for ${to} (${kind})`);
    return;
  }
  const k = THANK_YOU_KINDS[kind] || THANK_YOU_KINDS.enquiry;
  const safeName = escapeHtml(name || "there");

  const attachments = [];
  // Priority: the owner's shared "email banner" image (used as the HEADER and
  // FOOTER background with logo/address over it) -> separate header/footer
  // banners -> styled HTML fallbacks.
  const hasEmailBanner = attachMailAsset(attachments, "email banner", "tct-email-banner@asset");
  const hasBanner =
    !hasEmailBanner && attachMailAsset(attachments, "header-banner", "tct-header@banner");
  const hasFooter =
    !hasEmailBanner && attachMailAsset(attachments, "footer-banner", "tct-footer@banner");
  const hasLogo =
    (hasEmailBanner || !hasBanner) && attachMailAsset(attachments, "logo", "tct-logo@asset");
  const hasWatermark = attachMailAsset(attachments, "watermark", "tct-watermark@asset");

  // Shared background style for the owner's email banner (dark fallback colour
  // keeps the mail looking intentional in clients that block background images).
  const bannerBg =
    "background-image:url('cid:tct-email-banner@asset');background-size:cover;background-position:center;background-repeat:no-repeat;background-color:#0f172a";

  // Header — owner's banner background with the website-style logo + name on top
  const header = hasEmailBanner
    ? `<div style="${bannerBg};padding:16px 26px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${
          hasLogo
            ? '<td width="58" style="width:58px"><img src="cid:tct-logo@asset" width="46" alt="" style="display:block;width:46px;height:auto;border:0"></td>'
            : ""
        }<td style="font-family:Arial,Helvetica,sans-serif;padding-left:14px">
            <div style="color:#0284c7;font-size:20px;font-weight:700;line-height:1.2">Trend Code Technology</div>
            <div style="color:#fb923c;font-size:10.5px;letter-spacing:2.6px;font-weight:700;text-shadow:0 1px 3px rgba(0,0,0,.6)">WE BUILD YOUR FUTURE</div>
          </td></tr></table>
      </div>`
    : hasBanner
      ? '<img src="cid:tct-header@banner" width="600" alt="Trend Code Technology" style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;text-decoration:none">'
      : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0f172a"><tr>${
          hasLogo
            ? '<td width="58" style="width:58px;padding-left:24px"><img src="cid:tct-logo@asset" width="46" alt="" style="display:block;width:46px;height:auto;border:0"></td>'
            : ""
        }<td style="padding:18px 24px;font-family:Arial,Helvetica,sans-serif">
            <div style="color:#0284c7;font-size:20px;font-weight:700;line-height:1.2">Trend Code Technology</div>
            <div style="color:#fb923c;font-size:10.5px;letter-spacing:2.6px;font-weight:700">WE BUILD YOUR FUTURE</div>
          </td></tr></table>`;

  // Body — the owner's faint TCT logo watermark sits behind the text
  const bodyStyle = hasWatermark
    ? "background-color:#f5f9ff;background-image:url('cid:tct-watermark@asset');background-repeat:no-repeat;background-position:center center;background-size:440px auto;padding:32px 34px 36px;font-family:Arial,Helvetica,sans-serif;color:#334155;font-size:15px;line-height:1.65"
    : "background-color:#f5f9ff;padding:32px 34px 36px;font-family:Arial,Helvetica,sans-serif;color:#334155;font-size:15px;line-height:1.65";

  // CTA box — brand light-blue ↔ orange gradient that spins continuously
  // while the mouse is over it (hover animation; static gradient elsewhere)
  const button = `<a href="${escapeHtml(k.cta.href)}" class="tct-btn" style="display:inline-block;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;padding:14px 30px;border-radius:9px;background-color:#0284c7;background-image:linear-gradient(90deg,#0284c7 0%,#0ea5e9 35%,#f97316 70%,#fb923c 100%);background-size:200% 100%;background-position:0% 50%">${k.cta.label}</a>`;

  // Footer — the SAME owner banner as background with the address over it
  const footer = hasEmailBanner
    ? `<div style="${bannerBg};padding:16px 26px;text-align:center;font-family:Arial,Helvetica,sans-serif">
        <div style="color:#ffffff;font-size:12.5px;line-height:1.75;text-shadow:0 1px 3px rgba(0,0,0,.6)">
          <b>Trend Code Technology</b><br>
          No. 215, 2nd Floor, Shakthi Nagar, Near ICICI Bank, Ganapathy, Coimbatore — 641006<br>
          +91 93848 47922 · trendcodetechnology2026@gmail.com
        </div>
      </div>`
    : hasFooter
      ? `<img src="cid:tct-footer@banner" width="600" alt="" style="display:block;width:100%;max-width:600px;height:auto;border:0"><div style="padding:14px 24px 18px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.7;color:#64748b;text-align:center">Trend Code Technology · Ganapathy, Coimbatore — 641006</div>`
      : `<div style="background:#f1f5f9;padding:18px 26px;font-family:Arial,Helvetica,sans-serif;color:#64748b;font-size:12.5px;line-height:1.7">${THANK_YOU_SIGNATURE}</div>`;

  // Outer address line — redundant when the footer banner already shows it
  const bottomLine = hasEmailBanner
    ? ""
    : `<table role="presentation" width="600" align="center" style="width:600px;max-width:100%;margin:12px auto 0"><tr><td style="text-align:center;font-family:Arial,Helvetica,sans-serif;font-size:11.5px;color:#94a3b8;padding:0 12px 26px">No. 215, 2nd Floor, Shakthi Nagar, Near ICICI Bank, Ganapathy, Coimbatore — 641006</td></tr></table>`;

  const html = `<!doctype html><html><body style="margin:0;padding:0;background-color:#eef3fb">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(k.subject)} — Hi ${safeName}, thank you!</div>
<style>
  .tct-btn{transition:box-shadow .2s ease,filter .2s ease}
  .tct-btn:hover{animation:tctShift .9s linear infinite;box-shadow:0 8px 22px rgba(56,189,248,.45),0 8px 26px rgba(249,115,22,.35);filter:brightness(1.06)}
  .tct-btn:active{filter:brightness(.94)}
  @keyframes tctShift{0%{background-position:0% 50%}100%{background-position:-200% 50%}}
  @media (max-width:620px){.tct-wrap{width:100% !important}.tct-btn{display:block !important;text-align:center}}
</style>
<table role="presentation" class="tct-wrap" width="600" cellpadding="0" cellspacing="0" border="0" align="center" style="width:600px;max-width:100%;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 10px 30px rgba(15,23,42,.08)">
  <tr><td>${header}</td></tr>
  <tr>
    <td style="${bodyStyle}">
      <p style="margin:0 0 14px">Hi ${safeName},</p>
      <p style="margin:0 0 14px;font-size:17px;color:#0f172a"><b>Thank you for your interest in <span style="color:#0284c7">Trend Code Technology</span>.</b></p>
      <p style="margin:0 0 14px">${k.intro(detail)}</p>
      <p style="margin:0 0 14px">${k.next}</p>
      <p style="margin:0 0 4px;color:#64748b">${k.more}</p>
      <p style="margin:24px 0 6px">${button}</p>
      <p style="margin:22px 0 0;font-size:13.5px;color:#64748b">If anything needs changing, just reply to this mail — it lands straight with our team.</p>
    </td>
  </tr>
  <tr><td>${footer}</td></tr>
</table>
${bottomLine}
</body></html>`;

  // dev aid: MAIL_DUMP=/path/file.html writes the rendered mail for inspection
  if (process.env.MAIL_DUMP) {
    try {
      fs.writeFileSync(process.env.MAIL_DUMP, html);
    } catch {}
  }

  const text = [
    `Hi ${name || "there"},`,
    "",
    "Thank you for your interest in Trend Code Technology.",
    "",
    String(k.intro("")).replace(/<[^>]+>/g, ""),
    k.next,
    k.more,
    "",
    `${k.cta.label}: ${k.cta.href}`,
    "",
    "Reply to this mail or WhatsApp +91 93848 47922 if you need anything.",
    "",
    "Trend Code Technology — We Build Your Future",
    "Ganapathy, Coimbatore — 641006",
  ].join("\n");
  try {
    await mailer.sendMail({
      from: `"Trend Code Technology" <${SMTP_USER}>`,
      to,
      subject: k.subject,
      text,
      html,
      attachments,
    });
    console.log(
      `[thankyou] sent to ${to} (${kind}) — attachments: ${attachments.length ? attachments.map((a) => a.filename).join(", ") : "none"}`
    );
  } catch (err) {
    console.error(`[thankyou] failed for ${to} (${kind}):`, err.message);
  }
}

// ---------- offer sender (HR work & internship offer letters) ----------
function formatOfferDate(d) {
  if (!d) return "";
  try {
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return String(d);
    return dt.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return String(d);
  }
}

async function sendOfferLetterEmail({
  offerType = "intern",
  candidateName,
  candidateEmail,
  salutation,
  role,
  field,
  startDate,
  endDate = "",
  durationMonths = null,
  probationMonths = 0,
  probationEndDate = "",
  probationContent = "",
  compensation = "",
  termsContent = "",
  acceptUrl = "",
  refId,
}) {
  if (!mailer) {
    throw new Error("SMTP mailer is not configured.");
  }

  const kind = normalizeOfferType(offerType);
  const formattedCompensation = formatMonthlyCompensationToLpa(compensation);
  const parsedDuration = parseMonthsValue(durationMonths, 0);
  const durationLabel = parsedDuration > 0 ? formatMonthsLabel(parsedDuration) : "";
  const parsedProbation = parseMonthsValue(probationMonths, 0);
  const probationLabel = parsedProbation > 0 ? formatMonthsLabel(parsedProbation) : "No Probation";
  const resolvedProbationText =
    String(probationContent || "").trim() ||
    (parsedProbation > 0
      ? buildDefaultProbationContent({
          offerType: kind,
          probationMonths: parsedProbation,
          startDateDisplay: startDate,
          probationEndDateDisplay: probationEndDate,
        })
      : "");

  const attachments = [];
  const hasLogo = attachMailAsset(attachments, "logo", "tctlogo");
  const hasBanner = attachMailAsset(attachments, "email banner", "tctbanner");
  const hasWatermark = attachMailAsset(attachments, "watermark", "tct-watermark@asset");
  const watermarkSrc = hasWatermark ? "cid:tct-watermark@asset" : `${PUBLIC_SITE_URL}/tct-logo.png`;
  const bodyBgStyle = `padding: 36px 32px 28px; background-color: #ffffff; background-image: url('${watermarkSrc}'); background-repeat: no-repeat; background-position: center center; background-size: 360px auto;`;

  const logoHtml = hasLogo
    ? `<img src="cid:tctlogo" alt="Trend Code Technology" style="height: 48px; width: auto; margin-bottom: 12px; display: inline-block;" />`
    : `<img src="${PUBLIC_SITE_URL}/tct-logo.png" alt="Trend Code Technology" style="height: 48px; width: auto; margin-bottom: 12px; display: inline-block;" />`;

  const bannerHtml = hasBanner
    ? `<div style="text-align: center; margin-bottom: 24px;"><img src="cid:tctbanner" alt="Trend Code Technology" style="max-width: 100%; height: auto; border-radius: 8px;" /></div>`
    : "";

  const text =
    kind === "work"
      ? [
          `Dear ${salutation} ${candidateName},`,
          "",
          `We are pleased to offer you the full-time position of "${role}" in the ${field} team at "TREND CODE TECHNOLOGY". Your date of joining will be ${startDate}.${
            formattedCompensation ? ` Your annual compensation package (CTC) will be ${formattedCompensation}.` : ""
          }`,
          "",
          `In this capacity, you are expected to contribute to ${field} deliverables, collaborate with cross-functional teams, maintain high code and quality standards, and fulfill project responsibilities assigned by your reporting manager.`,
          ...(resolvedProbationText
            ? [
                "",
                `Probation Period (${probationLabel}):`,
                resolvedProbationText,
              ]
            : []),
          "",
          "We are delighted to welcome you to TREND CODE TECHNOLOGY and look forward to a mutually rewarding and successful association. Kindly confirm your acceptance of this offer on or before your joining date.",
          "",
          "Reference ID: " + refId,
          "Designation: " + role,
          "Department / Field: " + field,
          "Date of Joining: " + startDate,
          "Probation Period: " + probationLabel + (probationEndDate ? ` (until ${probationEndDate})` : ""),
          ...(formattedCompensation ? ["Compensation: " + formattedCompensation] : []),
          "",
          "Warm regards,",
          "HR & Talent Operations",
          "Trend Code Technology",
          "Ganapathy, Coimbatore — 641006",
          "+91 93848 47922 · trendcodetechnology2026@gmail.com · https://tctechs.in",
        ].join("\n")
      : [
          `Dear ${salutation} ${candidateName},`,
          "",
          `We are pleased to confirm your position as a "${role}" at "TREND CODE TECHNOLOGY"${
            durationLabel ? ` for a duration of ${durationLabel}` : ""
          }. Your internship began on ${startDate} to ${endDate} and is currently ongoing.`,
          "",
          `During this internship, you are expected to contribute to ${field} tasks, assist in coding and debugging activities, and support project requirements as assigned. This internship is designed to enhance your technical skills and provide valuable hands-on industry experience.`,
          ...(resolvedProbationText
            ? [
                "",
                `Probation Period (${probationLabel}):`,
                resolvedProbationText,
              ]
            : []),
          "",
          "We appreciate your contribution so far and look forward to your continued dedication and learning.",
          "",
          "Reference ID: " + refId,
          "Position: " + role,
          "Domain / Field: " + field,
          ...(durationLabel ? ["Duration: " + durationLabel] : []),
          "Internship Period: " + startDate + " to " + endDate,
          ...(parsedProbation > 0
            ? ["Probation Period: " + probationLabel + (probationEndDate ? ` (until ${probationEndDate})` : "")]
            : []),
          "",
          "Warm regards,",
          "HR & Talent Operations",
          "Trend Code Technology",
          "Ganapathy, Coimbatore — 641006",
          "+91 93848 47922 · trendcodetechnology2026@gmail.com · https://tctechs.in",
        ].join("\n");

  const headerSubtitle =
    kind === "work" ? "Official Employment Offer Letter" : "Official Internship Offer & Confirmation";
  const pageTitle =
    kind === "work"
      ? "Offer Letter — Trend Code Technology"
      : "Internship Offer Letter — Trend Code Technology";

  const bodyHtml =
    kind === "work"
      ? `
        <p style="font-size: 15px; line-height: 1.75; color: #334155; margin: 0 0 18px;">
          We are pleased to offer you the full-time position of <strong>&ldquo;${escapeHtml(role)}&rdquo;</strong> in the <strong>${escapeHtml(field)}</strong> team at <strong>&ldquo;TREND CODE TECHNOLOGY&rdquo;</strong>. Your date of joining will be <strong>${escapeHtml(startDate)}</strong>.${
            formattedCompensation
              ? ` Your annual compensation package (CTC) will be <strong>${escapeHtml(formattedCompensation)}</strong>.`
              : ""
          }
        </p>
        <p style="font-size: 15px; line-height: 1.75; color: #334155; margin: 0 0 18px;">
          In this capacity, you are expected to contribute to <strong>${escapeHtml(field)}</strong> deliverables, collaborate with cross-functional teams, maintain high code and quality standards, and fulfill project responsibilities assigned by your reporting manager.
        </p>
        ${
          resolvedProbationText
            ? `<div style="background: #f8fafc; border-left: 4px solid #0284c7; border-radius: 6px; padding: 14px 18px; margin: 0 0 20px;">
                <div style="font-size: 13px; font-weight: 800; color: #0f172a; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 6px;">
                  Probation Period (${escapeHtml(probationLabel)})
                </div>
                <p style="font-size: 14px; line-height: 1.7; color: #334155; margin: 0;">
                  ${escapeHtml(resolvedProbationText)}
                </p>
              </div>`
            : ""
        }
        <p style="font-size: 15px; line-height: 1.75; color: #334155; margin: 0 0 26px;">
          We are delighted to welcome you to TREND CODE TECHNOLOGY and look forward to a mutually rewarding and successful association. Kindly confirm your acceptance of this offer on or before your joining date.
        </p>

        <!-- Summary Card -->
        <table width="100%" cellpadding="0" cellspacing="0" style="background: #f8fafc; border: 1.5px solid #e2e8f0; border-radius: 12px; margin-bottom: 28px;">
          <tr>
            <td style="padding: 16px 20px; border-bottom: 1px solid #e2e8f0;">
              <span style="font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px;">Designation / Role</span><br>
              <strong style="font-size: 15px; color: #0f172a;">${escapeHtml(role)}</strong>
            </td>
            <td style="padding: 16px 20px; border-bottom: 1px solid #e2e8f0;">
              <span style="font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px;">Department / Field</span><br>
              <strong style="font-size: 15px; color: #0f172a;">${escapeHtml(field)}</strong>
            </td>
          </tr>
          <tr>
            <td style="padding: 16px 20px;">
              <span style="font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px;">Date of Joining</span><br>
              <strong style="font-size: 14px; color: #0f172a;">${escapeHtml(startDate)}</strong>
            </td>
            <td style="padding: 16px 20px;">
              <span style="font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px;">Probation Period</span><br>
              <strong style="font-size: 14px; color: #0f172a;">${escapeHtml(probationLabel)}${
                probationEndDate ? ` (until ${escapeHtml(probationEndDate)})` : ""
              }</strong>
            </td>
          </tr>
          ${
            formattedCompensation
              ? `<tr>
                  <td colspan="2" style="padding: 14px 20px; border-top: 1px solid #e2e8f0;">
                    <span style="font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px;">Compensation (CTC)</span><br>
                    <strong style="font-size: 14.5px; color: #0f172a;">${escapeHtml(formattedCompensation)}</strong>
                  </td>
                </tr>`
              : ""
          }
        </table>`
      : `
        <p style="font-size: 15px; line-height: 1.75; color: #334155; margin: 0 0 18px;">
          We are pleased to confirm your position as a <strong>&ldquo;${escapeHtml(role)}&rdquo;</strong> at <strong>&ldquo;TREND CODE TECHNOLOGY&rdquo;</strong>${
            durationLabel ? ` for a duration of <strong>${escapeHtml(durationLabel)}</strong>` : ""
          }. Your internship began on <strong>${escapeHtml(startDate)}</strong> to <strong>${escapeHtml(endDate)}</strong> and is currently ongoing.
        </p>
        <p style="font-size: 15px; line-height: 1.75; color: #334155; margin: 0 0 18px;">
          During this internship, you are expected to contribute to <strong>${escapeHtml(field)}</strong> tasks, assist in coding and debugging activities, and support project requirements as assigned. This internship is designed to enhance your technical skills and provide valuable hands-on industry experience.
        </p>
        ${
          resolvedProbationText
            ? `<div style="background: #f8fafc; border-left: 4px solid #0284c7; border-radius: 6px; padding: 14px 18px; margin: 0 0 20px;">
                <div style="font-size: 13px; font-weight: 800; color: #0f172a; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 6px;">
                  Probation Period (${escapeHtml(probationLabel)})
                </div>
                <p style="font-size: 14px; line-height: 1.7; color: #334155; margin: 0;">
                  ${escapeHtml(resolvedProbationText)}
                </p>
              </div>`
            : ""
        }
        <p style="font-size: 15px; line-height: 1.75; color: #334155; margin: 0 0 26px;">
          We appreciate your contribution so far and look forward to your continued dedication and learning.
        </p>

        <!-- Summary Card -->
        <table width="100%" cellpadding="0" cellspacing="0" style="background: #f8fafc; border: 1.5px solid #e2e8f0; border-radius: 12px; margin-bottom: 28px;">
          <tr>
            <td style="padding: 16px 20px; border-bottom: 1px solid #e2e8f0;">
              <span style="font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px;">Designation / Role</span><br>
              <strong style="font-size: 15px; color: #0f172a;">${escapeHtml(role)}</strong>
            </td>
            <td style="padding: 16px 20px; border-bottom: 1px solid #e2e8f0;">
              <span style="font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px;">Domain / Field</span><br>
              <strong style="font-size: 15px; color: #0f172a;">${escapeHtml(field)}</strong>
            </td>
          </tr>
          <tr>
            <td style="padding: 16px 20px;">
              <span style="font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px;">Internship Period</span><br>
              <strong style="font-size: 14px; color: #0f172a;">${escapeHtml(startDate)} &mdash; ${escapeHtml(endDate)}${
                durationLabel ? ` (${escapeHtml(durationLabel)})` : ""
              }</strong>
            </td>
            <td style="padding: 16px 20px;">
              <span style="font-size: 12px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: 0.8px;">${
                parsedProbation > 0 ? "Probation Period" : "Status"
              }</span><br>
              ${
                parsedProbation > 0
                  ? `<strong style="font-size: 14px; color: #0f172a;">${escapeHtml(probationLabel)}${
                      probationEndDate ? ` (until ${escapeHtml(probationEndDate)})` : ""
                    }</strong>`
                  : `<span style="display: inline-block; background: #ecfdf5; color: #059669; font-weight: 700; font-size: 12.5px; padding: 3px 10px; border-radius: 999px; border: 1px solid #a7f3d0;">Active &middot; Ongoing</span>`
              }
            </td>
          </tr>
        </table>`;

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(pageTitle)}</title>
</head>
<body style="margin: 0; padding: 24px 12px; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; color: #1e293b;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 650px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.08); border: 1px solid #e2e8f0;">
    <!-- Header -->
    <tr>
      <td style="background: linear-gradient(135deg, #0d6efd 0%, #06b6d4 100%); padding: 36px 30px; text-align: center;">
        ${logoHtml}
        <h1 style="margin: 0; color: #ffffff; font-size: 24px; font-weight: 800; letter-spacing: 0.5px;">TREND CODE TECHNOLOGY</h1>
        <p style="margin: 6px 0 0; color: #e0f2fe; font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px;">${escapeHtml(headerSubtitle)}</p>
      </td>
    </tr>
    <!-- Letter Meta bar -->
    <tr>
      <td style="background: #f8fafc; padding: 14px 30px; border-bottom: 1px solid #e2e8f0;">
        <table width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="font-size: 13px; color: #64748b; font-weight: 600;">
              Ref: <span style="color: #0f172a; font-family: monospace;">${escapeHtml(refId)}</span>
            </td>
            <td align="right" style="font-size: 13px; color: #64748b; font-weight: 600;">
              Date: <span style="color: #0f172a;">${new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <!-- Body Content -->
    <tr>
      <td background="${watermarkSrc}" style="${bodyBgStyle}">
        ${bannerHtml}
        <p style="font-size: 16px; color: #0f172a; margin: 0 0 20px; font-weight: 700;">
          Dear ${escapeHtml(salutation)} ${escapeHtml(candidateName)},
        </p>
        ${bodyHtml}

        <!-- Sign-off Block -->
        <div style="border-top: 1.5px solid #e2e8f0; padding-top: 22px; margin-top: 10px;">
          <p style="margin: 0 0 6px; font-size: 14px; color: #64748b;">Warm regards,</p>
          <p style="margin: 0; font-size: 16px; font-weight: 800; color: #0f172a;">HR & Talent Operations</p>
          <p style="margin: 2px 0 0; font-size: 14px; font-weight: 700; color: #0d6efd;">Trend Code Technology</p>
          <p style="margin: 6px 0 0; font-size: 13px; color: #64748b; line-height: 1.5;">
            Ganapathy, Coimbatore &mdash; 641006, Tamil Nadu, India<br>
            Phone: +91 93848 47922 &middot; Email: <a href="mailto:trendcodetechnology2026@gmail.com" style="color: #0d6efd; text-decoration: none;">trendcodetechnology2026@gmail.com</a>
          </p>
        </div>
      </td>
    </tr>
    <!-- Footer -->
    <tr>
      <td style="background-color: #0f172a; padding: 20px 30px; text-align: center; color: #94a3b8; font-size: 12px; line-height: 1.6;">
        &copy; 2026 Trend Code Technology. All Rights Reserved.<br>
        This is an official computer-generated ${kind === "work" ? "offer" : "confirmation"} letter.
      </td>
    </tr>
  </table>
</body>
</html>`;

  const subject =
    kind === "work"
      ? `Official Offer Letter — ${candidateName} | Trend Code Technology`
      : `Official Internship Offer & Confirmation — ${candidateName} | Trend Code Technology`;

  const resolvedTermsLines =
    kind === "work"
      ? parseOfferTermsLines(String(termsContent || "").trim() || buildDefaultJobTerms({ compensation }))
      : [];

  const issueDateDisplay = new Date().toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  const workLogoSrc = hasLogo ? "cid:tctlogo" : `${PUBLIC_SITE_URL}/tct-logo.png`;
  const workHtml =
    kind === "work"
      ? `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(pageTitle)}</title>
</head>
<body style="margin: 0; padding: 24px 12px; background-color: #f1f5f9; font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif; color: #1e293b;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 720px; margin: 0 auto; background-color: #ffffff; border-radius: 14px; overflow: hidden; box-shadow: 0 20px 50px rgba(0,0,0,0.10); border: 1px solid #cbd5e1;">
    <!-- Official Letterhead Header (matches Admin Side Preview) -->
    <tr>
      <td style="padding: 28px 34px 18px;">
        <table width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td valign="top" style="width: 56%;">
              <table cellpadding="0" cellspacing="0">
                <tr>
                  <td valign="middle" style="padding-right: 12px;">
                    <img src="${workLogoSrc}" alt="Trend Code Technology" style="height: 52px; width: auto; display: block;" />
                  </td>
                  <td valign="middle">
                    <div style="font-size: 18px; font-weight: 900; letter-spacing: 0.4px; color: #1e293b; text-transform: uppercase; line-height: 1.15;">TREND CODE TECHNOLOGY</div>
                    <div style="font-size: 10.5px; font-weight: 700; color: #0284c7; letter-spacing: 1.4px; text-transform: uppercase; margin-top: 3px;">WE BUILD YOUR FUTURE</div>
                  </td>
                </tr>
              </table>
            </td>
            <td valign="top" align="right" style="width: 44%; font-size: 11px; line-height: 1.5; color: #475569;">
              No.215, Second Floor, Sakthi Nagar<br>
              Near ICICI Bank, Ganapathy,<br>
              Coimbatore - 641006<br>
              <strong style="color: #0f172a;">Mob: 9384847922</strong><br>
              Email: trendcodetechnology@gmail.com<br>
              Web: <a href="https://tctechs.in/" style="color: #0284c7; text-decoration: none;">https://tctechs.in/</a>
            </td>
          </tr>
        </table>
        <div style="height: 3px; background: linear-gradient(90deg, #0ea5e9 0%, #f97316 100%); border-radius: 999px; margin-top: 16px;"></div>
      </td>
    </tr>

    <!-- Letter Title + Date -->
    <tr>
      <td background="${watermarkSrc}" style="padding: 8px 36px 28px; background-color: #ffffff; background-image: url('${watermarkSrc}'); background-repeat: no-repeat; background-position: center center; background-size: 290px auto;">
        <div style="text-align: center; margin: 6px 0 8px;">
          <span style="font-size: 22px; font-weight: 900; letter-spacing: 2px; color: #0f172a; text-transform: uppercase; border-bottom: 2.5px solid #0f172a; padding-bottom: 3px;">OFFER LETTER</span>
        </div>
        <div style="text-align: right; font-size: 13px; font-weight: 600; color: #334155; text-decoration: underline; margin-bottom: 20px;">
          ${escapeHtml(issueDateDisplay)}
        </div>

        <p style="font-size: 15px; font-weight: 700; color: #0f172a; margin: 0 0 16px;">
          Dear ${escapeHtml(salutation)} ${escapeHtml(candidateName)},
        </p>

        <p style="font-size: 14.5px; line-height: 1.8; color: #334155; text-align: justify; margin: 0 0 14px;">
          &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;We are pleased to offer you the full-time position of &ldquo;<strong style="text-decoration: underline; color: #0f172a;">${escapeHtml(role.toUpperCase())}</strong>&rdquo; in the <strong style="color: #0f172a;">${escapeHtml(field)}</strong> team at &ldquo;<strong style="color: #0f172a;">TREND CODE TECHNOLOGY</strong>&rdquo;. Your date of joining will be <strong style="text-decoration: underline; color: #0f172a;">${escapeHtml(startDate)}</strong>.${
            formattedCompensation
              ? ` Your compensation package will be <strong style="color: #0f172a;">${escapeHtml(formattedCompensation)}</strong>.`
              : ""
          }
        </p>

        <p style="font-size: 14.5px; line-height: 1.8; color: #334155; text-align: justify; margin: 0 0 16px;">
          In this capacity, you are expected to contribute to <strong>${escapeHtml(field)}</strong> deliverables, collaborate with cross-functional teams, maintain high code and quality standards, and fulfill project responsibilities assigned by your reporting manager.
        </p>

        ${
          resolvedProbationText
            ? `<div style="background: #f8fafc; border-left: 4px solid #0284c7; border-radius: 6px; padding: 12px 16px; margin: 0 0 16px;">
                <div style="font-size: 12.5px; font-weight: 800; color: #0f172a; text-transform: uppercase; letter-spacing: 0.4px; margin-bottom: 4px;">
                  Probation Period (${escapeHtml(probationLabel)})
                </div>
                <p style="font-size: 13.5px; line-height: 1.7; color: #334155; text-align: justify; margin: 0;">
                  ${escapeHtml(resolvedProbationText)}
                </p>
              </div>`
            : ""
        }

        ${
          resolvedTermsLines.length
            ? `<div style="background: #fffbeb; border-left: 4px solid #d97706; border-radius: 6px; padding: 12px 16px; margin: 0 0 18px;">
                <div style="font-size: 12.5px; font-weight: 800; color: #0f172a; text-transform: uppercase; letter-spacing: 0.4px; margin-bottom: 6px;">
                  Terms &amp; Conditions
                </div>
                ${resolvedTermsLines
                  .map(
                    (line) =>
                      `<p style="font-size: 13.3px; line-height: 1.65; color: #334155; text-align: justify; margin: 0 0 6px;">${escapeHtml(line)}</p>`
                  )
                  .join("")}
              </div>`
            : ""
        }

        <p style="font-size: 14.5px; line-height: 1.8; color: #334155; text-align: justify; margin: 0 0 22px;">
          We are delighted to welcome you to TREND CODE TECHNOLOGY and look forward to a mutually rewarding and successful association. Kindly review the terms above and confirm your acceptance of this offer.
        </p>

        ${
          acceptUrl
            ? `<div style="text-align: center; margin: 22px 0 26px; padding: 18px; background: #f0fdf4; border: 1.5px solid #bbf7d0; border-radius: 12px;">
                <div style="font-size: 13px; font-weight: 700; color: #166534; margin-bottom: 12px;">
                  Please click below to review &amp; officially accept this Job Offer Letter:
                </div>
                <a href="${escapeHtml(acceptUrl)}" target="_blank" rel="noopener noreferrer" style="display: inline-block; background: linear-gradient(135deg, #16a34a 0%, #059669 100%); color: #ffffff; font-size: 15px; font-weight: 800; text-decoration: none; padding: 13px 28px; border-radius: 10px; box-shadow: 0 6px 18px rgba(22, 163, 74, 0.25);">
                  Accept Job Offer Letter &rarr;
                </a>
              </div>`
            : ""
        }

        <!-- Sign-off -->
        <table width="100%" cellpadding="0" cellspacing="0" style="border-top: 1px solid #e2e8f0; padding-top: 18px; margin-top: 8px;">
          <tr>
            <td valign="bottom">
              <div style="font-size: 13.5px; color: #475569; margin-bottom: 4px;">Sincerely,</div>
              <div style="font-size: 15px; font-weight: 800; color: #0f172a;">TREND CODE TECHNOLOGY</div>
              <div style="font-size: 12.5px; font-weight: 600; color: #0284c7;">HR &amp; Talent Operations</div>
            </td>
            <td align="right" valign="bottom" style="font-size: 11.5px; color: #64748b; font-family: monospace;">
              Ref: ${escapeHtml(refId)}
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <!-- Bottom Accent Strip -->
    <tr>
      <td style="background: linear-gradient(90deg, #0ea5e9 0%, #0284c7 60%, #f97316 100%); padding: 12px 24px; text-align: center; color: #ffffff; font-size: 11.5px; font-weight: 600;">
        https://tctechs.in &middot; +91 93848 47922 &middot; Coimbatore, Tamil Nadu
      </td>
    </tr>
  </table>
</body>
</html>`
      : html;

  await mailer.sendMail({
    from: `"Trend Code Technology" <${SMTP_USER}>`,
    to: candidateEmail,
    bcc: NOTIFY_EMAIL,
    subject,
    text: acceptUrl ? `${text}\n\nAccept your offer letter online: ${acceptUrl}` : text,
    html: workHtml,
    attachments,
  });

  console.log(`[offer] sent ${kind} offer letter to ${candidateEmail} for ${candidateName} (${role})`);
}

// ---------- routes ----------
app.get("/api/health", requireAdmin, async (req, res) => {
  // ?connect=1 forces a real Atlas attempt (and reports why it failed).
  const force = req.query && (req.query.connect === "1" || req.query.connect === "true");
  const db = force ? await probeDb() : dbStatus();
  const g = globalThis;
  res.json({
    ok: true,
    service: "tct-api",
    time: new Date().toISOString(),
    // quick ops diagnostics: which backend is answering requests right now
    storage: MONGO_URI ? "mongodb" : IS_SERVERLESS ? "memory" : "file",
    db,
    dbError: db === "unavailable" || db === "not-tried-yet" ? g.__tctMongoErr || "" : "",
    smtp: mailer ? "configured" : "not-configured",
    // "meta" = Meta WhatsApp Cloud API, "callmebot" = legacy fallback, "off"
    whatsapp: whatsappMode(),
  });
});

app.post("/api/leads", rateLimitPublic(), async (req, res) => {
  const { name, email, phone, service, message } = req.body || {};
  if (!name || !message || (!email && !phone)) {
    return res
      .status(400)
      .json({ error: "Name, a phone number or email, and message are required." });
  }
  if (email && !VALID_EMAIL.test(email)) {
    return res.status(400).json({ error: "Please enter a valid email address." });
  }

  const lead = {
    id: `${Date.now()}`,
    name: String(name).slice(0, 120),
    email: String(email || "").slice(0, 160),
    phone: String(phone || "").slice(0, 40),
    service: String(service || "").slice(0, 80),
    message: String(message).slice(0, 4000),
    source: "quote-form",
    createdAt: new Date().toISOString(),
  };

  await appendList(FILES.leads, lead); // atomic — concurrent leads never clobber

  // Owner alerts (email + WhatsApp) + the "Thank you" auto-reply to the
  // sender. Awaited on Vercel (work started after the response would be
  // frozen mid-send); non-blocking locally.
  await runNotifications([
    () => notifyNewLead(lead),
    () => notifyWhatsApp(lead),
    () => sendThankYou(lead.email, lead.name, "enquiry"),
  ]);

  res.status(201).json({
    ok: true,
    id: lead.id,
    message: "Thanks! Your request reached our team — we'll reply within 24 hours.",
  });
});

// ---------- Job applications (careers) ----------
async function notifyApplication(app_, resumeBuffer = null) {
  // Email
  if (mailer) {
    const text = [
      "New job application from the website:",
      "",
      `Name:      ${app_.name}`,
      `Email:     ${app_.email}`,
      `Phone:     ${app_.phone || "-"}`,
      `Position:  ${app_.position}`,
      `Experience:${app_.experience}`,
      `GitHub:    ${app_.github || "-"}`,
      `Resume:    ${app_.resumeFile ? app_.resumeFile : "(not attached)"}`,
      "",
      `Cover letter:`,
      app_.coverLetter || "-",
      "",
      `Time: ${app_.createdAt}`,
    ].join("\n");
    try {
      await mailer.sendMail({
        from: `"TCT Website" <${SMTP_USER}>`,
        to: NOTIFY_EMAIL,
        subject: `💼 New job application — ${app_.name} (${app_.position})`,
        text,
        replyTo: app_.email,
        attachments: buildResumeAttachment(app_, resumeBuffer),
      });
      console.log(`[application] emailed notification for ${app_.name}`);
    } catch (err) {
      console.error("[application] email failed:", err.message);
    }
  }
  // WhatsApp
  const result = await sendWhatsApp(
    `💼 New job application — ${app_.name}\n` +
      `📋 ${app_.position} (${app_.experience})\n` +
      `📞 ${app_.phone || "-"}\n` +
      `📧 ${app_.email}\n` +
      (app_.github ? `🐙 ${app_.github}\n` : "") +
      (app_.resumeFile ? `📎 resume attached` : "")
  );
  if (result.ok) console.log(`[application] WhatsApp alert sent for ${app_.name}`);
}

// ---------- Tour / travel enquiries (Tourism page form) ----------
async function notifyTourEnquiry(en) {
  // Email — the travel desk's copy of the enquiry
  if (mailer) {
    const text = [
      "New TOUR enquiry from the Tourism page:",
      "",
      `Name:        ${en.name}`,
      `Phone:       ${en.phone}`,
      `Email:       ${en.email || "-"}`,
      `Destination: ${en.destination}`,
      `Scope:       ${en.scope || "-"}`,
      `Travel date: ${en.travelDate || "-"}`,
      `Travellers:  ${en.travelers || "-"}`,
      `Budget:      ${en.budget || "-"}`,
      `Flights:     ${en.flightNeeded || "-"}`,
      `Passports:   ${en.passportAvailable || "-"}`,
      `Message:  ${en.message || "-"}`,
      "",
      `Time: ${en.createdAt}`,
    ].join("\n");
    try {
      await mailer.sendMail({
        from: `"TCT Website" <${SMTP_USER}>`,
        to: NOTIFY_EMAIL,
        subject: `✈️ New tour enquiry — ${en.name} (${en.destination})`,
        text,
        ...(en.email && VALID_EMAIL.test(en.email) ? { replyTo: en.email } : {}),
      });
      console.log(`[tour] emailed notification for ${en.name}`);
    } catch (err) {
      console.error("[tour] email failed:", err.message);
    }
  }
  // WhatsApp — one screen, owner-readable
  const result = await sendWhatsApp(
    `✈️ New tour enquiry — ${en.name}\n` +
      `🌍 ${en.destination}\n` +
      `📅 ${en.travelDate || "—"} · 👥 ${en.travelers || "—"}\n` +
      (en.budget ? `💰 ${en.budget}\n` : "") +
      `📞 ${en.phone}\n` +
      (en.email ? `📧 ${en.email}\n` : "") +
      (en.message ? `\n${String(en.message).slice(0, 200)}` : "")
  );
  if (result.ok) console.log(`[tour] WhatsApp alert sent for ${en.name}`);
}

app.post("/api/tour-enquiries", rateLimitPublic(), async (req, res) => {
  const {
    name,
    phone,
    email,
    travelers,
    travelDate,
    destination,
    budget,
    message,
    indiaOrInternational,
    flightNeeded,
    passportAvailable,
  } = req.body || {};

  if (!name || !phone || !destination) {
    return res
      .status(400)
      .json({ error: "Name, phone and destination are required." });
  }
  if (email && !VALID_EMAIL.test(email)) {
    return res.status(400).json({ error: "Please enter a valid email address." });
  }

  const enquiry = {
    id: `${Date.now()}`,
    name: String(name).slice(0, 120),
    phone: String(phone).slice(0, 40),
    email: String(email || "").slice(0, 160),
    travelers: String(travelers || "").slice(0, 20),
    travelDate: String(travelDate || "").slice(0, 40),
    destination: String(destination).slice(0, 120),
    budget: String(budget || "").slice(0, 60),
    message: String(message || "").slice(0, 2000),
    scope: String(indiaOrInternational || "").slice(0, 20),
    flightNeeded: String(flightNeeded || "").slice(0, 40),
    passportAvailable: String(passportAvailable || "").slice(0, 40),
    source: "tourism-page",
    status: "new",
    createdAt: new Date().toISOString(),
  };

  await appendList(FILES["tour-enquiries"], enquiry);

  await runNotifications([
    () => notifyTourEnquiry(enquiry),
    () =>
      sendThankYou(
        enquiry.email,
        enquiry.name,
        "tour",
        enquiry.destination
      ),
  ]);

  res.status(201).json({
    ok: true,
    id: enquiry.id,
    message:
      "Thanks! Your tour enquiry reached our travel desk — we'll reply with itineraries within 24 hours.",
  });
});

app.get("/api/admin/tour-enquiries", requireAdmin, adminListRoute(FILES["tour-enquiries"], { legacyLimit: 200 }));

app.delete("/api/admin/tour-enquiries", requireAdmin, async (req, res) => {
  const { id } = req.body || {};
  if (!id) return res.status(400).json({ error: "Enquiry id is required." });
  const list = await readList(FILES["tour-enquiries"]);
  const next = list.filter((e) => e.id !== String(id));
  if (next.length === list.length) {
    return res.status(404).json({ error: "Enquiry not found." });
  }
  await writeList(FILES["tour-enquiries"], next);
  res.json({ ok: true, deleted: String(id), remaining: next.length });
});

// ---------- Photo Gallery Endpoints ----------
const SEED_GALLERY = [
  {
    id: "gal-1",
    title: "TCT Engineering Lab & Development Center",
    category: "Office",
    imageUrl: "/slide-2.jpg",
    date: "2026-02-15",
    description: "Our state-of-the-art software engineering floor in Ganapathy, Coimbatore.",
    createdAt: "2026-02-15T10:00:00.000Z",
  },
  {
    id: "gal-2",
    title: "Client Collaboration & Tech Meetup",
    category: "Events",
    imageUrl: "/slide-1.jpg",
    date: "2026-02-20",
    description: "Brainstorming modern cloud architectures and product roadmaps with enterprise partners.",
    createdAt: "2026-02-20T11:30:00.000Z",
  },
  {
    id: "gal-3",
    title: "Code Sprint & Hackathon",
    category: "Workspace",
    imageUrl: "/hero-poster.jpg",
    date: "2026-03-01",
    description: "Full-stack developer sprint solving real-world challenges with AI and modern web frameworks.",
    createdAt: "2026-03-01T15:00:00.000Z",
  },
  {
    id: "gal-4",
    title: "TCT Leadership & Management Team",
    category: "Team",
    imageUrl: "/team/bharath.jpg",
    date: "2026-03-05",
    description: "Under the visionary leadership of Mr. Bharath T, Founder & CEO.",
    createdAt: "2026-03-05T09:00:00.000Z",
  },
  {
    id: "gal-5",
    title: "Team Outing & Annual Retreat",
    category: "Celebrations",
    imageUrl: "/tourism/ooty.jpg",
    date: "2026-03-10",
    description: "Recharging minds amidst the Nilgiri hills during our annual team celebration.",
    createdAt: "2026-03-10T14:00:00.000Z",
  },
  {
    id: "gal-6",
    title: "TCT Brand & Excellence Milestone",
    category: "Achievements",
    imageUrl: "/tct-shirt-logo.png",
    date: "2026-03-12",
    description: "Celebrating 1,150+ completed client deliveries and rapid expansion across sectors.",
    createdAt: "2026-03-12T16:00:00.000Z",
  },
];

// GET /api/gallery (public list)
app.get("/api/gallery", async (_req, res) => {
  try {
    const list = await readListWithSeed(FILES.gallery, SEED_GALLERY);
    const sorted = [...list].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    res.json(sorted);
  } catch (err) {
    console.error("[gallery] error reading list:", err);
    res.json([]);
  }
});

// POST /api/admin/gallery (admin upload / post)
app.get("/api/admin/gallery", requireAdmin, adminListRoute(FILES.gallery, { seed: SEED_GALLERY }));

app.post(
  "/api/admin/gallery",
  requireAdmin,
  (req, res, next) => {
    uploadGalleryMedia.fields([
      { name: "media", maxCount: 1 },
      { name: "image", maxCount: 1 },
    ])(req, res, (err) => {
      if (err) {
        return res.status(400).json({ error: err.message || "Media upload failed." });
      }
      next();
    });
  },
  async (req, res) => {
    try {
      const { title, category, date, description } = req.body || {};
      const uploadedFile =
        req.file ||
        (req.files && ((req.files.media && req.files.media[0]) || (req.files.image && req.files.image[0]))) ||
        null;

      let mediaType = req.body && req.body.mediaType === "video" ? "video" : "image";
      let imageUrl = req.body && req.body.imageUrl ? String(req.body.imageUrl).trim() : "";
      let videoUrl = req.body && req.body.videoUrl ? String(req.body.videoUrl).trim() : "";

      if (uploadedFile) {
        let mime = String(uploadedFile.mimetype || "").toLowerCase();
        const origName = uploadedFile.originalname || "";
        const isVideo =
          mime.startsWith("video/") ||
          /\.(mp4|webm|mov|m4v|ogg|ogv)$/i.test(origName);

        let buf = uploadedFile.buffer;

        if (isVideo) {
          mediaType = "video";
          if (!mime || !mime.startsWith("video/")) {
            if (/\.webm$/i.test(origName)) mime = "video/webm";
            else if (/\.mov$/i.test(origName)) mime = "video/quicktime";
            else if (/\.(ogg|ogv)$/i.test(origName)) mime = "video/ogg";
            else mime = "video/mp4";
          }
          videoUrl = `data:${mime};base64,${buf.toString("base64")}`;
          imageUrl = "";
        } else {
          mediaType = "image";
          if (!mime) mime = "image/jpeg";

          // Auto-convert HEIC/HEIF files to high-quality JPEG so they render in all browsers
          const isHeic =
            /\.(heic|heif)$/i.test(origName) ||
            mime.includes("heic") ||
            mime.includes("heif");

          if (isHeic && buf) {
            try {
              const heicConvert = (await import("heic-convert")).default;
              buf = await heicConvert({
                buffer: buf,
                format: "JPEG",
                quality: 0.88,
              });
              mime = "image/jpeg";
            } catch (convErr) {
              console.warn("[gallery] backend HEIC conversion failed, using original:", convErr.message);
            }
          }

          imageUrl = `data:${mime};base64,${buf.toString("base64")}`;
          videoUrl = "";
        }
      } else {
        const rawUrl = videoUrl || imageUrl;
        const looksLikeVideo =
          mediaType === "video" ||
          /^data:video\//i.test(rawUrl) ||
          /\.(mp4|webm|mov|m4v|ogg|ogv)(\?.*)?$/i.test(rawUrl) ||
          /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/|vimeo\.com\/)/i.test(rawUrl);

        if (looksLikeVideo && rawUrl) {
          mediaType = "video";
          videoUrl = rawUrl;
          imageUrl = "";
        } else {
          mediaType = "image";
          imageUrl = rawUrl;
          videoUrl = "";
        }
      }

      if (!title || !String(title).trim()) {
        return res.status(400).json({ error: "Title is required." });
      }
      if (!imageUrl && !videoUrl) {
        return res.status(400).json({ error: "Please select an image/video file or provide a media URL." });
      }

      const newItem = {
        id: "gal-" + Date.now() + "-" + crypto.randomBytes(3).toString("hex"),
        title: String(title).trim(),
        category: category && String(category).trim() ? String(category).trim() : "General",
        mediaType,
        imageUrl,
        ...(videoUrl ? { videoUrl } : {}),
        date: date && String(date).trim() ? String(date).trim() : new Date().toISOString().slice(0, 10),
        description: description ? String(description).trim() : "",
        createdAt: new Date().toISOString(),
      };

      let list = await readListWithSeed(FILES.gallery, SEED_GALLERY);
      list.unshift(newItem);
      await writeList(FILES.gallery, list);

      res.status(201).json({ ok: true, item: newItem });
    } catch (err) {
      console.error("[gallery] post error:", err);
      const msg = String(err && err.message || "");
      if (/too large|bson|16777216|document/i.test(msg)) {
        return res.status(413).json({
          error: "Media file is too large for database storage. Please upload a smaller clip or use a Video URL (MP4 / YouTube / Vimeo).",
        });
      }
      res.status(500).json({ error: "Failed to post item to gallery." });
    }
  }
);

// DELETE /api/admin/gallery/:id or DELETE /api/admin/gallery
app.delete("/api/admin/gallery/:id?", requireAdmin, async (req, res) => {
  try {
    const rawId = req.params.id || (req.body && req.body.id) || (req.query && req.query.id);
    if (!rawId) {
      return res.status(400).json({ error: "Photo ID is required to delete." });
    }
    const targetId = String(rawId).trim();
    let list = await readListWithSeed(FILES.gallery, SEED_GALLERY);
    const next = list.filter((item) => {
      const itemId = String(item.id || item._id || "").trim();
      return itemId !== targetId;
    });
    if (next.length === list.length) {
      return res.status(404).json({ error: `Photo '${targetId}' not found in gallery.` });
    }
    await writeList(FILES.gallery, next);
    res.json({ ok: true, deleted: targetId, remaining: next.length });
  } catch (err) {
    console.error("[gallery] delete error:", err);
    res.status(500).json({ error: "Failed to delete photo from gallery." });
  }
});

// POST /api/admin/convert-heic (converts uploaded HEIC file to JPEG for instant browser preview and upload)
app.post(
  "/api/admin/convert-heic",
  requireAdmin,
  (req, res, next) => {
    uploadGallery.single("image")(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || "Upload failed." });
      next();
    });
  },
  async (req, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({ error: "No HEIC file provided." });
      }
      const heicConvert = (await import("heic-convert")).default;
      const jpegBuffer = await heicConvert({
        buffer: req.file.buffer,
        format: "JPEG",
        quality: 0.88,
      });
      const b64 = jpegBuffer.toString("base64");
      const safeName = (req.file.originalname || "photo.heic").replace(/\.(heic|heif)$/i, ".jpg");
      res.json({
        ok: true,
        imageUrl: `data:image/jpeg;base64,${b64}`,
        filename: safeName,
        size: jpegBuffer.length,
      });
    } catch (err) {
      console.error("[heic-convert] Error converting HEIC:", err);
      res.status(500).json({ error: "Failed to convert HEIC image: " + err.message });
    }
  }
);

app.post("/api/apply", rateLimitPublic(), uploadResume.single("resume"), async (req, res) => {
  const { name, email, phone, position, experience, github, coverLetter } =
    req.body || {};
  if (!name || !email || !position || !experience) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: "Name, email, position and experience are required." });
  }
  if (!VALID_EMAIL.test(email)) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: "Please enter a valid email address." });
  }

  const application = {
    id: `${Date.now()}`,
    name: String(name).slice(0, 120),
    email: String(email).slice(0, 160),
    phone: String(phone || "").slice(0, 40),
    position: String(position).slice(0, 80),
    experience: String(experience).slice(0, 40),
    github: String(github || "").slice(0, 200),
    coverLetter: String(coverLetter || "").slice(0, 4000),
    resumeFile: req.file ? (req.file.filename || req.file.originalname) : null,
    resumeBuffer: req.file && req.file.buffer ? req.file.buffer : null,
    status: "new",
    createdAt: new Date().toISOString(),
  };

  // the resume buffer is emailed, never stored inside the record itself;
  // with MongoDB it is kept beside it so the admin panel can still download it
  const resumeBuffer = application.resumeBuffer || null;
  delete application.resumeBuffer;
  if (MONGO_URI && resumeBuffer) {
    application.resumeData = resumeBuffer.toString("base64");
  }
  await appendList(FILES.applications, application);

  // Both mails are awaited on Vercel so nothing is cut off after the response.
  const ownerNotify = notifyApplication(application, resumeBuffer);
  await runNotifications([
    () => ownerNotify,
    () => sendThankYou(application.email, application.name, "career", application.position),
  ]);

  res.status(201).json({
    ok: true,
    id: application.id,
    message: "Application received! Our HR team will review it and get back to you.",
  });
});

// ---------- admin auth guard (session-token based) ----------
async function requireAdmin(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    const session = await getSession(token);
    if (!session) {
      return res.status(401).json({ error: "Unauthorized. Please sign in again." });
    }
    req.adminSession = session;
    next();
  } catch (err) {
    next(err);
  }
}

// Downloads a stored resume. Only via short-lived signed link (downloadKey).
// Order: MongoDB copy (Vercel) → local disk copy → clear error.
function contentTypeForResume(name) {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".doc") return "application/msword";
  if (ext === ".docx")
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  return "application/octet-stream";
}

function timingSafeEqualStr(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

app.get("/api/admin/resume/:file", async (req, res) => {
  const { file } = req.params;
  const { key } = req.query;
  const expected = resumeLinkKey(file);
  if (!key || !expected || !timingSafeEqualStr(key, expected)) {
    return res.status(403).json({ error: "Invalid or expired download link." });
  }
  const safe = path.basename(file);

  // 1) MongoDB copy — resumes uploaded on Vercel live beside the record
  if (MONGO_URI) {
    for (const storeFile of [FILES.applications, FILES.internships]) {
      const list = await listGet(storeFile);
      const rec = list.find((r) => r.resumeFile === safe && r.resumeData);
      if (rec) {
        res.setHeader("Content-Type", contentTypeForResume(safe));
        res.setHeader("Content-Disposition", `attachment; filename="${safe}"`);
        return res.send(Buffer.from(rec.resumeData, "base64"));
      }
    }
  }

  // 2) local disk copy
  if (!IS_SERVERLESS) {
    const full = path.join(UPLOAD_DIR, safe);
    if (fs.existsSync(full)) return res.download(full);
  }

  // 3) nothing to serve on this deployment
  return res.status(404).json({
    error: MONGO_URI
      ? "Resume file not found."
      : "Resume files are emailed to the team inbox on this deployment — check NOTIFY_EMAIL.",
  });
});

// Short-lived key so the resume URL is not usable forever or guessable.
const RESUME_KEY_SECRET = process.env.ADMIN_TOKEN || (IS_SERVERLESS ? "" : crypto.randomBytes(32).toString("hex"));
function resumeLinkKey(file) {
  if (!RESUME_KEY_SECRET) return null;
  // rotate daily: links from yesterday still work today, then expire
  const day = new Date().toISOString().slice(0, 10);
  const prev = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  return crypto.createHash("sha256").update(`${file}|${RESUME_KEY_SECRET}|${day}`).digest("hex").slice(0, 32)
    + "." +
    crypto.createHash("sha256").update(`${file}|${RESUME_KEY_SECRET}|${prev}`).digest("hex").slice(0, 32);
}

function withResumeLink(application) {
  const { resumeData, ...rec } = application;
  return {
    ...rec,
    resumeUrl: rec.resumeFile && RESUME_KEY_SECRET
      ? `/api/admin/resume/${encodeURIComponent(rec.resumeFile)}?key=${resumeLinkKey(rec.resumeFile)}`
      : null,
  };
}

app.get("/api/admin/applications", requireAdmin, adminListRoute(FILES.applications, { map: withResumeLink }));

// ---------- admin auth: sessions, login activity, force-logout ----------
const FILES_AUTHLOG = path.join(DATA_DIR, "authlog.json");
const FILES_SESSIONS = path.join(DATA_DIR, "sessions.json");
const MAX_LOGIN_ATTEMPTS = 5; // failed tries before lockout
const LOCKOUT_MINUTES = 15; // lock window
const SESSION_TTL_HOURS = 12; // auto-expiry for admin sessions

// Same storage layer as the lists (MongoDB → memory → file).
const readJson = (file, fallback) =>
  listGet(file).then((list) => (list.length ? list : fallback));
const writeJson = (file, list) => listSet(file, list);

// Sessions replace the old static ADMIN_TOKEN — each login mints its own
// token so the admin can kick a device remotely via force logout.
const readSessions = () => readJson(FILES_SESSIONS, []);
const writeSessions = (list) => writeJson(FILES_SESSIONS, list);

async function createSession(req, email) {
  const token = crypto.randomBytes(24).toString("hex");
  const session = {
    token,
    email,
    ip: clientIp(req),
    device: deviceSummary(req.headers["user-agent"]),
    userAgent: String(req.headers["user-agent"] || "").slice(0, 220),
    location: lookupLocation(clientIp(req)),
    createdAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
  };
  // prune expired (older than TTL) — keeps the list small
  const cutoff = Date.now() - SESSION_TTL_HOURS * 3600 * 1000;
  const db = await getDb({ fresh: true });
  if (db) {
    // One atomic update avoids fetching/rewriting every session during login.
    await db.collection("lists").updateOne({ _id: listKey(FILES_SESSIONS) }, [{
      $set: { items: { $concatArrays: [
        { $filter: { input: { $ifNull: ["$items", []] }, as: "session", cond: {
          $gt: ["$$session.createdAt", new Date(cutoff).toISOString()],
        } } },
        { $literal: [session] },
      ] } },
    }], { upsert: true });
    return token;
  }
  await appendList(FILES_SESSIONS, session);
  const kept = (await readSessions()).filter(
    (s) => new Date(s.createdAt).getTime() > cutoff
  );
  await writeSessions(kept);
  return token;
}

// How stale "last active" may be before we pay a second trip to the database.
// Every admin request used to rewrite the whole session list just to bump
// lastSeenAt, which doubled the response time of the admin dashboard.
const SESSION_TOUCH_MS = 60_000;
async function getSession(token) {
  if (!token) return null;
  const cutoff = Date.now() - SESSION_TTL_HOURS * 3600 * 1000;
  const db = await getDb();
  if (db) {
    const match = { token, createdAt: { $gt: new Date(cutoff).toISOString() } };
    const doc = await db.collection("lists").findOne(
      { _id: listKey(FILES_SESSIONS) }, { projection: { items: { $elemMatch: match } } }
    );
    const found = doc?.items?.[0];
    if (!found) return null;
    if (Date.now() - new Date(found.lastSeenAt || found.createdAt).getTime() > SESSION_TOUCH_MS) {
      found.lastSeenAt = new Date().toISOString();
      await db.collection("lists").updateOne(
        { _id: listKey(FILES_SESSIONS), items: { $elemMatch: match } },
        { $set: { "items.$.lastSeenAt": found.lastSeenAt } }
      );
    }
    return found;
  }
  const list = (await readSessions()).filter(
    (s) => new Date(s.createdAt).getTime() > cutoff
  );
  const found = list.find((s) => s.token === token);
  if (found) {
    const last = new Date(found.lastSeenAt || found.createdAt).getTime();
    if (Date.now() - last > SESSION_TOUCH_MS) {
      found.lastSeenAt = new Date().toISOString();
      await writeSessions(list);
    }
  }
  return found || null;
}

async function revokeSession(token) {
  const db = await getDb({ fresh: true });
  if (db) {
    await db.collection("lists").updateOne(
      { _id: listKey(FILES_SESSIONS) }, { $pull: { items: { token } } }
    );
    return;
  }
  const list = (await readSessions()).filter((s) => s.token !== token);
  await writeSessions(list);
}

// Login activity log + persistence
const readAuthLog = () => readJson(FILES_AUTHLOG, []);
const writeAuthLog = (list) => writeJson(FILES_AUTHLOG, list);

async function logAuthEvent(type, req, extra = {}) {
  const ip = clientIp(req);
  const entry = {
    id: `${Date.now()}`,
    type, // login | logout | failed | force-logout
    email: String(extra.email || "").slice(0, 120),
    ip,
    location: lookupLocation(ip),
    device: deviceSummary(req.headers["user-agent"]),
    userAgent: String(req.headers["user-agent"] || "").slice(0, 220),
    ...extra,
    createdAt: new Date().toISOString(),
  };
  // keep the log bounded (latest 500 events) — atomic append with trim
  await appendList(FILES_AUTHLOG, entry, 500);
  // resolve location in the background (entry is updated for future reads)
  geoLookupAsync(ip);
  return entry;
}

function clientIp(req) {
  return (
    (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "")
      .toString()
      .split(",")[0]
      .trim()
      .replace(/^::ffff:/, "")
      .replace(/^::1$/, "127.0.0.1")
  );
}

function deviceSummary(ua) {
  const s = String(ua || "");
  const browser =
    /Edg\//.test(s) ? "Edge"
    : /OPR\//.test(s) ? "Opera"
    : /Chrome\//.test(s) ? "Chrome"
    : /Safari\//.test(s) ? "Safari"
    : /Firefox\//.test(s) ? "Firefox"
    : "Unknown browser";
  const os =
    /Windows/.test(s) ? "Windows"
    : /Android/.test(s) ? "Android"
    : /iPhone|iPad/.test(s) ? "iOS"
    : /Mac OS X/.test(s) ? "macOS"
    : /Linux/.test(s) ? "Linux"
    : "Unknown OS";
  const type = /Mobile|Android|iPhone/.test(s) ? "Mobile" : "Desktop";
  return `${browser} · ${os} · ${type}`;
}

// IP → approximate location. Uses ip-api.com (free, no key, 45 req/min);
// results are cached so repeated logins don't re-hit the API. Private IPs
// (localhost / LAN) return a local label. On serverless there is no cache
// persistence — each lookup is a best-effort fetch.
const geoCache = new Map(); // ip -> { city, region, country, fetchedAt }
function lookupLocation(ip) {
  if (!ip) return null;
  if (
    /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) ||
    ip === "::1" || ip === "localhost"
  ) {
    return { city: "Local network", region: "", country: "", flag: "🏠" };
  }
  const cached = geoCache.get(ip);
  if (cached && Date.now() - cached.fetchedAt < 24 * 3600 * 1000) return cached;
  return null; // resolved async by geoLookupAsync on first sight
}

function geoLookupAsync(ip) {
  if (!ip || geoCache.has(ip)) return;
  if (
    /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) ||
    ip === "::1"
  ) {
    geoCache.set(ip, { city: "Local network", region: "", country: "", flag: "🏠", fetchedAt: Date.now() });
    return;
  }
  geoCache.set(ip, { city: null, region: null, country: null, flag: null, fetchedAt: Date.now() }); // in-flight marker
  const timeout = AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined;
  fetch(`http://ip-api.com/json/${ip}?fields=city,regionName,country,countryCode`, { signal: timeout })
    .then((r) => r.json())
    .then((g) => {
      if (g && g.country) {
        geoCache.set(ip, {
          city: g.city || "",
          region: g.regionName || "",
          country: g.country || "",
          flag: g.countryCode ? countryCodeFlag(g.countryCode) : null,
          fetchedAt: Date.now(),
        });
      } else {
        geoCache.delete(ip); // allow retry later
      }
    })
    .catch(() => geoCache.delete(ip));
}

function countryCodeFlag(cc) {
  if (!cc || cc.length !== 2) return "";
  return String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 127397 + c.charCodeAt(0)));
}

function locationText(loc) {
  if (!loc) return "Resolving…";
  if (!loc.city && !loc.country) return "Unknown";
  const parts = [loc.city, loc.region].filter(Boolean);
  return `${loc.flag || "📍"} ${parts.join(", ")}${loc.country ? (parts.length ? ", " : "") + loc.country : ""}`;
}

// Brute-force guard, scoped to the caller's IP only. It deliberately does NOT
// match on the admin e-mail: matching globally meant a few typo attempts from
// anywhere could lock the real admin out of their own dashboard.
// Entries written while already locked (`locked: true`) are ignored so an old
// lockout can always expire instead of counting itself again.
async function recentFailureCount(req) {
  const since = Date.now() - LOCKOUT_MINUTES * 60 * 1000;
  const ip = clientIp(req);
  const fails = (await readAuthLog()).filter(
    (e) =>
      e.type === "failed" &&
      !e.locked &&
      new Date(e.createdAt).getTime() > since &&
      e.ip === ip
  );
  return fails.length;
}

// A successful sign-in resets this IP's failure history, so the admin never
// inherits an expired-counter lockout from earlier typo attempts.
async function clearFailedAttempts(req) {
  const ip = clientIp(req);
  const all = await readAuthLog();
  const kept = all.filter((e) => !(e.type === "failed" && e.ip === ip));
  if (kept.length !== all.length) await writeAuthLog(kept);
}

app.post("/api/login", async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required." });
  }

  // Enforce lockout BEFORE verifying credentials so brute-force attempts cannot
  // bypass the rate limit even if they guess the password while locked out.
  const failures = await recentFailureCount(req);
  if (failures >= MAX_LOGIN_ATTEMPTS) {
    return res.status(429).json({
      error: `Too many failed attempts. Try again after ${LOCKOUT_MINUTES} minutes.`,
    });
  }

  const DEFAULT_ADMIN_HASH = "$2b$10$YW.hkgNgffM5FKfZrOl1OO1UbHgtDdefkCIapbGLr.fxBT1HVt8V2";
  const ADMIN_USER = (process.env.ADMIN_USER || "admin@trendcode.com").trim();
  const ADMIN_PASS_HASH = process.env.ADMIN_PASS_HASH || DEFAULT_ADMIN_HASH;
  // Cryptographically secure bcrypt verification with random salting (10 rounds)
  const hasValidAdminHash = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(String(ADMIN_PASS_HASH || ""));
  const passOk =
    hasValidAdminHash && await bcrypt.compare(password, ADMIN_PASS_HASH);

  if (email.toLowerCase() === ADMIN_USER.toLowerCase() && passOk) {
    const token = await createSession(req, ADMIN_USER);
    await clearFailedAttempts(req);
    await logAuthEvent("login", req, { email });
    return res.json({
      ok: true,
      token,
      user: { name: "TCT Admin", role: "admin" },
    });
  }

  await logAuthEvent("failed", req, { email });
  const remaining = Math.max(0, MAX_LOGIN_ATTEMPTS - (failures + 1));
  return res.status(401).json({
    error:
      remaining > 0
        ? `Invalid email or password. ${remaining} attempt${remaining === 1 ? "" : "s"} left before lockout.`
        : `Too many failed attempts. Try again after ${LOCKOUT_MINUTES} minutes.`,
  });
});

app.post("/api/logout", async (req, res) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  const session = await getSession(token);
  if (session) await revokeSession(token);
  await logAuthEvent("logout", req, { email: session?.email || "admin@trendcode.com" });
  res.json({ ok: true });
});

// Active admin sessions — the Login Activity tab lists these with device,
// IP and location, each with a "Force logout" button.
app.get("/api/admin/sessions", requireAdmin, async (req, res) => {
  const cutoff = Date.now() - SESSION_TTL_HOURS * 3600 * 1000;
  const list = (await readSessions())
    .filter((s) => new Date(s.createdAt).getTime() > cutoff)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((s) => ({
      tokenPreview: s.token.slice(0, 12),
      email: s.email,
      ip: s.ip,
      location: locationText(lookupLocation(s.ip) || s.location),
      device: s.device,
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      current: s.token === (req.adminSession?.token || ""),
    }));
  res.json(list);
});

// Force logout another admin session by token prefix (never accepts the
// caller's own session — use normal logout for that).
app.post("/api/admin/sessions/revoke", requireAdmin, async (req, res) => {
  const { tokenPreview } = req.body || {};
  if (!tokenPreview) return res.status(400).json({ error: "tokenPreview required." });
  if (tokenPreview === req.adminSession?.token.slice(0, 12)) {
    return res.status(400).json({ error: "Use Logout to end your own session." });
  }
  const list = await readSessions();
  const target = list.find((s) => s.token.slice(0, 12) === tokenPreview);
  if (!target) return res.status(404).json({ error: "Session not found (maybe already ended)." });
  await writeSessions(list.filter((s) => s.token !== target.token));
  await logAuthEvent("force-logout", req, {
    email: target.email,
    targetIp: target.ip,
    targetDevice: target.device,
  });
  res.json({ ok: true, message: `Logged out ${target.device} (${target.ip}).` });
});

// ---------- Internship applications ----------
// All service lines double as internship domains
const INTERNSHIP_DOMAINS = [
  "Software Development",
  "Web Development",
  "App Development",
  "Digital Marketing",
  "IoT Solutions",
  "ML / Python",
  "AI / Robotics",
  "UI / UX Design",
  "Software Testing",
  "Cloud Computing",
  "Data Entry",
  "Voice Process",
];

app.get("/api/internship/domains", (_req, res) => res.json(INTERNSHIP_DOMAINS));

app.post(
  "/api/internship",
  uploadResume.single("resume"),
  async (req, res) => {
    const { name, email, phone, college, degree, year, domain, duration, message } =
      req.body || {};
    if (!name || !email || !phone || !college || !domain) {
      if (req.file && req.file.path) fs.unlink(req.file.path, () => {});
      return res.status(400).json({
        error: "Name, email, phone, college and domain are required.",
      });
    }
    if (!VALID_EMAIL.test(email)) {
      if (req.file && req.file.path) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: "Please enter a valid email address." });
    }

    const app_ = {
      id: `${Date.now()}`,
      kind: "internship",
      name: String(name).slice(0, 120),
      email: String(email).slice(0, 160),
      phone: String(phone).slice(0, 40),
      college: String(college).slice(0, 160),
      degree: String(degree || "").slice(0, 80),
      year: String(year || "").slice(0, 40),
      domain: String(domain).slice(0, 80),
      duration: String(duration || "").slice(0, 40),
      message: String(message || "").slice(0, 2000),
      resumeFile: req.file ? (req.file.filename || req.file.originalname) : null,
      resumeBuffer: req.file && req.file.buffer ? req.file.buffer : null,
      status: "new",
      createdAt: new Date().toISOString(),
    };

    // resume buffer is emailed, never stored inside the record; with MongoDB
    // it is kept beside it so the admin panel can still download it
    const resumeBuffer = app_.resumeBuffer || null;
    delete app_.resumeBuffer;
    if (MONGO_URI && resumeBuffer) app_.resumeData = resumeBuffer.toString("base64");
    await appendList(FILES.internships, app_);

    // notify (email with resume attached + WhatsApp) — started now, awaited
    // together with the auto-reply below on Vercel
    const ownerNotify = (async () => {
      if (mailer) {
        const text = [
          "New INTERNSHIP application from the website:",
          "",
          `Name:      ${app_.name}`,
          `Email:     ${app_.email}`,
          `Phone:     ${app_.phone}`,
          `College:   ${app_.college}`,
          `Degree:    ${app_.degree || "-"} (${app_.year || "-"})`,
          `Domain:    ${app_.domain}`,
          `Duration:  ${app_.duration || "-"}`,
          `Resume:    ${app_.resumeFile || "(not attached)"}`,
          "",
          app_.message ? `Note: ${app_.message}` : "",
          `Time: ${app_.createdAt}`,
        ].join("\n");
        try {
          await mailer.sendMail({
            from: `"TCT Website" <${SMTP_USER}>`,
            to: NOTIFY_EMAIL,
            subject: `🎓 Internship application — ${app_.name} (${app_.domain})`,
            text,
            replyTo: app_.email,
            attachments: buildResumeAttachment(app_, resumeBuffer),
          });
          console.log(`[internship] emailed notification for ${app_.name}`);
        } catch (err) {
          console.error("[internship] email failed:", err.message);
        }
      }
      await sendWhatsApp(
        `🎓 Internship application — ${app_.name}\n📚 ${app_.domain} (${app_.duration || "flexible"})\n🏫 ${app_.college}\n📞 ${app_.phone}\n📧 ${app_.email}`
      );
    })();

    // "Thank you for your interest" auto reply to the applicant's own mail id
    await runNotifications([
      () => ownerNotify,
      () => sendThankYou(app_.email, app_.name, "internship", app_.domain),
    ]);

    res.status(201).json({
      ok: true,
      id: app_.id,
      message: "Application received! Our HR team will contact you about the internship.",
    });
  }
);

app.get("/api/admin/internships", requireAdmin, adminListRoute(FILES.internships, { map: withResumeLink }));

app.get("/api/admin/authlog", requireAdmin, adminListRoute(FILES_AUTHLOG, {
  legacyLimit: 100,
  map: (entry) => {
    geoLookupAsync(entry.ip);
    const device = entry.userAgent ? deviceSummary(entry.userAgent) : entry.device || deviceSummary("");
    return { ...entry, location: locationText(lookupLocation(entry.ip) || entry.location), device, deviceSummary: device };
  },
}));

app.get("/api/admin/leads", requireAdmin, adminListRoute(FILES.leads));

app.get("/api/admin/messages", requireAdmin, async (_req, res) => {
  res.json((await readList(FILES.messages)).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)));
});

// ---------- Admin: Offer Letters ----------
app.get("/api/admin/offers", requireAdmin, adminListRoute(FILES.offers));

app.post("/api/admin/offers/send", requireAdmin, async (req, res) => {
  const {
    offerType = "intern",
    candidateName,
    candidateEmail,
    salutation = "Mr./Ms.",
    role,
    field,
    startDate,
    endDate = "",
    durationMonths = null,
    probationMonths = 0,
    probationEndDate = "",
    probationContent = "",
    compensation = "",
    termsContent = "",
  } = req.body || {};

  const kind = normalizeOfferType(offerType);

  if (!candidateName || !String(candidateName).trim()) {
    return res.status(400).json({ error: "Candidate name is required." });
  }
  if (!candidateEmail || !VALID_EMAIL.test(candidateEmail)) {
    return res.status(400).json({ error: "A valid candidate email is required." });
  }
  if (!role || !String(role).trim()) {
    return res.status(400).json({ error: kind === "work" ? "Job role is required." : "Internship role is required." });
  }
  if (!startDate) {
    return res.status(400).json({ error: kind === "work" ? "Joining date is required." : "Start date is required." });
  }
  if (kind === "intern" && !endDate) {
    return res.status(400).json({ error: "Start date and end date are required for internship offers." });
  }

  const cleanName = String(candidateName).trim().slice(0, 100);
  const cleanEmail = String(candidateEmail).trim().toLowerCase();
  const cleanSalutation = String(salutation).trim() || "Mr./Ms.";
  const cleanRole = String(role).trim().slice(0, 120);
  const cleanField = String(field || cleanRole).trim().slice(0, 120);
  const fStart = formatOfferDate(startDate);
  const fEnd = kind === "intern" ? formatOfferDate(endDate) : "";

  const cleanDurationMonths = kind === "intern" && durationMonths ? Math.max(1, parseMonthsValue(durationMonths, 0)) : null;
  const cleanProbationMonths = parseMonthsValue(probationMonths, 0);
  const computedProbEndIso =
    cleanProbationMonths > 0
      ? probationEndDate || addMonthsToIsoDate(startDate, cleanProbationMonths)
      : "";
  const fProbationEnd = computedProbEndIso ? formatOfferDate(computedProbEndIso) : "";
  const cleanProbationContent =
    String(probationContent || "").trim().slice(0, 2000) ||
    buildDefaultProbationContent({
      offerType: kind,
      probationMonths: cleanProbationMonths,
      startDateDisplay: fStart,
      probationEndDateDisplay: fProbationEnd,
    });
  const cleanCompensation =
    kind === "work" ? formatMonthlyCompensationToLpa(String(compensation || "").trim().slice(0, 120)) : "";
  const cleanTermsContent =
    kind === "work"
      ? String(termsContent || "").trim().slice(0, 4000) ||
        buildDefaultJobTerms({ compensation: cleanCompensation })
      : "";

  const prefix = kind === "work" ? "EMP" : "INT";
  const refId = `TCT/${prefix}/${new Date().getFullYear()}/${Math.floor(1000 + Math.random() * 9000)}`;
  const acceptToken = crypto.randomBytes(18).toString("hex");
  const reqOrigin =
    String(req.headers.origin || "").trim() ||
    (req.get("host") ? `${req.protocol}://${req.get("host")}` : "") ||
    PUBLIC_SITE_URL;
  const acceptUrl = `${reqOrigin.replace(/\/+$/, "")}/offer-accept/${acceptToken}`;

  try {
    await sendOfferLetterEmail({
      offerType: kind,
      candidateName: cleanName,
      candidateEmail: cleanEmail,
      salutation: cleanSalutation,
      role: cleanRole,
      field: cleanField,
      startDate: fStart,
      endDate: fEnd,
      durationMonths: cleanDurationMonths,
      probationMonths: cleanProbationMonths,
      probationEndDate: fProbationEnd,
      probationContent: cleanProbationContent,
      compensation: cleanCompensation,
      termsContent: cleanTermsContent,
      acceptUrl,
      refId,
    });
  } catch (err) {
    console.error("[offer] sendMail failed:", err.message);
    return res.status(500).json({ error: `Failed to send email: ${err.message}` });
  }

  const record = {
    id: Date.now().toString(),
    offerType: kind,
    refId,
    acceptToken,
    acceptUrl,
    candidateName: cleanName,
    candidateEmail: cleanEmail,
    salutation: cleanSalutation,
    role: cleanRole,
    field: cleanField,
    startDate: fStart,
    endDate: fEnd,
    durationMonths: cleanDurationMonths,
    probationMonths: cleanProbationMonths,
    probationEndDate: fProbationEnd,
    probationContent: cleanProbationContent,
    compensation: cleanCompensation,
    termsContent: cleanTermsContent,
    status: "Pending",
    acceptedAt: "",
    sentBy: req.adminSession?.user || "admin",
    createdAt: new Date().toISOString(),
  };

  await appendList(FILES.offers, record);

  res.status(201).json({
    ok: true,
    message: `${kind === "work" ? "Work" : "Internship"} offer letter successfully sent to ${cleanEmail}!`,
    offer: record,
  });
});

app.get("/api/offers/accept/:token", async (req, res) => {
  try {
    const token = String(req.params.token || "").trim();
    if (!token) return res.status(400).json({ error: "Offer token is required." });

    const list = await readList(FILES.offers);
    const found = list.find((o) => String(o.acceptToken || "").trim() === token);
    if (!found) {
      return res.status(404).json({ error: "Offer letter not found or link has expired." });
    }

    res.json({
      ok: true,
      offer: {
        id: found.id,
        refId: found.refId,
        offerType: found.offerType || "work",
        candidateName: found.candidateName,
        salutation: found.salutation || "Mr./Ms.",
        role: found.role,
        field: found.field,
        startDate: found.startDate,
        endDate: found.endDate || "",
        durationMonths: found.durationMonths || null,
        probationMonths: found.probationMonths || 0,
        probationEndDate: found.probationEndDate || "",
        probationContent: found.probationContent || "",
        compensation: found.compensation || "",
        termsContent: found.termsContent || "",
        status: found.status || "Pending",
        acceptedAt: found.acceptedAt || "",
        rejectedAt: found.rejectedAt || "",
        rejectReason: found.rejectReason || "",
        createdAt: found.createdAt,
      },
    });
  } catch (err) {
    console.error("[offer] accept lookup failed:", err.message);
    res.status(500).json({ error: "Could not load offer letter." });
  }
});

app.post("/api/offers/accept/:token", async (req, res) => {
  try {
    const token = String(req.params.token || "").trim();
    if (!token) return res.status(400).json({ error: "Offer token is required." });
    if (!req.body?.agreed) {
      return res.status(400).json({ error: "Please confirm that you agree to the Offer Letter Terms & Conditions." });
    }

    const list = await readList(FILES.offers);
    const idx = list.findIndex((o) => String(o.acceptToken || "").trim() === token);
    if (idx === -1) {
      return res.status(404).json({ error: "Offer letter not found or link has expired." });
    }

    const current = list[idx];
    const currentStatus = String(current.status || "").toLowerCase();
    if (currentStatus === "accepted") {
      return res.json({
        ok: true,
        alreadyAccepted: true,
        message: "You have already accepted this Offer Letter.",
        status: "Accepted",
        acceptedAt: current.acceptedAt,
      });
    }
    if (currentStatus === "rejected") {
      return res.status(409).json({ error: "This Offer Letter was already declined/rejected." });
    }

    const now = new Date().toISOString();
    list[idx] = {
      ...current,
      status: "Accepted",
      acceptedAt: now,
      acceptedIp: clientIp(req),
    };
    await writeList(FILES.offers, list);

    res.json({
      ok: true,
      message: "Congratulations! Offer Letter accepted successfully.",
      status: "Accepted",
      acceptedAt: now,
    });
  } catch (err) {
    console.error("[offer] accept failed:", err.message);
    res.status(500).json({ error: "Could not accept offer letter. Please try again." });
  }
});

app.post("/api/offers/reject/:token", async (req, res) => {
  try {
    const token = String(req.params.token || "").trim();
    if (!token) return res.status(400).json({ error: "Offer token is required." });

    const list = await readList(FILES.offers);
    const idx = list.findIndex((o) => String(o.acceptToken || "").trim() === token);
    if (idx === -1) {
      return res.status(404).json({ error: "Offer letter not found or link has expired." });
    }

    const current = list[idx];
    const currentStatus = String(current.status || "").toLowerCase();
    if (currentStatus === "accepted") {
      return res.status(409).json({ error: "This Offer Letter was already accepted." });
    }
    if (currentStatus === "rejected") {
      return res.json({
        ok: true,
        alreadyRejected: true,
        message: "This Offer Letter has already been declined.",
        status: "Rejected",
        rejectedAt: current.rejectedAt,
        rejectReason: current.rejectReason || "",
      });
    }

    const reason = String(req.body?.reason || "").trim().slice(0, 500);
    const now = new Date().toISOString();
    list[idx] = {
      ...current,
      status: "Rejected",
      rejectedAt: now,
      rejectReason: reason,
      rejectedIp: clientIp(req),
    };
    await writeList(FILES.offers, list);

    res.json({
      ok: true,
      message: "Offer Letter declined.",
      status: "Rejected",
      rejectedAt: now,
      rejectReason: reason,
    });
  } catch (err) {
    console.error("[offer] reject failed:", err.message);
    res.status(500).json({ error: "Could not decline offer letter. Please try again." });
  }
});

app.delete("/api/admin/offers/:id?", requireAdmin, async (req, res) => {
  try {
    const rawId = req.params.id || (req.body && req.body.id) || (req.query && req.query.id);
    if (!rawId) return res.status(400).json({ error: "Offer ID is required." });
    const targetId = String(rawId).trim();
    const list = await readList(FILES.offers);
    const next = list.filter((e) => String(e.id || e._id || "").trim() !== targetId);
    if (next.length === list.length) {
      return res.status(404).json({ error: "Offer record not found." });
    }
    await writeList(FILES.offers, next);
    res.json({ ok: true, deleted: targetId, remaining: next.length });
  } catch (err) {
    console.error("[offers] delete error:", err);
    res.status(500).json({ error: "Failed to delete offer record." });
  }
});

// ---------- Advertisements & Popups System ----------
const SEED_ADS = [
  {
    id: "ad-home-1",
    title: "Empower Your Brand with Scalable Tech Solutions",
    subtitle: "Custom web applications, AI workflows and cloud architectures built in Coimbatore. Schedule a free 30-min discovery call.",
    badge: "💡 FREE TECH AUDIT",
    placement: "popup",
    targetPage: "/",
    imageUrl: "",
    ctaText: "Explore Solutions",
    ctaLink: "/services",
    secondaryText: "Close",
    secondaryLink: "",
    delaySeconds: 2,
    active: true,
    views: 0,
    clicks: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "ad-intern-1",
    title: "Launch Your AI & Full-Stack Tech Career in Coimbatore",
    subtitle: "Fast-track 1-to-6 months industrial internship with real client projects, ISO 9001:2015 certification, and placement assistance.",
    badge: "🚀 FAST-TRACK BATCH 2026",
    placement: "popup",
    targetPage: "/internship",
    imageUrl: "/tct-shirt-logo.png",
    ctaText: "Apply for Internship",
    ctaLink: "/internship",
    secondaryText: "Close",
    secondaryLink: "",
    delaySeconds: 2,
    active: true,
    views: 0,
    clicks: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "ad-intern-2",
    title: "Need Free 1-on-1 Domain Counseling?",
    subtitle: "Confused between Web Dev, AI/ML, Cloud or UI/UX? Connect with our senior tech leads for guidance.",
    badge: "🔥 FREE MENTORSHIP",
    placement: "floating",
    targetPage: "/internship",
    imageUrl: "",
    ctaText: "Talk to Advisor",
    ctaLink: "/contact",
    secondaryText: "Dismiss",
    secondaryLink: "",
    delaySeconds: 1,
    active: true,
    views: 0,
    clicks: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "ad-services-1",
    title: "Looking to Build High-Performance Web & Mobile Apps?",
    subtitle: "Enterprise-grade digital solutions tailored for your business. Get an instant quote and technical plan within 24 hours.",
    badge: "⚡ 24HR PROPOSAL",
    placement: "floating",
    targetPage: "/services",
    imageUrl: "",
    ctaText: "Request Quote",
    ctaLink: "/contact",
    secondaryText: "Dismiss",
    secondaryLink: "",
    delaySeconds: 1,
    active: true,
    views: 0,
    clicks: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "ad-careers-1",
    title: "We're Hiring Developers & Designers in Coimbatore!",
    subtitle: "Join our fast-growing engineering team at Ganapathy with competitive packages, live projects & mentorship.",
    badge: "🎯 WE ARE HIRING",
    placement: "floating",
    targetPage: "/careers",
    imageUrl: "",
    ctaText: "View Openings",
    ctaLink: "/careers",
    secondaryText: "Dismiss",
    secondaryLink: "",
    delaySeconds: 1,
    active: true,
    views: 0,
    clicks: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

// GET /api/ads (public: returns active ads, supports ?page=&placement= filters)
app.get("/api/ads", async (req, res) => {
  try {
    let list = await readListWithSeed(FILES.ads, SEED_ADS);
    let filtered = list.filter((a) => a.active !== false);

    const targetPage = req.query.page ? String(req.query.page).trim() : "";
    if (targetPage) {
      filtered = filtered.filter(
        (a) => a.targetPage === "all" || a.targetPage === targetPage
      );
    }

    const placement = req.query.placement ? String(req.query.placement).trim() : "";
    if (placement) {
      filtered = filtered.filter((a) => a.placement === placement);
    }

    res.json(filtered);
  } catch (err) {
    console.error("[ads] error reading ads:", err);
    res.json(SEED_ADS.filter((a) => a.active !== false));
  }
});

// POST /api/ads/:id/track (public: track view or click)
app.post("/api/ads/:id/track", async (req, res) => {
  try {
    const id = req.params.id;
    const type = req.body && req.body.type === "click" ? "clicks" : "views";
    let list = await readList(FILES.ads);
    if (!list || list.length === 0) list = [...SEED_ADS];
    const item = list.find((a) => String(a.id) === String(id));
    if (item) {
      item[type] = (item[type] || 0) + 1;
      await writeList(FILES.ads, list);
    }
    res.json({ ok: true });
  } catch {
    res.json({ ok: false });
  }
});

// GET /api/admin/ads (admin: get all ads including inactive)
app.get("/api/admin/ads", requireAdmin, async (_req, res) => {
  try {
    let list = await readListWithSeed(FILES.ads, SEED_ADS);
    const sorted = [...list].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    res.json(sorted);
  } catch (err) {
    console.error("[ads] admin read error:", err);
    res.status(500).json({ error: "Failed to load advertisements." });
  }
});

// POST /api/admin/ads (admin: create new ad with optional image upload)
app.post(
  "/api/admin/ads",
  requireAdmin,
  (req, res, next) => {
    uploadGallery.single("image")(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || "Image upload failed." });
      next();
    });
  },
  async (req, res) => {
    try {
      const {
        title,
        subtitle,
        badge,
        placement,
        targetPage,
        ctaText,
        ctaLink,
        secondaryText,
        secondaryLink,
        delaySeconds,
        active,
        isPoster,
        posterFit,
      } = req.body || {};

      let imageUrl = req.body && req.body.imageUrl ? String(req.body.imageUrl).trim() : "";
      if (req.file) {
        let mime = req.file.mimetype || "image/jpeg";
        let buf = req.file.buffer;

        // Auto-convert HEIC/HEIF files to high-quality JPEG so they render in all browsers
        const isHeic =
          (req.file.originalname && /\.(heic|heif)$/i.test(req.file.originalname)) ||
          (mime && (mime.includes("heic") || mime.includes("heif")));

        if (isHeic && buf) {
          try {
            const heicConvert = (await import("heic-convert")).default;
            buf = await heicConvert({
              buffer: buf,
              format: "JPEG",
              quality: 0.88,
            });
            mime = "image/jpeg";
          } catch (convErr) {
            console.warn("[gallery] backend HEIC conversion failed, using original:", convErr.message);
          }
        }

        const b64 = buf.toString("base64");
        imageUrl = `data:${mime};base64,${b64}`;
      }

      if (!title || !String(title).trim()) {
        return res.status(400).json({ error: "Advertisement title / headline is required." });
      }

      const validPlacements = ["popup", "floating", "topbar"];
      const chosenPlacement = validPlacements.includes(placement) ? placement : "popup";

      const newAd = {
        id: "ad-" + Date.now() + "-" + crypto.randomBytes(3).toString("hex"),
        title: String(title).trim(),
        subtitle: subtitle ? String(subtitle).trim() : "",
        badge: badge ? String(badge).trim() : "PROMOTION",
        placement: chosenPlacement,
        targetPage: targetPage ? String(targetPage).trim() : "all",
        imageUrl,
        ctaText: ctaText && String(ctaText).trim() ? String(ctaText).trim() : "Apply Now",
        ctaLink: ctaLink && String(ctaLink).trim() ? String(ctaLink).trim() : "/internship",
        secondaryText: secondaryText ? String(secondaryText).trim() : "Close",
        secondaryLink: secondaryLink ? String(secondaryLink).trim() : "",
        delaySeconds: Number(delaySeconds) >= 0 ? Number(delaySeconds) : 2,
        active: active !== false && active !== "false",
        isPoster: isPoster === true || isPoster === "true" || isPoster === "1",
        posterFit: posterFit === "cover" ? "cover" : "contain",
        views: 0,
        clicks: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      let list = await readList(FILES.ads);
      if (!list || list.length === 0) list = [...SEED_ADS];
      list.unshift(newAd);
      await writeList(FILES.ads, list);

      res.status(201).json({ ok: true, item: newAd });
    } catch (err) {
      console.error("[ads] create error:", err);
      res.status(500).json({ error: "Failed to create advertisement." });
    }
  }
);

// PUT /api/admin/ads/:id (admin: update existing ad)
app.put(
  "/api/admin/ads/:id",
  requireAdmin,
  (req, res, next) => {
    uploadGallery.single("image")(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || "Image upload failed." });
      next();
    });
  },
  async (req, res) => {
    try {
      const id = req.params.id;
      if (!id) return res.status(400).json({ error: "Ad ID is required." });

      let list = await readList(FILES.ads);
      if (!list || list.length === 0) list = [...SEED_ADS];
      const index = list.findIndex((a) => String(a.id) === String(id));
      if (index === -1) {
        return res.status(404).json({ error: "Advertisement not found." });
      }

      const existing = list[index];
      const {
        title,
        subtitle,
        badge,
        placement,
        targetPage,
        ctaText,
        ctaLink,
        secondaryText,
        secondaryLink,
        delaySeconds,
        active,
        isPoster,
        posterFit,
      } = req.body || {};

      let imageUrl = existing.imageUrl;
      if (req.body && typeof req.body.imageUrl !== "undefined") {
        imageUrl = String(req.body.imageUrl).trim();
      }
      if (req.file) {
        let mime = req.file.mimetype || "image/jpeg";
        let buf = req.file.buffer;

        // Auto-convert HEIC/HEIF files to high-quality JPEG so they render in all browsers
        const isHeic =
          (req.file.originalname && /\.(heic|heif)$/i.test(req.file.originalname)) ||
          (mime && (mime.includes("heic") || mime.includes("heif")));

        if (isHeic && buf) {
          try {
            const heicConvert = (await import("heic-convert")).default;
            buf = await heicConvert({
              buffer: buf,
              format: "JPEG",
              quality: 0.88,
            });
            mime = "image/jpeg";
          } catch (convErr) {
            console.warn("[gallery] backend HEIC conversion failed, using original:", convErr.message);
          }
        }

        const b64 = buf.toString("base64");
        imageUrl = `data:${mime};base64,${b64}`;
      }

      const validPlacements = ["popup", "floating", "topbar"];
      const chosenPlacement = placement && validPlacements.includes(placement)
        ? placement
        : existing.placement;

      const updated = {
        ...existing,
        title: title ? String(title).trim() : existing.title,
        subtitle: typeof subtitle !== "undefined" ? String(subtitle).trim() : existing.subtitle,
        badge: typeof badge !== "undefined" ? String(badge).trim() : existing.badge,
        placement: chosenPlacement,
        targetPage: typeof targetPage !== "undefined" ? String(targetPage).trim() : existing.targetPage,
        imageUrl,
        ctaText: typeof ctaText !== "undefined" ? String(ctaText).trim() : existing.ctaText,
        ctaLink: typeof ctaLink !== "undefined" ? String(ctaLink).trim() : existing.ctaLink,
        secondaryText: typeof secondaryText !== "undefined" ? String(secondaryText).trim() : existing.secondaryText,
        secondaryLink: typeof secondaryLink !== "undefined" ? String(secondaryLink).trim() : existing.secondaryLink,
        delaySeconds: typeof delaySeconds !== "undefined" && Number(delaySeconds) >= 0 ? Number(delaySeconds) : existing.delaySeconds,
        active: typeof active !== "undefined" ? (active !== false && active !== "false") : existing.active,
        isPoster: typeof isPoster !== "undefined" ? (isPoster === true || isPoster === "true" || isPoster === "1") : (existing.isPoster || false),
        posterFit: typeof posterFit !== "undefined" ? posterFit : (existing.posterFit || "contain"),
        updatedAt: new Date().toISOString(),
      };

      list[index] = updated;
      await writeList(FILES.ads, list);

      res.json({ ok: true, item: updated });
    } catch (err) {
      console.error("[ads] update error:", err);
      res.status(500).json({ error: "Failed to update advertisement." });
    }
  }
);

// PATCH /api/admin/ads/:id/toggle (admin: toggle active/inactive)
app.patch("/api/admin/ads/:id/toggle", requireAdmin, async (req, res) => {
  try {
    const id = req.params.id;
    let list = await readList(FILES.ads);
    if (!list || list.length === 0) list = [...SEED_ADS];
    const item = list.find((a) => String(a.id) === String(id));
    if (!item) {
      return res.status(404).json({ error: "Advertisement not found." });
    }
    item.active = !item.active;
    item.updatedAt = new Date().toISOString();
    await writeList(FILES.ads, list);
    res.json({ ok: true, item });
  } catch (err) {
    console.error("[ads] toggle error:", err);
    res.status(500).json({ error: "Failed to toggle advertisement status." });
  }
});

// DELETE /api/admin/ads/:id or DELETE /api/admin/ads with body
app.delete("/api/admin/ads/:id?", requireAdmin, async (req, res) => {
  try {
    const rawId = req.params.id || (req.body && req.body.id) || (req.query && req.query.id);
    if (!rawId) return res.status(400).json({ error: "Ad ID is required to delete." });
    const targetId = String(rawId).trim();

    let list = await readListWithSeed(FILES.ads, SEED_ADS);
    const next = list.filter((a) => String(a.id || a._id || "").trim() !== targetId);
    if (next.length === list.length) {
      return res.status(404).json({ error: "Advertisement not found." });
    }
    await writeList(FILES.ads, next);
    res.json({ ok: true, deleted: targetId, remaining: next.length });
  } catch (err) {
    console.error("[ads] delete error:", err);
    res.status(500).json({ error: "Failed to delete advertisement." });
  }
});

// ---------- Admin: Finance & Company Expenses ----------
function normalizeExpenseDate(raw) {
  const str = String(raw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const d = new Date(str);
  if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function normalizeExpenseAmount(raw) {
  const num = Number(String(raw ?? "").replace(/[₹,\s]/g, ""));
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100) / 100;
}

function sanitizeExpensePayload(body, adminUser, source = "manual") {
  const title = String(body?.title || "").trim().slice(0, 160);
  const amount = normalizeExpenseAmount(body?.amount);
  const date = normalizeExpenseDate(body?.date);
  const category = String(body?.category || "Miscellaneous").trim().slice(0, 80) || "Miscellaneous";
  const paymentMode = String(body?.paymentMode || "UPI").trim().slice(0, 50) || "UPI";
  const vendor = String(body?.vendor || "").trim().slice(0, 120);
  const notes = String(body?.notes || "").trim().slice(0, 400);

  if (!title) return { error: "Expense title / description is required." };
  if (amount === null) return { error: "Amount must be a valid number greater than 0." };

  const now = new Date().toISOString();
  return {
    record: {
      id: `exp-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
      date,
      month: date.slice(0, 7),
      category,
      title,
      amount,
      paymentMode,
      vendor,
      notes,
      source,
      createdBy: adminUser || "admin",
      createdAt: now,
      updatedAt: now,
    },
  };
}

// ---------- Finance Vault Lock (Secondary Admin Lock for Finance) ----------
const FINANCE_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const DEFAULT_FINANCE_PASS = (process.env.FINANCE_LOCK_PASS || "TCT@2026").trim();
let __defaultFinanceHash = null;

async function getFinanceLockHash() {
  const list = await readList(FILES.financeConfig);
  const rec = list.find((c) => c && c.key === "finance_lock" && c.hash);
  if (rec) return { hash: rec.hash, isCustom: true };
  if (!__defaultFinanceHash) {
    __defaultFinanceHash = bcrypt.hashSync(DEFAULT_FINANCE_PASS, 10);
  }
  return { hash: __defaultFinanceHash, isCustom: false };
}

async function getFinanceSession(token) {
  if (!token) return null;
  const list = await readList(FILES.financeSessions);
  const now = Date.now();
  return list.find((s) => s.token === token && s.expiresAt > now) || null;
}

async function requireFinanceLock(req, res, next) {
  try {
    const token = String(req.headers["x-finance-token"] || "").trim();
    const session = await getFinanceSession(token);
    if (!session) {
      return res.status(423).json({
        error: "Finance Vault is locked. Please enter your Finance Passcode.",
        financeLocked: true,
      });
    }
    req.financeSession = session;
    next();
  } catch (err) {
    next(err);
  }
}

app.get("/api/admin/finance/lock-status", requireAdmin, async (req, res) => {
  const token = String(req.headers["x-finance-token"] || "").trim();
  const [session, cfg] = await Promise.all([
    getFinanceSession(token),
    getFinanceLockHash(),
  ]);
  res.json({
    ok: true,
    unlocked: Boolean(session),
    isCustomPass: cfg.isCustom,
  });
});

app.post("/api/admin/finance/unlock", requireAdmin, async (req, res) => {
  const passcode = String(req.body?.passcode || "");
  if (!passcode) {
    return res.status(400).json({ error: "Finance passcode is required." });
  }
  const { hash } = await getFinanceLockHash();
  if (!bcrypt.compareSync(passcode, hash)) {
    return res.status(401).json({ error: "Incorrect Finance passcode." });
  }
  const token = `fin_${crypto.randomBytes(24).toString("hex")}`;
  const session = {
    token,
    user: req.adminSession?.user || "admin",
    expiresAt: Date.now() + FINANCE_SESSION_TTL_MS,
    createdAt: new Date().toISOString(),
  };
  const existing = await readList(FILES.financeSessions);
  const pruned = existing.filter((s) => s.expiresAt > Date.now());
  pruned.unshift(session);
  await writeList(FILES.financeSessions, pruned.slice(0, 100));
  res.json({ ok: true, financeToken: token });
});

app.post("/api/admin/finance/lock", requireAdmin, async (req, res) => {
  const token = String(req.headers["x-finance-token"] || "").trim();
  if (token) {
    const list = await readList(FILES.financeSessions);
    await writeList(
      FILES.financeSessions,
      list.filter((s) => s.token !== token)
    );
  }
  res.json({ ok: true });
});

app.post("/api/admin/finance/change-lock", requireAdmin, requireFinanceLock, async (req, res) => {
  const currentPasscode = String(req.body?.currentPasscode || "");
  const newPasscode = String(req.body?.newPasscode || "").trim();
  if (!currentPasscode || !newPasscode) {
    return res.status(400).json({ error: "Current and new finance passcodes are required." });
  }
  if (newPasscode.length < 4) {
    return res.status(400).json({ error: "New finance passcode must be at least 4 characters." });
  }
  const { hash } = await getFinanceLockHash();
  if (!bcrypt.compareSync(currentPasscode, hash)) {
    return res.status(401).json({ error: "Current finance passcode is incorrect." });
  }
  const nextHash = bcrypt.hashSync(newPasscode, 10);
  const list = await readList(FILES.financeConfig);
  const filtered = list.filter((c) => c && c.key !== "finance_lock");
  filtered.unshift({
    id: "finance_lock",
    key: "finance_lock",
    hash: nextHash,
    updatedBy: req.adminSession?.user || "admin",
    updatedAt: new Date().toISOString(),
  });
  await writeList(FILES.financeConfig, filtered);
  res.json({ ok: true, message: "Finance lock passcode updated successfully!" });
});

app.get("/api/admin/expenses", requireAdmin, requireFinanceLock, async (_req, res) => {
  const list = await readList(FILES.expenses);
  const sorted = [...list].sort((a, b) => {
    const dCmp = String(b.date || "").localeCompare(String(a.date || ""));
    if (dCmp !== 0) return dCmp;
    return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  });
  res.json(sorted);
});

app.post("/api/admin/expenses", requireAdmin, requireFinanceLock, async (req, res) => {
  const parsed = sanitizeExpensePayload(req.body, req.adminSession?.user, "manual");
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  await appendList(FILES.expenses, parsed.record);
  res.status(201).json({ ok: true, item: parsed.record });
});

app.post(
  "/api/admin/expenses/import",
  express.json({ limit: "3mb" }),
  requireAdmin,
  requireFinanceLock,
  async (req, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!rows.length) {
      return res.status(400).json({ error: "No expense rows provided to import." });
    }
    if (rows.length > 2500) {
      return res.status(400).json({ error: "Maximum 2,500 rows can be imported in one batch." });
    }

    const adminUser = req.adminSession?.user || "admin";
    const imported = [];
    let skipped = 0;

    for (let i = 0; i < rows.length; i += 1) {
      const parsed = sanitizeExpensePayload(rows[i], adminUser, "excel-import");
      if (parsed.error) {
        skipped += 1;
        continue;
      }
      parsed.record.id = `exp-${Date.now()}-${i}-${Math.floor(100 + Math.random() * 900)}`;
      imported.push(parsed.record);
    }

    if (!imported.length) {
      return res.status(400).json({ error: "No valid expense rows found in the uploaded file." });
    }

    const existing = await readList(FILES.expenses);
    await writeList(FILES.expenses, [...imported, ...existing]);
    res.status(201).json({
      ok: true,
      importedCount: imported.length,
      skippedCount: skipped,
      items: imported,
    });
  }
);

app.put("/api/admin/expenses/:id", requireAdmin, requireFinanceLock, async (req, res) => {
  const targetId = String(req.params.id || "").trim();
  if (!targetId) return res.status(400).json({ error: "Expense ID is required." });

  const list = await readList(FILES.expenses);
  const idx = list.findIndex((e) => String(e.id || e._id || "").trim() === targetId);
  if (idx === -1) return res.status(404).json({ error: "Expense record not found." });

  const parsed = sanitizeExpensePayload(req.body, req.adminSession?.user, list[idx].source || "manual");
  if (parsed.error) return res.status(400).json({ error: parsed.error });

  const updated = {
    ...list[idx],
    ...parsed.record,
    id: list[idx].id,
    createdAt: list[idx].createdAt || parsed.record.createdAt,
    updatedAt: new Date().toISOString(),
  };
  list[idx] = updated;
  await writeList(FILES.expenses, list);
  res.json({ ok: true, item: updated });
});

app.delete("/api/admin/expenses/:id?", requireAdmin, requireFinanceLock, async (req, res) => {
  try {
    const rawId = req.params.id || (req.body && req.body.id) || (req.query && req.query.id);
    if (!rawId) return res.status(400).json({ error: "Expense ID is required." });
    const targetId = String(rawId).trim();
    const list = await readList(FILES.expenses);
    const next = list.filter((e) => String(e.id || e._id || "").trim() !== targetId);
    if (next.length === list.length) {
      return res.status(404).json({ error: "Expense record not found." });
    }
    await writeList(FILES.expenses, next);
    res.json({ ok: true, deleted: targetId, remaining: next.length });
  } catch (err) {
    console.error("[expenses] delete error:", err);
    res.status(500).json({ error: "Failed to delete expense record." });
  }
});

// ---------- Admin: Staff & Intern Attendance ----------
const VALID_ATTENDANCE_STATUSES = new Set(["present", "absent", "half-day", "late", "wfh", "leave"]);

function normalizeMemberType(val) {
  return String(val || "").trim().toLowerCase() === "intern" ? "intern" : "staff";
}

function normalizeAttendanceDate(raw) {
  const str = String(raw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const d = new Date(str);
  if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function normalizeMemberPhoto(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) {
    return s.length <= 650000 ? s : "";
  }
  if (/^https?:\/\/\S+$/i.test(s) || /^\/uploads\/\S+$/i.test(s)) {
    return s.slice(0, 600);
  }
  return "";
}

function sanitizeMemberForResponse(m) {
  if (!m) return null;
  const { passwordHash, ...rest } = m;
  return {
    ...rest,
    photo: m.photo || "",
    hasLogin: Boolean((m.employeeId || m.email) && passwordHash),
  };
}

function parseTime24ToMinutes(hhmm) {
  const m = String(hhmm || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

function computeWorkedDuration(checkIn, checkOut) {
  const inMin = parseTime24ToMinutes(checkIn);
  const outMin = parseTime24ToMinutes(checkOut);
  if (inMin === null || outMin === null || outMin <= inMin) {
    return { workedMinutes: 0, workedDisplay: "" };
  }
  const diff = outMin - inMin;
  const hrs = Math.floor(diff / 60);
  const mins = diff % 60;
  return {
    workedMinutes: diff,
    workedDisplay: hrs > 0 ? `${hrs}h ${String(mins).padStart(2, "0")}m` : `${mins}m`,
  };
}

function formatTime12h(hhmm) {
  const mins = parseTime24ToMinutes(hhmm);
  if (mins === null) return String(hhmm || "");
  const h24 = Math.floor(mins / 60);
  const mm = mins % 60;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${period}`;
}

function getLocalDateAndTimeIST() {
  const now = new Date();
  // Format in Asia/Kolkata consistently for attendance
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value || "00";
  const hhNum = Number(get("hour") === "24" ? "0" : get("hour"));
  const mmNum = Number(get("minute"));
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const time24 = `${String(hhNum).padStart(2, "0")}:${String(mmNum).padStart(2, "0")}`;
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
  }).format(now);
  const timeDisplay = now
    .toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    })
    .toUpperCase();
  return {
    date,
    month: date.slice(0, 7),
    time24,
    timeDisplay,
    weekday,
    isSunday: weekday === "Sun",
    minutesOfDay: hhNum * 60 + mmNum,
    iso: now.toISOString(),
  };
}

async function sendTodayAbsenteesEmail({ date, members, records }) {
  if (!mailer) return { sent: false, reason: "SMTP mailer is not configured." };
  const dayRecMap = new Map();
  (records || []).forEach((r) => {
    if (r.date === date) dayRecMap.set(r.memberId, r);
  });

  const officialLeave = [];
  const unofficialLeave = [];
  const permissionList = [];

  for (const m of members || []) {
    if (m.active === false) continue;
    const rec = dayRecMap.get(m.id);
    if (!rec) continue;
    if (rec.status === "leave" || rec.status === "half-day") {
      officialLeave.push({ member: m, rec });
    } else if (rec.status === "unofficial-leave" || rec.status === "absent") {
      unofficialLeave.push({ member: m, rec });
    } else if (rec.permissionStatus === "asked" || rec.permissionStatus === "accepted") {
      permissionList.push({ member: m, rec });
    }
  }

  const renderRows = (items, emptyText, tagFn) => {
    if (!items.length) {
      return `<tr><td colspan="4" style="padding:10px;color:#64748b;font-size:13px;">${escapeHtml(emptyText)}</td></tr>`;
    }
    return items
      .map(
        ({ member, rec }) => `
        <tr>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#0f172a;">${escapeHtml(member.name)}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:12px;">${escapeHtml(member.employeeId || "—")}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:12.5px;color:#475569;">${escapeHtml(member.role || member.type || "—")}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:12.5px;">${tagFn(rec)}</td>
        </tr>`
      )
      .join("");
  };

  const html = `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#0f172a 0%,#1d4ed8 100%);padding:20px 24px;color:#ffffff;">
      <h2 style="margin:0;font-size:18px;">Today Attendance &amp; Absentees Report &mdash; ${escapeHtml(date)}</h2>
      <p style="margin:4px 0 0;font-size:12.5px;color:#dbeafe;">12:00 PM Cutoff Summary (Official Leave vs Unofficial Leave vs Delay Permission)</p>
    </div>
    <div style="padding:20px 24px;">
      <h3 style="margin:0 0 8px;font-size:14px;color:#0f172a;">1. Official Leave (${officialLeave.length})</h3>
      <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:18px;border:1px solid #e2e8f0;">
        <thead><tr style="background:#f8fafc;text-align:left;font-size:11.5px;color:#475569;"><th style="padding:8px 10px;">Name</th><th style="padding:8px 10px;">Emp ID</th><th style="padding:8px 10px;">Role</th><th style="padding:8px 10px;">Details</th></tr></thead>
        <tbody>${renderRows(officialLeave, "No official leave today.", (r) => `<span style="color:#0284c7;font-weight:700;">${r.status === "half-day" ? "Half Day" : "Official Leave"}</span>${r.note ? ` · ${escapeHtml(r.note)}` : ""}`)}</tbody>
      </table>

      <h3 style="margin:0 0 8px;font-size:14px;color:#dc2626;">2. Unofficial Leave — Not Logged In by 12:00 PM (${unofficialLeave.length})</h3>
      <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:18px;border:1px solid #fecaca;">
        <thead><tr style="background:#fef2f2;text-align:left;font-size:11.5px;color:#991b1b;"><th style="padding:8px 10px;">Name</th><th style="padding:8px 10px;">Emp ID</th><th style="padding:8px 10px;">Role</th><th style="padding:8px 10px;">Status</th></tr></thead>
        <tbody>${renderRows(unofficialLeave, "No unofficial leave today.", () => `<span style="color:#dc2626;font-weight:700;">Unofficial Leave</span>`)}</tbody>
      </table>

      <h3 style="margin:0 0 8px;font-size:14px;color:#7c3aed;">3. Delay Permission Requests (${permissionList.length})</h3>
      <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #ddd6fe;">
        <thead><tr style="background:#f5f3ff;text-align:left;font-size:11.5px;color:#5b21b6;"><th style="padding:8px 10px;">Name</th><th style="padding:8px 10px;">Emp ID</th><th style="padding:8px 10px;">Role</th><th style="padding:8px 10px;">Permission</th></tr></thead>
        <tbody>${renderRows(permissionList, "No permission requests today.", (r) => `<strong style="color:${r.permissionStatus === "accepted" ? "#16a34a" : "#7c3aed"};">${r.permissionStatus === "accepted" ? "Permission Accepted" : "Permission Asked"}</strong> · Until ${escapeHtml(r.permissionUntilDisplay || r.permissionUntil || "")}${r.permissionReason ? ` (${escapeHtml(r.permissionReason)})` : ""}`)}</tbody>
      </table>
    </div>
  </div>`;

  await mailer.sendMail({
    from: `"Trend Code Technology Attendance" <${SMTP_USER}>`,
    to: NOTIFY_EMAIL,
    subject: `Today Absentees Report (${date}) — Official: ${officialLeave.length} | Unofficial: ${unofficialLeave.length} | Permission: ${permissionList.length}`,
    html,
  });
  return { sent: true, officialCount: officialLeave.length, unofficialCount: unofficialLeave.length, permissionCount: permissionList.length };
}

async function sendDelayPermissionEmail({ member, date, untilDisplay, reason }) {
  if (!mailer) return;
  const html = `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#6d28d9 0%,#2563eb 100%);padding:18px 22px;color:#ffffff;">
      <h2 style="margin:0;font-size:17px;">Delay Permission Request (${escapeHtml(date)})</h2>
      <p style="margin:4px 0 0;font-size:12.5px;color:#ede9fe;">Action Required in Admin Attendance</p>
    </div>
    <div style="padding:18px 22px;font-size:14px;color:#1e293b;line-height:1.6;">
      <p style="margin:0 0 10px;"><strong>${escapeHtml(member.name)}</strong> (<code>${escapeHtml(member.employeeId || "")}</code> · ${escapeHtml(member.role || member.type || "Team Member")}) has requested Delay Permission for today.</p>
      <div style="background:#f5f3ff;border-left:4px solid #7c3aed;padding:10px 14px;border-radius:6px;margin-bottom:14px;">
        <div><strong>Permission Until:</strong> ${escapeHtml(untilDisplay)}</div>
        ${reason ? `<div><strong>Reason:</strong> ${escapeHtml(reason)}</div>` : ""}
      </div>
      <p style="margin:0;font-size:13px;color:#475569;">Please open <strong>Admin → Attendance</strong> to click <strong>Accept Permission</strong>. Until accepted, both Admin and Employee portals will display <em>Permission Asked</em>.</p>
    </div>
  </div>`;

  await mailer.sendMail({
    from: `"Trend Code Technology Attendance" <${SMTP_USER}>`,
    to: NOTIFY_EMAIL,
    subject: `Delay Permission Asked: ${member.name} (${member.employeeId || ""}) until ${untilDisplay}`,
    html,
  });
}

let __autoSyncPromise = null;
async function syncAutoAttendanceRules() {
  if (__autoSyncPromise) return __autoSyncPromise;
  __autoSyncPromise = (async () => {
    const nowInfo = getLocalDateAndTimeIST();
    const DELAY_CUTOFF = 10 * 60 + 10; // 10:10 AM
    const UNOFFICIAL_LEAVE_CUTOFF = 12 * 60; // 12:00 PM (Noon)
    const AUTO_LOGOUT_CUTOFF = 20 * 60; // 8:00 PM (20:00)

    const [members, records] = await Promise.all([
      readList(FILES.team),
      readList(FILES.attendance),
    ]);

    let changed = false;
    const nextRecords = [...records];
    const todayMap = new Map();
    nextRecords.forEach((r, idx) => {
      if (r.date === nowInfo.date) {
        todayMap.set(r.memberId, idx);
      }
    });

    // 1) After 10:10 AM (Mon–Sat):
    //    - 10:10 AM to 12:00 PM: auto-mark as Delay (late)
    //    - After 12:00 PM: if still not logged in AND no active permission, mark as Unofficial Leave
    if (!nowInfo.isSunday && nowInfo.minutesOfDay > DELAY_CUTOFF) {
      const pastNoon = nowInfo.minutesOfDay >= UNOFFICIAL_LEAVE_CUTOFF;
      for (const m of members) {
        if (m.active === false) continue;
        if (!todayMap.has(m.id)) {
          const autoRec = {
            id: `att-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
            date: nowInfo.date,
            month: nowInfo.month,
            memberId: m.id,
            status: pastNoon ? "unofficial-leave" : "late",
            isDelay: !pastNoon,
            isEarlyLogout: false,
            missedLogout: false,
            autoMarked: true,
            checkIn: "",
            checkInDisplay: "",
            checkOut: "",
            checkOutDisplay: "",
            workedMinutes: 0,
            workedDisplay: "",
            note: pastNoon
              ? "Auto-marked Unofficial Leave (No login by 12:00 PM)"
              : "Auto-marked Delay (not logged in by 10:10 AM)",
            markedBy: "auto-rule",
            createdAt: nowInfo.iso,
            updatedAt: nowInfo.iso,
          };
          nextRecords.unshift(autoRec);
          changed = true;
        } else if (pastNoon) {
          const recIdx = todayMap.get(m.id);
          const existingRec = nextRecords[recIdx];
          const hasPermission =
            existingRec?.permissionStatus === "asked" || existingRec?.permissionStatus === "accepted";
          if (
            existingRec &&
            existingRec.autoMarked &&
            !existingRec.checkIn &&
            existingRec.status === "late" &&
            !hasPermission
          ) {
            nextRecords[recIdx] = {
              ...existingRec,
              status: "unofficial-leave",
              isDelay: false,
              note: "Auto-marked Unofficial Leave (No login by 12:00 PM)",
              updatedAt: nowInfo.iso,
            };
            changed = true;
          }
        }
      }
    }

    // 2) After 12:00 PM (Mon–Sat): send Today Absentees summary mail once per day
    if (!nowInfo.isSunday && nowInfo.minutesOfDay >= UNOFFICIAL_LEAVE_CUTOFF && mailer) {
      const metaList = await readList(FILES.attendanceMeta);
      const alreadySent = metaList.some(
        (item) => item?.id === "absentees-mail" && item?.date === nowInfo.date
      );
      if (!alreadySent) {
        try {
          await sendTodayAbsenteesEmail({ date: nowInfo.date, members, records: nextRecords });
          const nextMeta = [
            { id: "absentees-mail", date: nowInfo.date, sentAt: nowInfo.iso },
            ...metaList.filter((item) => item?.id !== "absentees-mail"),
          ];
          await writeList(FILES.attendanceMeta, nextMeta);
        } catch (err) {
          console.error("[attendance] absentees summary mail failed:", err.message);
        }
      }
    }

    // 2) After 8:00 PM (20:00): automatically log out active/logged-in members who didn't tap Logout
    if (nowInfo.minutesOfDay >= AUTO_LOGOUT_CUTOFF) {
      for (let i = 0; i < nextRecords.length; i += 1) {
        const r = nextRecords[i];
        if (r.date !== nowInfo.date) continue;
        const isWorkingStatus = r.status === "present" || r.status === "late" || r.status === "wfh" || r.status === "half-day";
        if (isWorkingStatus && !r.checkOut) {
          const autoOut24 = "20:00";
          const autoOutDisplay = "08:00 PM";
          const { workedMinutes, workedDisplay } = computeWorkedDuration(r.checkIn, autoOut24);
          nextRecords[i] = {
            ...r,
            checkOut: autoOut24,
            checkOutDisplay: autoOutDisplay,
            workedMinutes,
            workedDisplay,
            autoLogout: true,
            missedLogout: false,
            isEarlyLogout: false,
            note: r.note
              ? `${r.note} · Auto-logged out at 08:00 PM`
              : "Auto-logged out at 08:00 PM",
            updatedAt: nowInfo.iso,
          };
          changed = true;
        }
      }
    }

    if (changed) {
      await writeList(FILES.attendance, nextRecords);
    }
    return { members, records: nextRecords, nowInfo };
  })();

  try {
    return await __autoSyncPromise;
  } finally {
    __autoSyncPromise = null;
  }
}

if (!IS_SERVERLESS) {
  setInterval(() => {
    syncAutoAttendanceRules().catch(() => {});
  }, 60 * 1000).unref();
}

function generateEmployeeId(existingMembers, type) {
  const prefix = type === "intern" ? "TCT-INT-" : "TCT-EMP-";
  let maxNum = 0;
  for (const m of existingMembers || []) {
    const empId = String(m.employeeId || "").toUpperCase();
    if (empId.startsWith(prefix)) {
      const n = parseInt(empId.slice(prefix.length), 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(3, "0")}`;
}

app.get("/api/admin/attendance", requireAdmin, async (_req, res) => {
  const { members, records } = await syncAutoAttendanceRules();
  // Ensure any legacy members without an employeeId receive one automatically
  let updatedIds = false;
  const normalizedMembers = [...members];
  for (let i = 0; i < normalizedMembers.length; i += 1) {
    if (!normalizedMembers[i].employeeId || !normalizedMembers[i].passwordHash) {
      const empId =
        normalizedMembers[i].employeeId ||
        generateEmployeeId(normalizedMembers, normalizedMembers[i].type);
      normalizedMembers[i] = {
        ...normalizedMembers[i],
        employeeId: empId,
        passwordHash: normalizedMembers[i].passwordHash || bcrypt.hashSync(empId, 10),
      };
      updatedIds = true;
    }
  }
  if (updatedIds) {
    await writeList(FILES.team, normalizedMembers);
  }
  const [sortedMembers, sortedRecords, workReports] = await Promise.all([
    Promise.resolve(
      [...normalizedMembers]
        .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")))
        .map(sanitizeMemberForResponse)
    ),
    Promise.resolve(
      [...records].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
    ),
    readList(FILES.workReports),
  ]);
  const sortedWorkReports = [...workReports].sort((a, b) =>
    String(b.date || "").localeCompare(String(a.date || ""))
  );
  res.json({ members: sortedMembers, records: sortedRecords, workReports: sortedWorkReports });
});

app.post("/api/admin/attendance/members", express.json({ limit: "2mb" }), requireAdmin, async (req, res) => {
  const name = String(req.body?.name || "").trim().slice(0, 100);
  if (!name) return res.status(400).json({ error: "Member name is required." });

  const type = normalizeMemberType(req.body?.type);
  const role = String(req.body?.role || "").trim().slice(0, 100);
  const department = String(req.body?.department || "").trim().slice(0, 80);
  const phone = String(req.body?.phone || "").trim().slice(0, 30);
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
  const password = String(req.body?.password || "");
  const shift = String(req.body?.shift || "10:00 AM – 06:00 PM").trim().slice(0, 60);
  const photo = normalizeMemberPhoto(req.body?.photo);
  const dob = String(req.body?.dob || "").trim().slice(0, 40);
  const bloodGroup = String(req.body?.bloodGroup || "").trim().slice(0, 30);
  const address = String(req.body?.address || "").trim().slice(0, 300);

  if (email && !VALID_EMAIL.test(email)) {
    return res.status(400).json({ error: "Please enter a valid email address." });
  }
  if (password && password.length < 4) {
    return res.status(400).json({ error: "Password must be at least 4 characters." });
  }

  const existing = await readList(FILES.team);
  if (email && existing.some((m) => String(m.email || "").toLowerCase() === email)) {
    return res.status(409).json({ error: "Another member already uses this login email." });
  }

  const requestedEmpId = String(req.body?.employeeId || "").trim().toUpperCase().slice(0, 32);
  const employeeId = requestedEmpId || generateEmployeeId(existing, type);
  if (existing.some((m) => String(m.employeeId || "").toUpperCase() === employeeId)) {
    return res.status(409).json({ error: `Employee ID ${employeeId} already exists.` });
  }

  // Default password = Employee ID when password is left blank
  const effectivePassword = password || employeeId;

  const now = new Date().toISOString();
  const item = {
    id: `mem-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    employeeId,
    name,
    type,
    role: role || (type === "intern" ? "Intern" : "Team Member"),
    department,
    phone,
    email,
    photo,
    dob,
    bloodGroup,
    address,
    passwordHash: bcrypt.hashSync(effectivePassword, 10),
    shift,
    active: true,
    createdAt: now,
    updatedAt: now,
  };

  await appendList(FILES.team, item);
  res.status(201).json({ ok: true, item: sanitizeMemberForResponse(item) });
});

app.post("/api/admin/attendance/members/bulk", express.json({ limit: "15mb" }), requireAdmin, async (req, res) => {
  const rows = Array.isArray(req.body?.members) ? req.body.members : [];
  if (!rows.length) {
    return res.status(400).json({ error: "No members provided for bulk import." });
  }
  if (rows.length > 500) {
    return res.status(400).json({ error: "Maximum 500 members can be imported at once." });
  }

  const currentList = await readList(FILES.team);
  const existingEmails = new Set(
    currentList.map((m) => String(m.email || "").trim().toLowerCase()).filter(Boolean)
  );
  const existingEmpIds = new Set(
    currentList.map((m) => String(m.employeeId || "").trim().toUpperCase()).filter(Boolean)
  );

  const added = [];
  const skipped = [];
  const now = new Date().toISOString();

  for (let i = 0; i < rows.length; i += 1) {
    const raw = rows[i] || {};
    const name = String(raw.name || "").trim().slice(0, 100);
    if (!name) {
      skipped.push({ row: i + 1, name: "", reason: "Missing name" });
      continue;
    }

    const type = normalizeMemberType(raw.type);
    const role = String(raw.role || "").trim().slice(0, 100);
    const department = String(raw.department || "").trim().slice(0, 80);
    const phone = String(raw.phone || "").trim().slice(0, 30);
    const email = String(raw.email || "").trim().toLowerCase().slice(0, 120);
    const shift = String(raw.shift || "10:00 AM – 06:00 PM").trim().slice(0, 60);
    const password = String(raw.password || "").trim();
    const photo = normalizeMemberPhoto(raw.photo);
    const dob = String(raw.dob || "").trim().slice(0, 40);
    const bloodGroup = String(raw.bloodGroup || "").trim().slice(0, 30);
    const address = String(raw.address || "").trim().slice(0, 300);

    if (email && !VALID_EMAIL.test(email)) {
      skipped.push({ row: i + 1, name, reason: `Invalid email: ${email}` });
      continue;
    }
    if (email && existingEmails.has(email)) {
      skipped.push({ row: i + 1, name, reason: `Duplicate email: ${email}` });
      continue;
    }

    const requestedEmpId = String(raw.employeeId || "").trim().toUpperCase().slice(0, 32);
    if (requestedEmpId && existingEmpIds.has(requestedEmpId)) {
      skipped.push({ row: i + 1, name, reason: `Duplicate Employee ID: ${requestedEmpId}` });
      continue;
    }

    const employeeId = requestedEmpId || generateEmployeeId(currentList, type);
    const effectivePassword = password.length >= 4 ? password : employeeId;

    const item = {
      id: `mem-${Date.now()}-${i}-${Math.floor(100 + Math.random() * 900)}`,
      employeeId,
      name,
      type,
      role: role || (type === "intern" ? "Intern" : "Team Member"),
      department,
      phone,
      email,
      photo,
      dob,
      bloodGroup,
      address,
      passwordHash: bcrypt.hashSync(effectivePassword, 10),
      shift,
      active: true,
      createdAt: now,
      updatedAt: now,
    };

    currentList.push(item);
    if (email) existingEmails.add(email);
    existingEmpIds.add(employeeId);
    added.push(sanitizeMemberForResponse(item));
  }

  if (added.length > 0) {
    await writeList(FILES.team, currentList);
  }

  res.status(201).json({
    ok: true,
    addedCount: added.length,
    skippedCount: skipped.length,
    added,
    skipped,
  });
});

app.put("/api/admin/attendance/members/:id", express.json({ limit: "2mb" }), requireAdmin, async (req, res) => {
  const targetId = String(req.params.id || "").trim();
  if (!targetId) return res.status(400).json({ error: "Member ID is required." });

  const list = await readList(FILES.team);
  const idx = list.findIndex((m) => String(m.id || m._id || "").trim() === targetId);
  if (idx === -1) return res.status(404).json({ error: "Member not found." });

  const name = String(req.body?.name || list[idx].name || "").trim().slice(0, 100);
  if (!name) return res.status(400).json({ error: "Member name is required." });

  const nextEmail =
    req.body?.email !== undefined
      ? String(req.body.email).trim().toLowerCase().slice(0, 120)
      : list[idx].email;
  if (nextEmail && !VALID_EMAIL.test(nextEmail)) {
    return res.status(400).json({ error: "Please enter a valid email address." });
  }
  if (
    nextEmail &&
    list.some((m, i) => i !== idx && String(m.email || "").toLowerCase() === nextEmail)
  ) {
    return res.status(409).json({ error: "Another member already uses this login email." });
  }

  const resetPasswordToId = Boolean(req.body?.resetPasswordToId);
  const nextPass = String(req.body?.password || "");
  if (nextPass && nextPass.length < 4) {
    return res.status(400).json({ error: "Password must be at least 4 characters." });
  }

  const empIdForPass = list[idx].employeeId || generateEmployeeId(list, list[idx].type);
  const updated = {
    ...list[idx],
    employeeId: empIdForPass,
    name,
    type: req.body?.type !== undefined ? normalizeMemberType(req.body.type) : list[idx].type,
    role: req.body?.role !== undefined ? String(req.body.role).trim().slice(0, 100) : list[idx].role,
    department: req.body?.department !== undefined ? String(req.body.department).trim().slice(0, 80) : list[idx].department,
    phone: req.body?.phone !== undefined ? String(req.body.phone).trim().slice(0, 30) : list[idx].phone,
    email: nextEmail,
    photo: req.body?.photo !== undefined ? normalizeMemberPhoto(req.body.photo) : list[idx].photo || "",
    dob: req.body?.dob !== undefined ? String(req.body.dob).trim().slice(0, 40) : list[idx].dob || "",
    bloodGroup: req.body?.bloodGroup !== undefined ? String(req.body.bloodGroup).trim().slice(0, 30) : list[idx].bloodGroup || "",
    address: req.body?.address !== undefined ? String(req.body.address).trim().slice(0, 300) : list[idx].address || "",
    passwordHash: resetPasswordToId
      ? bcrypt.hashSync(empIdForPass, 10)
      : nextPass
      ? bcrypt.hashSync(nextPass, 10)
      : list[idx].passwordHash || bcrypt.hashSync(empIdForPass, 10),
    shift: req.body?.shift !== undefined ? String(req.body.shift).trim().slice(0, 60) : list[idx].shift,
    active: req.body?.active !== undefined ? Boolean(req.body.active) : list[idx].active !== false,
    updatedAt: new Date().toISOString(),
  };

  list[idx] = updated;
  await writeList(FILES.team, list);
  res.json({ ok: true, item: sanitizeMemberForResponse(updated) });
});

app.delete("/api/admin/attendance/members/:id?", defaultJsonParser, requireAdmin, async (req, res) => {
  const targetId = String(req.params.id || req.body?.id || req.query?.id || "").trim();
  if (!targetId) return res.status(400).json({ error: "Member ID is required." });

  const list = await readList(FILES.team);
  const next = list.filter((m) => String(m.id || m._id || "").trim() !== targetId);
  if (next.length === list.length) {
    return res.status(404).json({ error: "Member not found." });
  }
  await writeList(FILES.team, next);

  // Also clean up attendance records for the deleted member
  const records = await readList(FILES.attendance);
  const nextRecords = records.filter((r) => String(r.memberId || "").trim() !== targetId);
  if (nextRecords.length !== records.length) {
    await writeList(FILES.attendance, nextRecords);
  }
  res.json({ ok: true, deleted: targetId });
});

app.post("/api/admin/attendance/mark", requireAdmin, async (req, res) => {
  const date = normalizeAttendanceDate(req.body?.date);
  const month = date.slice(0, 7);
  const rawEntries = Array.isArray(req.body?.entries) ? req.body.entries : [];
  if (!rawEntries.length) {
    return res.status(400).json({ error: "No attendance entries provided." });
  }

  const adminUser = req.adminSession?.user || "admin";
  const now = new Date().toISOString();
  const existing = await readList(FILES.attendance);
  const map = new Map(existing.map((r) => [`${r.date}::${r.memberId}`, r]));

  const savedItems = [];
  for (const entry of rawEntries) {
    const memberId = String(entry?.memberId || "").trim();
    const rawStatus = String(entry?.status || "").trim().toLowerCase();
    if (!memberId || !VALID_ATTENDANCE_STATUSES.has(rawStatus)) continue;

    const key = `${date}::${memberId}`;
    const prev = map.get(key);
    const checkIn = String(entry?.checkIn || "").trim().slice(0, 16);
    const checkOut = String(entry?.checkOut || "").trim().slice(0, 16);
    const inMin = parseTime24ToMinutes(checkIn);
    const outMin = parseTime24ToMinutes(checkOut);
    const { workedMinutes, workedDisplay } = computeWorkedDuration(checkIn, checkOut);
    const isDelay = rawStatus === "late" || (inMin !== null && inMin > 10 * 60 + 10);
    const isEarlyLogout = outMin !== null && outMin < 17 * 60 + 50;

    const rec = {
      id: prev?.id || `att-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      date,
      month,
      memberId,
      status: rawStatus,
      isDelay,
      isEarlyLogout,
      checkIn,
      checkInDisplay: checkIn ? formatTime12h(checkIn) : "",
      checkOut,
      checkOutDisplay: checkOut ? formatTime12h(checkOut) : "",
      workedMinutes,
      workedDisplay,
      note: String(entry?.note || "").trim().slice(0, 200),
      markedBy: adminUser,
      createdAt: prev?.createdAt || now,
      updatedAt: now,
    };
    map.set(key, rec);
    savedItems.push(rec);
  }

  if (!savedItems.length) {
    return res.status(400).json({ error: "No valid attendance entries to save." });
  }

  const merged = Array.from(map.values()).sort((a, b) =>
    String(b.date || "").localeCompare(String(a.date || ""))
  );
  await writeList(FILES.attendance, merged);
  res.json({ ok: true, date, savedCount: savedItems.length, records: merged });
});

// ---------- Employee / Intern Attendance Self-Service Portal ----------
const MEMBER_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

async function getMemberSession(token) {
  if (!token) return null;
  const list = await readList(FILES.memberSessions);
  const now = Date.now();
  const match = list.find((s) => s.token === token && s.expiresAt > now);
  return match || null;
}

async function requireMember(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    const session = await getMemberSession(token);
    if (!session) {
      return res.status(401).json({ error: "Session expired. Please sign in again." });
    }
    const team = await readList(FILES.team);
    const member = team.find((m) => m.id === session.memberId && m.active !== false);
    if (!member) {
      return res.status(401).json({ error: "Account not found or inactive." });
    }
    req.memberSession = session;
    req.member = sanitizeMemberForResponse(member);
    next();
  } catch (err) {
    next(err);
  }
}

app.post("/api/attendance/login", rateLimitPublic(25, 15 * 60 * 1000), async (req, res) => {
  const rawLoginId = String(req.body?.employeeId || req.body?.loginId || req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!rawLoginId || !password) {
    return res.status(400).json({ error: "Employee ID and password are required." });
  }

  const team = await readList(FILES.team);
  const member = team.find(
    (m) =>
      m.active !== false &&
      (String(m.employeeId || "").toLowerCase() === rawLoginId ||
        (m.email && String(m.email).toLowerCase() === rawLoginId))
  );
  const hasPass = Boolean(member?.passwordHash);
  const defaultMatches =
    member && !hasPass && member.employeeId && password === member.employeeId;
  if (!member || !(hasPass ? bcrypt.compareSync(password, member.passwordHash) : defaultMatches)) {
    return res.status(401).json({ error: "Invalid Employee ID or password." });
  }

  const token = `mem_${crypto.randomBytes(24).toString("hex")}`;
  const nowInfo = getLocalDateAndTimeIST();
  const session = {
    token,
    memberId: member.id,
    loginAt: nowInfo.iso,
    loginTimeDisplay: nowInfo.timeDisplay,
    expiresAt: Date.now() + MEMBER_SESSION_TTL_MS,
  };

  const existing = await readList(FILES.memberSessions);
  const pruned = existing.filter((s) => s.expiresAt > Date.now());
  pruned.unshift(session);
  await writeList(FILES.memberSessions, pruned.slice(0, 500));

  res.json({
    ok: true,
    message: "Login Successful!",
    token,
    loginAt: session.loginAt,
    loginTimeDisplay: session.loginTimeDisplay,
    member: sanitizeMemberForResponse(member),
  });
});

app.post("/api/attendance/logout", async (req, res) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (token) {
    const list = await readList(FILES.memberSessions);
    await writeList(
      FILES.memberSessions,
      list.filter((s) => s.token !== token)
    );
  }
  res.json({ ok: true });
});

app.post("/api/attendance/me/change-password", requireMember, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword || "");
  const newPassword = String(req.body?.newPassword || "");
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: "Current password and new password are required." });
  }
  if (newPassword.length < 4) {
    return res.status(400).json({ error: "New password must be at least 4 characters." });
  }

  const team = await readList(FILES.team);
  const idx = team.findIndex((m) => m.id === req.member.id);
  if (idx === -1) {
    return res.status(404).json({ error: "Member account not found." });
  }
  const existingHash = team[idx].passwordHash;
  const matches = existingHash
    ? bcrypt.compareSync(currentPassword, existingHash)
    : currentPassword === team[idx].employeeId;
  if (!matches) {
    return res.status(401).json({ error: "Current password is incorrect." });
  }

  team[idx] = {
    ...team[idx],
    passwordHash: bcrypt.hashSync(newPassword, 10),
    passwordCustomized: true,
    updatedAt: new Date().toISOString(),
  };
  await writeList(FILES.team, team);
  res.json({ ok: true, message: "Password updated successfully!" });
});

app.get("/api/attendance/me", requireMember, async (req, res) => {
  const [{ records: all, nowInfo }, allWorkReports] = await Promise.all([
    syncAutoAttendanceRules(),
    readList(FILES.workReports),
  ]);
  const history = all
    .filter((r) => r.memberId === req.member.id)
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  const todayRecord = history.find((r) => r.date === nowInfo.date) || null;
  const workReports = allWorkReports
    .filter((w) => w.memberId === req.member.id)
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  const todayWorkReport = workReports.find((w) => w.date === nowInfo.date) || null;

  res.json({
    ok: true,
    member: req.member,
    loginAt: req.memberSession.loginAt,
    loginTimeDisplay: req.memberSession.loginTimeDisplay,
    todayDate: nowInfo.date,
    todayRecord,
    history: history.slice(0, 60),
    todayWorkReport,
    workReports: workReports.slice(0, 60),
  });
});

function sanitizeWorkLinks(rawLinks) {
  const arr = Array.isArray(rawLinks)
    ? rawLinks
    : String(rawLinks || "")
        .split(/[\n,]+/)
        .map((s) => s.trim());
  const clean = [];
  for (const item of arr) {
    if (!item) continue;
    let candidate = String(item).trim();
    if (!/^https?:\/\//i.test(candidate)) {
      if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(candidate)) {
        candidate = `https://${candidate}`;
      } else {
        continue;
      }
    }
    try {
      const u = new URL(candidate);
      if (u.protocol === "http:" || u.protocol === "https:") {
        const href = u.toString();
        if (!clean.includes(href)) clean.push(href);
      }
    } catch {
      /* ignore invalid URL */
    }
    if (clean.length >= 10) break;
  }
  return clean;
}

app.post("/api/attendance/me/work-report", requireMember, async (req, res) => {
  const slot = String(req.body?.slot || "").trim().toLowerCase();
  const summary = String(req.body?.summary || "").trim().slice(0, 2000);
  if (!["afternoon", "evening"].includes(slot)) {
    return res.status(400).json({ error: "Work report slot must be afternoon or evening." });
  }
  if (!summary) {
    return res.status(400).json({ error: "Please enter what work you completed." });
  }
  const links = sanitizeWorkLinks(req.body?.links);
  const nowInfo = getLocalDateAndTimeIST();

  const existing = await readList(FILES.workReports);
  const idx = existing.findIndex(
    (w) => w.date === nowInfo.date && w.memberId === req.member.id
  );
  const prev = idx >= 0 ? existing[idx] : null;
  const slotPayload = {
    summary,
    links,
    submittedAt: nowInfo.iso,
    submittedAtDisplay: nowInfo.timeDisplay,
  };

  const nextReport = {
    id: prev?.id || `wr-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    date: nowInfo.date,
    month: nowInfo.month,
    memberId: req.member.id,
    afternoon: slot === "afternoon" ? slotPayload : prev?.afternoon || null,
    evening: slot === "evening" ? slotPayload : prev?.evening || null,
    createdAt: prev?.createdAt || nowInfo.iso,
    updatedAt: nowInfo.iso,
  };

  if (idx >= 0) {
    existing[idx] = nextReport;
  } else {
    existing.unshift(nextReport);
  }
  await writeList(FILES.workReports, existing);

  res.json({
    ok: true,
    message: `${slot === "afternoon" ? "Afternoon" : "Evening"} Work Report submitted at ${nowInfo.timeDisplay}!`,
    workReport: nextReport,
  });
});

app.post("/api/attendance/me/mark", requireMember, async (req, res) => {
  const action = String(req.body?.action || "").trim().toLowerCase();
  const note = String(req.body?.note || "").trim().slice(0, 200);
  if (!["login", "leave", "half-day", "checkout"].includes(action)) {
    return res.status(400).json({ error: "Invalid attendance action." });
  }

  const nowInfo = getLocalDateAndTimeIST();
  const existing = await readList(FILES.attendance);
  const idx = existing.findIndex(
    (r) => r.date === nowInfo.date && r.memberId === req.member.id
  );
  const prev = idx >= 0 ? existing[idx] : null;
  const alreadyCheckedIn = Boolean(prev && !prev.autoMarked && prev.checkIn);

  let nextRecord;
  let message;

  // Shift rules: Login 10:00 AM (Delay after 10:10 AM), Logout 6:00 PM (Early Logout before 5:50 PM)
  const DELAY_CUTOFF_MINUTES = 10 * 60 + 10; // 10:10 AM
  const EARLY_LOGOUT_CUTOFF_MINUTES = 17 * 60 + 50; // 5:50 PM

  if (action === "login") {
    const isDelayed = prev ? Boolean(prev.isDelay || prev.status === "late") : nowInfo.minutesOfDay > DELAY_CUTOFF_MINUTES;
    const status = prev && (prev.status === "present" || prev.status === "late") ? prev.status : isDelayed ? "late" : "present";
    const checkIn24 = prev?.checkIn || nowInfo.time24;
    const checkInDisplay = formatTime12h(checkIn24);
    nextRecord = {
      id: prev?.id || `att-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      date: nowInfo.date,
      month: nowInfo.month,
      memberId: req.member.id,
      status,
      isDelay: status === "late",
      autoMarked: false,
      checkIn: checkIn24,
      checkInDisplay,
      checkOut: prev?.checkOut || "",
      checkOutDisplay: prev?.checkOut ? formatTime12h(prev.checkOut) : "",
      isEarlyLogout: Boolean(prev?.isEarlyLogout),
      missedLogout: Boolean(prev?.missedLogout),
      permissionStatus: prev?.permissionStatus || "",
      permissionUntil: prev?.permissionUntil || "",
      permissionUntilDisplay: prev?.permissionUntilDisplay || "",
      permissionReason: prev?.permissionReason || "",
      permissionAskedAt: prev?.permissionAskedAt || "",
      permissionAcceptedAt: prev?.permissionAcceptedAt || "",
      note:
        note ||
        (prev && !prev.autoMarked ? prev.note : "") ||
        (status === "late"
          ? `Delay Login at ${checkInDisplay} (after 10:10 AM)`
          : `On-Time Login at ${checkInDisplay}`),
      portalLoginAt: prev?.portalLoginAt || nowInfo.iso,
      markedBy: "self-portal",
      createdAt: prev?.createdAt || nowInfo.iso,
      updatedAt: nowInfo.iso,
    };
    message =
      status === "late"
        ? `Checked in at ${checkInDisplay} — Marked as Delay (after 10:10 AM).`
        : `Attendance marked Present! Checked in at ${checkInDisplay}.`;
  } else if (action === "leave") {
    if (alreadyCheckedIn) {
      return res.status(400).json({
        error: "You already logged in today. Only Half Day Leave can be applied after login.",
      });
    }
    nextRecord = {
      id: prev?.id || `att-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      date: nowInfo.date,
      month: nowInfo.month,
      memberId: req.member.id,
      status: "leave",
      isDelay: false,
      isEarlyLogout: false,
      autoMarked: false,
      checkIn: "",
      checkInDisplay: "",
      checkOut: "",
      checkOutDisplay: "",
      workedMinutes: 0,
      workedDisplay: "",
      note: note || "Marked Today Leave via Portal",
      portalLoginAt: nowInfo.iso,
      markedBy: "self-portal",
      createdAt: prev?.createdAt || nowInfo.iso,
      updatedAt: nowInfo.iso,
    };
    message = "Today Leave has been recorded.";
  } else if (action === "half-day") {
    if (!alreadyCheckedIn) {
      return res.status(400).json({
        error: "Please Tap to Login first, or use Today Leave for full-day leave.",
      });
    }
    const checkOut24 = prev.checkOut || nowInfo.time24;
    const checkOutDisplay = formatTime12h(checkOut24);
    const { workedMinutes, workedDisplay } = computeWorkedDuration(prev.checkIn, checkOut24);
    nextRecord = {
      ...prev,
      status: "half-day",
      checkOut: checkOut24,
      checkOutDisplay,
      workedMinutes,
      workedDisplay,
      note: note
        ? `Half Day Leave: ${note}`
        : `Half Day Leave requested at ${checkOutDisplay}`,
      updatedAt: nowInfo.iso,
    };
    message = `Half Day Leave recorded (${checkOutDisplay}${workedDisplay ? ` · ${workedDisplay} worked` : ""}).`;
  } else {
    if (!prev || prev.status === "leave" || prev.status === "absent") {
      return res.status(400).json({ error: "Please Tap to Login before logging out." });
    }
    const isEarly = nowInfo.minutesOfDay < EARLY_LOGOUT_CUTOFF_MINUTES;
    const baseNote = prev.note ? `${prev.note} · ` : "";
    const outDisplay = formatTime12h(nowInfo.time24);
    const { workedMinutes, workedDisplay } = computeWorkedDuration(prev.checkIn, nowInfo.time24);
    nextRecord = {
      ...prev,
      checkOut: nowInfo.time24,
      checkOutDisplay: outDisplay,
      workedMinutes,
      workedDisplay,
      isEarlyLogout: isEarly,
      missedLogout: false,
      autoLogout: false,
      note: isEarly
        ? `${baseNote}Early Logout at ${outDisplay} (before 05:50 PM)`
        : `${baseNote}Logged out at ${outDisplay}`,
      updatedAt: nowInfo.iso,
    };
    message = isEarly
      ? `Logged out at ${outDisplay} (${workedDisplay ? `${workedDisplay} worked · ` : ""}Early Logout before 05:50 PM).`
      : `Logged out at ${outDisplay}${workedDisplay ? ` (${workedDisplay} worked)` : ""} (On Time).`;
  }

  if (idx >= 0) {
    existing[idx] = nextRecord;
  } else {
    existing.unshift(nextRecord);
  }
  await writeList(FILES.attendance, existing);

  res.json({
    ok: true,
    message,
    record: nextRecord,
  });
});

app.post("/api/attendance/me/permission", requireMember, async (req, res) => {
  const untilTimeRaw = String(req.body?.untilTime || "").trim();
  const reason = String(req.body?.reason || "").trim().slice(0, 250);
  if (!/^\d{1,2}:\d{2}$/.test(untilTimeRaw)) {
    return res.status(400).json({ error: "Please select a valid permission until time (HH:MM)." });
  }
  const [hh, mm] = untilTimeRaw.split(":").map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return res.status(400).json({ error: "Invalid permission time." });
  }
  const untilTime24 = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  const untilDisplay = formatTime12h(untilTime24);

  const nowInfo = getLocalDateAndTimeIST();
  const existing = await readList(FILES.attendance);
  const idx = existing.findIndex(
    (r) => r.date === nowInfo.date && r.memberId === req.member.id
  );
  const prev = idx >= 0 ? existing[idx] : null;
  if (prev && !prev.autoMarked && prev.checkIn) {
    return res.status(400).json({ error: "You have already logged in today." });
  }

  const nextRecord = {
    id: prev?.id || `att-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    date: nowInfo.date,
    month: nowInfo.month,
    memberId: req.member.id,
    status: "permission",
    isDelay: false,
    isEarlyLogout: false,
    autoMarked: false,
    checkIn: "",
    checkInDisplay: "",
    checkOut: "",
    checkOutDisplay: "",
    workedMinutes: 0,
    workedDisplay: "",
    permissionStatus: "asked",
    permissionUntil: untilTime24,
    permissionUntilDisplay: untilDisplay,
    permissionReason: reason,
    permissionAskedAt: nowInfo.iso,
    permissionAcceptedAt: "",
    note: `Permission Asked until ${untilDisplay}${reason ? ` · ${reason}` : ""}`,
    portalLoginAt: nowInfo.iso,
    markedBy: "self-portal",
    createdAt: prev?.createdAt || nowInfo.iso,
    updatedAt: nowInfo.iso,
  };

  if (idx >= 0) {
    existing[idx] = nextRecord;
  } else {
    existing.unshift(nextRecord);
  }
  await writeList(FILES.attendance, existing);

  // Notify admin email
  sendDelayPermissionEmail({
    member: req.member,
    date: nowInfo.date,
    untilDisplay,
    reason,
  }).catch((err) => console.error("[attendance] permission mail failed:", err.message));

  res.json({
    ok: true,
    message: `Permission Asked until ${untilDisplay}! Waiting for Admin acceptance.`,
    record: nextRecord,
  });
});

app.post("/api/admin/attendance/permission", requireAdmin, async (req, res) => {
  const memberId = String(req.body?.memberId || "").trim();
  const date = String(req.body?.date || "").trim().slice(0, 10);
  const decision = String(req.body?.decision || "").trim().toLowerCase();
  if (!memberId || !date) {
    return res.status(400).json({ error: "memberId and date are required." });
  }
  if (!["accepted", "rejected"].includes(decision)) {
    return res.status(400).json({ error: "decision must be accepted or rejected." });
  }

  const nowInfo = getLocalDateAndTimeIST();
  const existing = await readList(FILES.attendance);
  const idx = existing.findIndex((r) => r.date === date && r.memberId === memberId);
  if (idx === -1) {
    return res.status(404).json({ error: "Attendance permission record not found." });
  }

  const prev = existing[idx];
  const nextStatus =
    decision === "accepted"
      ? prev.checkIn
        ? prev.status
        : "permission"
      : prev.checkIn
      ? prev.status
      : nowInfo.minutesOfDay >= 12 * 60
      ? "unofficial-leave"
      : "late";

  const nextRecord = {
    ...prev,
    status: nextStatus,
    permissionStatus: decision,
    permissionAcceptedAt: decision === "accepted" ? nowInfo.iso : "",
    permissionAcceptedBy: req.adminSession?.user || "admin",
    note:
      decision === "accepted"
        ? `Permission Accepted (Until ${prev.permissionUntilDisplay || prev.permissionUntil || ""})${prev.permissionReason ? ` · ${prev.permissionReason}` : ""}`
        : `Permission Rejected${prev.permissionReason ? ` · ${prev.permissionReason}` : ""}`,
    updatedAt: nowInfo.iso,
  };

  existing[idx] = nextRecord;
  await writeList(FILES.attendance, existing);

  res.json({
    ok: true,
    message:
      decision === "accepted"
        ? `Permission Accepted (Until ${prev.permissionUntilDisplay || prev.permissionUntil || ""}).`
        : "Permission Rejected.",
    record: nextRecord,
  });
});

app.post("/api/admin/attendance/send-absentees-mail", requireAdmin, async (req, res) => {
  const nowInfo = getLocalDateAndTimeIST();
  const targetDate = String(req.body?.date || nowInfo.date).trim().slice(0, 10);
  const { members, records } = await syncAutoAttendanceRules();
  const result = await sendTodayAbsenteesEmail({ date: targetDate, members, records });
  if (!result?.sent) {
    return res.status(400).json({ error: result?.reason || "Could not send absentees email." });
  }
  res.json({
    ok: true,
    message: `Sent Today Absentees Report (${targetDate}) to ${NOTIFY_EMAIL} (Official: ${result.officialCount}, Unofficial: ${result.unofficialCount}, Permission: ${result.permissionCount}).`,
    ...result,
  });
});

// ---------- serve the built frontend in production ----------
const DIST = path.join(__dirname, "..", "dist");
if (fs.existsSync(DIST)) {
  // Serve the generated flat route documents before the SPA fallback.
  app.get("*", (req, res, next) => {
    const relativePath = decodeURIComponent(req.path).replace(/^\/+|\/+$/g, "");
    if (!relativePath) return next();
    const routeFilename = relativePath.replace(/\/+/, "--").replace(/\//g, "--");
    const routeDocument = path.resolve(DIST, `${routeFilename}.html`);
    if (routeDocument.startsWith(`${DIST}${path.sep}`) && fs.existsSync(routeDocument)) {
      return res.sendFile(routeDocument);
    }
    return next();
  });
  app.use(express.static(DIST));
  app.get("*", (_req, res) => res.sendFile(path.join(DIST, "index.html")));
}

export default app;

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  app.listen(PORT, () => {
    console.log(`TCT API ready on http://localhost:${PORT}`);
  });
}
