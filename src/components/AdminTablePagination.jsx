import { useState } from "react";

export function useTablePage(rows, filterKey, pageSize = 25) {
  const [selection, setSelection] = useState({ filterKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = selection.filterKey === filterKey ? Math.min(selection.page, pageCount) : 1;
  return {
    rows: rows.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageCount,
    pageSize,
    total: rows.length,
    onPage: (next) => setSelection({ filterKey, page: Math.max(1, Math.min(next, pageCount)) }),
  };
}

export default function AdminTablePagination({ page, pageCount, pageSize, total, onPage }) {
  if (!total) return null;
  return (
    <nav aria-label="Table pages" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", margin: "14px 0" }}>
      <span style={{ fontSize: 13, color: "#64748b" }} aria-live="polite">
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total} entries
      </span>
      {pageCount > 1 && (
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button type="button" className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
          <span style={{ fontSize: 13 }}>Page {page} of {pageCount}</span>
          <button type="button" className="btn btn-outline btn-sm" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>Next</button>
        </div>
      )}
    </nav>
  );
}
