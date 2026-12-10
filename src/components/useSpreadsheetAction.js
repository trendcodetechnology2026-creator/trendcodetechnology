import { useRef, useState } from "react";

export default function useSpreadsheetAction(onError) {
  const pending = useRef(false);
  const [spreadsheetBusy, setSpreadsheetBusy] = useState(false);
  const runSpreadsheet = async (action) => {
    if (pending.current) return;
    pending.current = true;
    setSpreadsheetBusy(true);
    onError("");
    try {
      const XLSX = await import("xlsx");
      await action(XLSX);
    } catch (err) {
      onError(err.message || "Could not load the spreadsheet tools. Please try again.");
    } finally {
      pending.current = false;
      setSpreadsheetBusy(false);
    }
  };
  return { spreadsheetBusy, runSpreadsheet };
}
