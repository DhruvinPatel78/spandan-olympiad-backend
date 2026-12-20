/** Designations are free text and may contain commas, so the list param is "|"-separated. */
const designationList = (value) => {
  const raw = Array.isArray(value) ? value : String(value || "").split("|");
  return [
    ...new Set(raw.map((item) => String(item).trim()).filter(Boolean)),
  ];
};

/** Distinct non-empty text values (case-insensitive), sorted for dropdowns. */
const uniqueTextValues = (values = []) => {
  const byKey = new Map();
  values.forEach((value) => {
    const text = String(value || "").trim();
    if (!/[\p{L}\p{N}]/u.test(text)) return;
    const key = text.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, text);
  });
  return [...byKey.values()].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );
};

module.exports = { designationList, uniqueTextValues };
