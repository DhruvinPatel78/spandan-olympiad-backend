/** List-query helpers shared by the visitor and paid visitor routes. */

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const queryList = (value) => {
  const raw = Array.isArray(value) ? value : String(value || "").split(",");
  return [
    ...new Set(raw.map((item) => String(item).trim()).filter(Boolean)),
  ];
};

/** Match free-text regionName against selected region codes/labels. */
const matchRegionName = (values) => ({
  $in: values.map((value) => new RegExp(escapeRegex(value), "i")),
});

/** Stored visitor dates are usually DD-MM-YYYY; also accept DD-MM-YY and ISO. */
const dateFilterValues = (value) => {
  const text = String(value || "").trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const dmy = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  let year;
  let month;
  let day;
  if (iso) {
    [, year, month, day] = iso;
  } else if (dmy) {
    day = dmy[1].padStart(2, "0");
    month = dmy[2].padStart(2, "0");
    year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
  } else {
    return [];
  }
  const yy = year.slice(-2);
  const dayNum = String(Number(day));
  const monthNum = String(Number(month));
  const variants = [
    `${day}-${month}-${year}`,
    `${day}-${month}-${yy}`,
    `${dayNum}-${monthNum}-${year}`,
    `${dayNum}-${monthNum}-${yy}`,
    `${dayNum}-${month}-${year}`,
    `${day}-${monthNum}-${year}`,
    `${year}-${month}-${day}`,
    `${day}/${month}/${year}`,
    `${day}/${month}/${yy}`,
    `${day}.${month}.${year}`,
  ];
  return [
    ...new Set(variants),
  ].map((item) => new RegExp(`^\\s*${escapeRegex(item)}\\s*$`, "i"));
};

const toIntOrNull = (expr) => ({
  $convert: { input: expr, to: "int", onError: null, onNull: null },
});

const pad2 = (expr) => ({
  $let: {
    vars: { raw: { $toString: expr } },
    in: {
      $cond: [
        { $lt: [{ $strLenCP: "$$raw" }, 2] },
        { $concat: ["0", "$$raw"] },
        "$$raw",
      ],
    },
  },
});

/**
 * S-1, M-1, Y-1, S-2, S-2-1, M-2, Y-2:
 * number, then S/M/Y, then the extra member suffix.
 */
const registerSortStages = [
  {
    $addFields: {
      _regUpper: {
        $toUpper: {
          $trim: { input: { $ifNull: ["$registerId", ""] } },
        },
      },
    },
  },
  {
    $addFields: {
      _regMatch: {
        $regexFind: {
          input: "$_regUpper",
          regex: /^(S|M|Y)-(\d+)(?:-(\d+))?$/,
        },
      },
      _plainMatch: {
        $regexFind: {
          input: "$_regUpper",
          regex: /^(\d+)(?:-(\d+))?$/,
        },
      },
    },
  },
  {
    $addFields: {
      _regNum: {
        $convert: {
          input: {
            $ifNull: [
              { $arrayElemAt: ["$_regMatch.captures", 1] },
              { $arrayElemAt: ["$_plainMatch.captures", 0] },
            ],
          },
          to: "int",
          onError: 999999999,
          onNull: 999999999,
        },
      },
      _regPrefix: {
        $switch: {
          branches: [
            {
              case: {
                $eq: [{ $arrayElemAt: ["$_regMatch.captures", 0] }, "S"],
              },
              then: 0,
            },
            {
              case: {
                $eq: [{ $arrayElemAt: ["$_regMatch.captures", 0] }, "M"],
              },
              then: 1,
            },
            {
              case: {
                $eq: [{ $arrayElemAt: ["$_regMatch.captures", 0] }, "Y"],
              },
              then: 2,
            },
          ],
          default: 3,
        },
      },
      _regSub: {
        $convert: {
          input: {
            $ifNull: [
              { $arrayElemAt: ["$_regMatch.captures", 2] },
              { $arrayElemAt: ["$_plainMatch.captures", 1] },
              "0",
            ],
          },
          to: "int",
          onError: 0,
          onNull: 0,
        },
      },
    },
  },
];

/**
 * Build travel sort fields from free-text DD-MM-YY + H:mm:ss.
 * Missing/invalid dates get `_hasTravelDate: 0` so they stay after dated rows
 * in both ascending and descending sorts.
 */
const travelSortStages = (dateField, timeField) => [
  {
    $addFields: {
      _travelDateRaw: {
        $trim: { input: { $ifNull: [`$${dateField}`, ""] } },
      },
      _travelTimeRaw: {
        $trim: { input: { $ifNull: [`$${timeField}`, ""] } },
      },
    },
  },
  {
    $addFields: {
      _travelParsed: {
        $let: {
          vars: {
            dateNorm: {
              $replaceAll: {
                input: "$_travelDateRaw",
                find: "/",
                replacement: "-",
              },
            },
          },
          in: {
            $cond: [
              { $eq: ["$$dateNorm", ""] },
              { hasDate: 0, key: "" },
              {
                $let: {
                  vars: {
                    parts: { $split: ["$$dateNorm", "-"] },
                    tparts: {
                      $cond: [
                        { $eq: ["$_travelTimeRaw", ""] },
                        ["0", "0", "0"],
                        { $split: ["$_travelTimeRaw", ":"] },
                      ],
                    },
                  },
                  in: {
                    $let: {
                      vars: {
                        day: toIntOrNull({ $arrayElemAt: ["$$parts", 0] }),
                        month: toIntOrNull({ $arrayElemAt: ["$$parts", 1] }),
                        yearRaw: toIntOrNull({ $arrayElemAt: ["$$parts", 2] }),
                        hour: toIntOrNull({
                          $ifNull: [{ $arrayElemAt: ["$$tparts", 0] }, "0"],
                        }),
                        minute: toIntOrNull({
                          $ifNull: [{ $arrayElemAt: ["$$tparts", 1] }, "0"],
                        }),
                        second: toIntOrNull({
                          $ifNull: [{ $arrayElemAt: ["$$tparts", 2] }, "0"],
                        }),
                      },
                      in: {
                        $cond: [
                          {
                            $or: [
                              { $eq: ["$$day", null] },
                              { $eq: ["$$month", null] },
                              { $eq: ["$$yearRaw", null] },
                            ],
                          },
                          { hasDate: 0, key: "" },
                          {
                            hasDate: 1,
                            key: {
                              $concat: [
                                {
                                  $toString: {
                                    $cond: [
                                      { $lt: ["$$yearRaw", 100] },
                                      { $add: ["$$yearRaw", 2000] },
                                      "$$yearRaw",
                                    ],
                                  },
                                },
                                "-",
                                pad2("$$month"),
                                "-",
                                pad2("$$day"),
                                "|",
                                pad2({ $ifNull: ["$$hour", 0] }),
                                ":",
                                pad2({ $ifNull: ["$$minute", 0] }),
                                ":",
                                pad2({ $ifNull: ["$$second", 0] }),
                              ],
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              },
            ],
          },
        },
      },
    },
  },
  {
    $addFields: {
      _hasTravelDate: "$_travelParsed.hasDate",
      _travelSortKey: "$_travelParsed.key",
    },
  },
];

module.exports = {
  escapeRegex,
  queryList,
  matchRegionName,
  dateFilterValues,
  registerSortStages,
  travelSortStages,
};
