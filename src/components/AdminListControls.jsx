import { ADMIN_PAGE_SIZE } from "../hooks/useAdminData.js";
import "./admin-list-controls.css";

export default function AdminListControls({ data, search = true }) {
  const { entry, query, busy } = data;
  const count = entry.data?.length || 0;
  return (
    <div className="admin-list-controls">
      {search && (
        <label className="admin-list-search">
          <span>Search all records</span>
          <input type="search" value={data.search} maxLength={120}
            placeholder="Search name, email or details…"
            onChange={(event) => data.setSearch(event.target.value)} />
        </label>
      )}
      <div className="admin-list-paging">
        <span role="status" aria-live="polite">
          {busy ? "Loading records…" : entry.error ? "Records could not be refreshed" :
            count ? `${query.page * ADMIN_PAGE_SIZE + 1}–${query.page * ADMIN_PAGE_SIZE + count} of ${entry.total ?? count}` : "No matching records"}
        </span>
        <button type="button" className="btn btn-outline btn-sm" disabled={busy || query.page === 0} onClick={data.previous}>Previous</button>
        <button type="button" className="btn btn-outline btn-sm" disabled={busy || !entry.hasMore} onClick={data.next}>Next</button>
      </div>
    </div>
  );
}
