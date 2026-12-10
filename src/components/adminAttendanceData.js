// Build once when records change. Switching dates or members then reads only
// the relevant records, instead of repeatedly scanning the full history.
export function buildAttendanceIndex(records) {
  const byDate = new Map();
  const byMonth = new Map();
  const byMemberMonth = new Map();
  for (const record of records || []) {
    const month = record.month || String(record.date || "").slice(0, 7);
    if (!byDate.has(record.date)) byDate.set(record.date, []);
    byDate.get(record.date).push(record);
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month).push(record);
    if (!byMemberMonth.has(record.memberId)) byMemberMonth.set(record.memberId, new Map());
    const memberMonths = byMemberMonth.get(record.memberId);
    if (!memberMonths.has(month)) memberMonths.set(month, []);
    memberMonths.get(month).push(record);
  }
  return { byDate, byMonth, byMemberMonth };
}
