const mongoose = require("mongoose");

/**
 * Parses an `ids` query param (comma separated string or repeated params)
 * into a de-duplicated list of valid Mongo ObjectId strings.
 */
const parseObjectIds = (value) => {
  const raw = Array.isArray(value) ? value : String(value ?? "").split(",");
  return [
    ...new Set(
      raw
        .flatMap((item) => String(item).split(","))
        .map((item) => item.trim())
        .filter((item) => item && mongoose.Types.ObjectId.isValid(item)),
    ),
  ];
};

/**
 * Applies the optional `ids` filter used by "Export Selected" to a list query.
 * When `ids` is supplied but nothing valid is found, the filter matches nothing
 * so a selected export can never fall back to returning every record.
 */
const applyIdsFilter = (filter, query = {}) => {
  if (query.ids === undefined || query.ids === null || query.ids === "") {
    return filter;
  }
  filter._id = { $in: parseObjectIds(query.ids) };
  return filter;
};

module.exports = { parseObjectIds, applyIdsFilter };
