// Minimal RFC 4180 CSV reader/writer that matches Python's csv module
// (QUOTE_MINIMAL, LF line endings) byte for byte.

/** Parse CSV text into an array of string arrays. Blank lines are skipped. */
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const records = [];
  let record = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const n = text.length;

  const endRecord = () => {
    record.push(field);
    field = "";
    if (!(record.length === 1 && record[0] === "")) records.push(record);
    record = [];
  };

  while (i < n) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
      i++;
    } else if (ch === ",") {
      record.push(field);
      field = "";
      i++;
    } else if (ch === "\r") {
      endRecord();
      i += text[i + 1] === "\n" ? 2 : 1;
    } else if (ch === "\n") {
      endRecord();
      i++;
    } else {
      field += ch;
      i++;
    }
  }
  if (field !== "" || record.length > 0) endRecord();
  return records;
}

function quote(value) {
  const s = value == null ? "" : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Serialise rows (objects) under the given header, LF-terminated. */
export function toCsv(fieldnames, rows) {
  const lines = [fieldnames.map(quote).join(",")];
  for (const row of rows) lines.push(fieldnames.map((f) => quote(row[f])).join(","));
  return lines.join("\n") + "\n";
}
