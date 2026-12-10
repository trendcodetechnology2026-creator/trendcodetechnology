// Keep list responses bounded without changing the legacy, unpaged API.
export const ADMIN_PAGE_SIZE = 50;
export const MAX_ADMIN_PAGE_SIZE = 100;

export const SEARCH_FIELDS = {
  applications: ["name", "email", "phone", "position", "experience", "github", "coverLetter"],
  internships: ["name", "email", "phone", "college", "degree", "year", "domain", "duration", "message"],
  leads: ["name", "email", "phone", "service", "company", "message"],
  "tour-enquiries": ["name", "email", "phone", "destination", "package", "message", "travelDate"],
  offers: ["candidateName", "candidateEmail", "role", "field", "refId", "status"],
  authlog: ["email", "ip", "type", "device", "userAgent"],
  gallery: ["title", "category", "description", "date"],
};

function badQuery(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

export function parseAdminListQuery(query = {}) {
  const paged = ["limit", "cursor", "q", "type", "category"].some((key) => query[key] !== undefined);
  const rawLimit = query.limit === undefined ? ADMIN_PAGE_SIZE : Number(query.limit);
  if (!Number.isInteger(rawLimit) || rawLimit < 1) throw badQuery("Invalid page size.");
  const limit = Math.min(rawLimit, MAX_ADMIN_PAGE_SIZE);
  if (query.q !== undefined && typeof query.q !== "string") throw badQuery("Invalid search.");
  const q = String(query.q || "").trim().slice(0, 160);
  const type = String(query.type || "");
  if (type && !["intern", "work"].includes(type)) throw badQuery("Invalid offer type.");
  const category = String(query.category || "").trim().slice(0, 80);
  let cursor = null;
  if (query.cursor) {
    try {
      if (typeof query.cursor !== "string" || query.cursor.length > 2048) throw new Error();
      cursor = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
      if (cursor.v !== 1 || typeof cursor.date !== "string" || typeof cursor.id !== "string"
          || !Number.isSafeInteger(cursor.index) || cursor.index < 0
          || cursor.q !== q || cursor.type !== type || cursor.category !== category) throw new Error();
    } catch {
      throw badQuery("Invalid page cursor. Refresh the list and try again.");
    }
  }
  return { paged, limit, q, type, category, cursor };
}

const textValue = (value) => value == null ? "" : String(value);
const sortKey = (row, index) => ({ date: textValue(row.createdAt), id: textValue(row.id), index });
const compareKeys = (a, b) => a.date !== b.date ? (a.date < b.date ? 1 : -1)
  : a.id !== b.id ? (a.id < b.id ? 1 : -1) : b.index - a.index;

export function pageEnvelope(rows, total, options) {
  const hasMore = rows.length > options.limit;
  const selected = rows.slice(0, options.limit);
  const last = selected.at(-1);
  return {
    items: selected.map(({ item }) => {
      const { resumeData, ...safe } = item;
      return safe;
    }),
    total,
    hasMore,
    nextCursor: hasMore && last ? Buffer.from(JSON.stringify({
      v: 1, ...last.key, q: options.q, type: options.type, category: options.category,
    })).toString("base64url") : null,
  };
}

export function paginateArray(list, key, options) {
  const q = options.q.toLowerCase();
  const fields = SEARCH_FIELDS[key] || [];
  const matching = list.map((item, index) => ({ item, key: sortKey(item, index) })).filter(({ item }) =>
    (!q || fields.some((field) => textValue(item[field]).toLowerCase().includes(q)))
    && (!options.type || (item.offerType === "work" ? "work" : "intern") === options.type)
    && (!options.category || textValue(item.category).toLowerCase() === options.category.toLowerCase())
  );
  const total = matching.length;
  const remaining = options.cursor ? matching.filter((row) => compareKeys(row.key, options.cursor) > 0) : matching;
  remaining.sort((a, b) => compareKeys(a.key, b.key));
  return pageEnvelope(remaining.slice(0, options.limit + 1), total, options);
}

export function buildListPagePipeline(key, options) {
  const stringField = (field) => ({ $convert: { input: `$items.${field}`, to: "string", onError: "", onNull: "" } });
  const pipeline = [
    { $match: { _id: key } },
    // Resumes can be megabytes each; never transfer them with an admin list.
    { $project: { "items.resumeData": 0 } },
    { $unwind: { path: "$items", includeArrayIndex: "pageIndex" } },
    { $set: { pageDate: stringField("createdAt"), pageId: stringField("id") } },
  ];
  const predicates = [];
  if (options.q) {
    const literal = options.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    predicates.push({ $or: (SEARCH_FIELDS[key] || []).map((field) => ({
      $regexMatch: { input: stringField(field), regex: literal, options: "i" },
    })) });
  }
  if (options.type) predicates.push({ $eq: [
    { $cond: [{ $eq: ["$items.offerType", "work"] }, "work", "intern"] }, options.type,
  ] });
  if (options.category) predicates.push({ $eq: [{ $toLower: stringField("category") }, { $literal: options.category.toLowerCase() }] });
  if (predicates.length) pipeline.push({ $match: { $expr: { $and: predicates } } });
  const page = [];
  if (options.cursor) {
    const c = options.cursor;
    page.push({ $match: { $or: [
      { pageDate: { $lt: c.date } },
      { pageDate: c.date, pageId: { $lt: c.id } },
      { pageDate: c.date, pageId: c.id, pageIndex: { $lt: c.index } },
    ] } });
  }
  page.push({ $sort: { pageDate: -1, pageId: -1, pageIndex: -1 } }, { $limit: options.limit + 1 }, {
    $project: { _id: 0, item: "$items", key: { date: "$pageDate", id: "$pageId", index: "$pageIndex" } },
  });
  pipeline.push({ $facet: { rows: page, count: [{ $count: "value" }] } });
  return pipeline;
}
