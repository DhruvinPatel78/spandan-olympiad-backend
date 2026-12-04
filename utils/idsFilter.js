const mongoose = require("mongoose");

/**
 * Restricts a list query to specific records when `?ids=a,b,c` is sent
 * (used by "export selected rows"). When the param is present only those
 * records can match, even if every id is invalid.
 */
const applyIdsFilter = (filter, rawIds) => {
  if (rawIds === undefined || rawIds === null || rawIds === "") return filter;
  const list = Array.isArray(rawIds) ? rawIds : String(rawIds).split(",");
  const ids = [
    ...new Set(
      list
        .map((id) => String(id).trim())
        .filter((id) => mongoose.Types.ObjectId.isValid(id)),
    ),
  ];
  filter._id = { $in: ids };
  return filter;
};

module.exports = { applyIdsFilter };
