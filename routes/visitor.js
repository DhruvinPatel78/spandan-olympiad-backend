const express = require("express");
const mongoose = require("mongoose");
const Visitor = require("../models/visitor");
const Accommodation = require("../models/accommodation");
const MeetingLocation = require("../models/meetingLocation");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");
const { designationList, uniqueTextValues } = require("../utils/designationQuery");
const {
  isAdmin,
  isStaff,
  isSamaj,
  isTravel,
  canAccessVisitors,
} = require("../utils/roles");


const router = express.Router();

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toObjectId = (value) => {
  if (value && typeof value === "object" && value._bsontype === "ObjectId") {
    return value;
  }
  if (value && typeof value === "object") {
    const id = String(value.id || value._id || "");
    return mongoose.Types.ObjectId.isValid(id)
      ? new mongoose.Types.ObjectId(id)
      : null;
  }
  const id = String(value || "").trim();
  return mongoose.Types.ObjectId.isValid(id)
    ? new mongoose.Types.ObjectId(id)
    : null;
};

const toPlainVisitor = (row) => {
  const data =
    typeof row?.toJSON === "function"
      ? row.toJSON()
      : { ...row, id: String(row?._id || row?.id || "") };
  if (data._id) delete data._id;
  if (data.__v !== undefined) delete data.__v;
  if (!data.id && row?._id) data.id = String(row._id);
  if (
    data.accommodation &&
    typeof data.accommodation === "object" &&
    data.accommodation._id &&
    !data.accommodation.id
  ) {
    data.accommodation = {
      ...data.accommodation,
      id: String(data.accommodation._id),
    };
    delete data.accommodation._id;
    delete data.accommodation.__v;
  }
  if (
    data.meetingLocation &&
    typeof data.meetingLocation === "object" &&
    data.meetingLocation._id &&
    !data.meetingLocation.id
  ) {
    data.meetingLocation = {
      ...data.meetingLocation,
      id: String(data.meetingLocation._id),
    };
    delete data.meetingLocation._id;
    delete data.meetingLocation.__v;
  }
  return data;
};

const normalizeNeedsAccommodation = (value) => {
  if (typeof value === "boolean") return value;
  const text = String(value || "")
    .trim()
    .toLowerCase();
  if (!text) return false;
  return text === "yes" || text === "y" || text === "true" || text === "1";
};

/** 00001 → 1, 000102 → 102, 000102-1 → 102-1 (keeps a lone 0). */
const normalizeRegisterId = (value) =>
  String(value || "")
    .trim()
    .replace(/^0+(?=\d)/, "");

const MEMBER_TYPES = ["SAMAJ", "MAHILASANGH", "YUVASANGH"];
const SAMAJ_MEMBER_TYPES = ["SAMAJ", "MAHILASANGH"];
const MEMBER_TYPE_PREFIX = {
  SAMAJ: "S",
  MAHILASANGH: "M",
  YUVASANGH: "Y",
};

const normalizeMemberType = (value) => {
  const text = String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");
  return MEMBER_TYPES.includes(text) ? text : "";
};

const EVENT_MEMBER_TYPES = [
  ["abkkp samaj karobari sabha", "SAMAJ"],
  ["mahilasangh karobari sabha", "MAHILASANGH"],
  ["kushal neo yuva khel mahaotsav", "YUVASANGH"],
];

const normalizeEventKey = (value) =>
  String(value || "")
    .replace(/\u00a0/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

/** Event name wins over the member type chosen in the import dialog. */
const memberTypeFromEventName = (eventName) => {
  const key = normalizeEventKey(eventName);
  if (!key) return "";
  const match = EVENT_MEMBER_TYPES.find(([name]) => name === key);
  return match ? match[1] : "";
};

const withMemberTypePrefix = (registerId, memberType) => {
  const prefix = MEMBER_TYPE_PREFIX[memberType];
  let id = String(registerId || "").trim();
  if (!id || !prefix) return id;
  id = id.replace(/^[SMY]-/i, "").replace(/^0+(?=\d)/, "");
  if (!id) return "";
  return `${prefix}-${id}`;
};

const pickVisitorFields = (body = {}) => {
  const registerId = normalizeRegisterId(body.registerId);
  const memberName = String(body.memberName || "").trim();
  const hasAccommodation = normalizeNeedsAccommodation(
    body.hasAccommodation !== undefined
      ? body.hasAccommodation
      : body.accommodation,
  );
  return {
    registerId,
    memberType: normalizeMemberType(body.memberType),
    familyId: String(body.familyId || "").trim(),
    memberName,
    regionName: String(body.regionName || "").trim(),
    city: String(body.city || "").trim(),
    mobileNo: String(body.mobileNo || "").trim(),
    membersDesignation: String(body.membersDesignation || "").trim(),
    otherMember: String(body.otherMember || "").trim(),
    dateOfArrival: String(body.dateOfArrival || "").trim(),
    timeOfArrival: String(body.timeOfArrival || "").trim(),
    modeOfTravel: String(body.modeOfTravel || "").trim(),
    arrivalStation: String(body.arrivalStation || "").trim(),
    dateOfDeparture: String(body.dateOfDeparture || "").trim(),
    timeOfDeparture: String(body.timeOfDeparture || "").trim(),
    departureTravelMode: String(body.departureTravelMode || "").trim(),
    departureStation: String(body.departureStation || "").trim(),
    remarks: String(body.remarks || "").trim(),
    hasAccommodation,
  };
};

const populateVisitor = (query) =>
  query
    .populate({
      path: "accommodation",
      select: "name address contactPersonName contactPersonNumber active",
    })
    .populate({
      path: "meetingLocation",
      select: "name active",
    });

const resolveMeetingLocationId = async (value, { required = false } = {}) => {
  const meetingLocationId = toObjectId(value);
  if (!meetingLocationId) {
    if (required) {
      const error = new Error("Select a meeting location before check-in.");
      error.status = 400;
      throw error;
    }
    return null;
  }
  const meeting = await MeetingLocation.findById(meetingLocationId);
  if (!meeting || meeting.active === false) {
    const error = new Error("Selected meeting location was not found.");
    error.status = 400;
    throw error;
  }
  return meetingLocationId;
};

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

const arrivalSortStages = travelSortStages("dateOfArrival", "timeOfArrival");
const departureSortStages = travelSortStages(
  "dateOfDeparture",
  "timeOfDeparture",
);

const accommodationLookupStages = [
  {
    $lookup: {
      from: "accommodations",
      localField: "accommodation",
      foreignField: "_id",
      as: "_accommodationDocs",
    },
  },
  {
    $lookup: {
      from: "meetinglocations",
      localField: "meetingLocation",
      foreignField: "_id",
      as: "_meetingLocationDocs",
    },
  },
  {
    $addFields: {
      accommodation: { $arrayElemAt: ["$_accommodationDocs", 0] },
      meetingLocation: { $arrayElemAt: ["$_meetingLocationDocs", 0] },
    },
  },
  {
    $project: {
      _accommodationDocs: 0,
      _meetingLocationDocs: 0,
      _travelDateRaw: 0,
      _travelTimeRaw: 0,
      _travelParsed: 0,
      _hasTravelDate: 0,
      _travelSortKey: 0,
      _regUpper: 0,
      _regMatch: 0,
      _plainMatch: 0,
      _regNum: 0,
      _regPrefix: 0,
      _regSub: 0,
    },
  },
];

router.use(verifyToken());

router.get("/travel-modes", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessVisitors(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const modes = await Visitor.distinct("modeOfTravel");
    const data = modes
      .map((value) => String(value || "").trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    return res.status(200).json({ data });
  } catch (error) {
    console.error("visitor travel modes failed", error);
    return res.status(500).json({ message: "Could not load travel modes." });
  }
});

router.get("/stations", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessVisitors(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const scope = isSamaj(req.user.role)
      ? { memberType: { $in: SAMAJ_MEMBER_TYPES } }
      : {};
    const [arrivalRaw, departureRaw] = await Promise.all([
      Visitor.distinct("arrivalStation", scope),
      Visitor.distinct("departureStation", scope),
    ]);
    return res.status(200).json({
      data: {
        arrival: uniqueTextValues(arrivalRaw),
        departure: uniqueTextValues(departureRaw),
      },
    });
  } catch (error) {
    console.error("visitor stations failed", error);
    return res.status(500).json({ message: "Could not load stations." });
  }
});

router.get("/designations", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessVisitors(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const scope = isSamaj(req.user.role)
      ? { memberType: { $in: SAMAJ_MEMBER_TYPES } }
      : {};
    const raw = await Visitor.distinct("membersDesignation", scope);
    return res.status(200).json({ data: uniqueTextValues(raw) });
  } catch (error) {
    console.error("visitor designations failed", error);
    return res.status(500).json({ message: "Could not load designations." });
  }
});

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessVisitors(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = {};
    applyIdsFilter(filter, req.query.ids);
    const accommodationId = toObjectId(req.query.accommodation);
    if (accommodationId) filter.accommodation = accommodationId;
    const regions = queryList(req.query.region);
    if (regions.length) filter.regionName = matchRegionName(regions);
    const travelModes = queryList(req.query.modeOfTravel);
    if (travelModes.length) {
      filter.modeOfTravel = {
        $in: travelModes.map(
          (value) => new RegExp(`^\\s*${escapeRegex(value)}\\s*$`, "i"),
        ),
      };
    }
    const departureModes = queryList(req.query.departureTravelMode);
    if (departureModes.length) {
      filter.departureTravelMode = {
        $in: departureModes.map(
          (value) => new RegExp(`^\\s*${escapeRegex(value)}\\s*$`, "i"),
        ),
      };
    }
    const arrivalStations = queryList(req.query.arrivalStation);
    if (arrivalStations.length) {
      filter.arrivalStation = {
        $in: arrivalStations.map(
          (value) => new RegExp(`^\\s*${escapeRegex(value)}\\s*$`, "i"),
        ),
      };
    }
    const departureStations = queryList(req.query.departureStation);
    if (departureStations.length) {
      filter.departureStation = {
        $in: departureStations.map(
          (value) => new RegExp(`^\\s*${escapeRegex(value)}\\s*$`, "i"),
        ),
      };
    }
    const designations = designationList(req.query.designation);
    if (designations.length) {
      filter.membersDesignation = {
        $in: designations.map(
          (value) => new RegExp(`^\\s*${escapeRegex(value)}\\s*$`, "i"),
        ),
      };
    }
    const allowedMemberTypes = isSamaj(req.user.role)
      ? SAMAJ_MEMBER_TYPES
      : MEMBER_TYPES;
    let memberTypes = queryList(req.query.memberType)
      .map((value) => normalizeMemberType(value))
      .filter((value) => allowedMemberTypes.includes(value));
    if (!memberTypes.length && isSamaj(req.user.role)) {
      memberTypes = [...SAMAJ_MEMBER_TYPES];
    }
    if (memberTypes.length) filter.memberType = { $in: memberTypes };
    const arrivalDates = dateFilterValues(req.query.dateOfArrival);
    if (arrivalDates.length) filter.dateOfArrival = { $in: arrivalDates };
    const departureDates = dateFilterValues(req.query.dateOfDeparture);
    if (departureDates.length) filter.dateOfDeparture = { $in: departureDates };
    if (req.query.q) {
      const q = new RegExp(escapeRegex(String(req.query.q).trim()), "i");
      filter.$or = [
        { registerId: q },
        { memberType: q },
        { familyId: q },
        { memberName: q },
        { mobileNo: q },
        { regionName: q },
        { city: q },
        { membersDesignation: q },
        { arrivalStation: q },
        { departureStation: q },
        { modeOfTravel: q },
        { departureTravelMode: q },
      ];
    }
    const travelTab = String(req.query.travel || "").toLowerCase();
    const sortTravelTab = travelTab === "arrival" || travelTab === "departure";
    const filledTravelField = (field) => ({
      [field]: { $exists: true, $nin: [null, ""] },
    });
    const travelPresence =
      travelTab === "departure"
        ? {
            $or: [
              filledTravelField("dateOfDeparture"),
              filledTravelField("timeOfDeparture"),
              filledTravelField("departureTravelMode"),
              filledTravelField("departureStation"),
            ],
          }
        : travelTab === "arrival"
          ? {
              $or: [
                filledTravelField("dateOfArrival"),
                filledTravelField("timeOfArrival"),
                filledTravelField("modeOfTravel"),
                filledTravelField("arrivalStation"),
              ],
            }
          : null;
    const mergeFilterScope = (scope) => {
      if (!scope) return;
      if (!Object.keys(filter).length) {
        Object.assign(filter, scope);
        return;
      }
      const existing = { ...filter };
      Object.keys(filter).forEach((key) => {
        delete filter[key];
      });
      filter.$and = [existing, scope];
    };
    const sortArrival = String(req.query.sortArrival || "").toLowerCase();
    const sortByArrival =
      !sortTravelTab && (sortArrival === "asc" || sortArrival === "desc");
    const sortByDate = sortTravelTab || sortByArrival;
    const dateSortDir = sortTravelTab
      ? 1
      : sortArrival === "desc"
        ? -1
        : 1;
    const dateSortStages = sortTravelTab
      ? travelTab === "departure"
        ? departureSortStages
        : arrivalSortStages
      : arrivalSortStages;
    // Meeting page: show not-checked-in visitors + those checked into this location.
    // Hide visitors already checked into a different meeting.
    const meetingLocationId = toObjectId(req.query.meetingLocation);
    if (meetingLocationId) {
      mergeFilterScope({
        $or: [
          { checkedIn: { $ne: true } },
          { meetingLocation: meetingLocationId },
        ],
      });
    }
    mergeFilterScope(travelPresence);
    const pipeline = [
      ...(Object.keys(filter).length ? [{ $match: filter }] : []),
      ...(sortByDate ? dateSortStages : registerSortStages),
      {
        $sort: sortByDate
          ? {
              _hasTravelDate: -1,
              _travelSortKey: dateSortDir,
              createdAt: dateSortDir,
              _id: 1,
            }
          : {
              _regNum: 1,
              _regPrefix: 1,
              _regSub: 1,
              registerId: 1,
              _id: 1,
            },
      },
      { $skip: skip },
      { $limit: limit },
      ...accommodationLookupStages,
    ];
    const [total, data] = await Promise.all([
      Object.keys(filter).length
        ? Visitor.countDocuments(filter)
        : Visitor.estimatedDocumentCount(),
      Visitor.aggregate(pipeline),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map(toPlainVisitor),
    });
  } catch (error) {
    console.error("visitor list failed", error);
    return res.status(500).json({ message: "Could not load visitors." });
  }
});

const MANUAL_REGISTER_BASE = 5000;

const getNextManualRegisterId = async () => {
  const rows = await Visitor.find({ registerId: { $regex: /^\d+$/ } })
    .select("registerId")
    .lean();
  let max = MANUAL_REGISTER_BASE;
  for (const row of rows) {
    const n = Number(row.registerId);
    if (Number.isInteger(n) && n >= MANUAL_REGISTER_BASE && n > max) {
      max = n;
    }
  }
  return String(max + 1);
};

const resolveAccommodationAssignment = async (body = {}, needsAccommodation) => {
  if (!needsAccommodation) {
    return { accommodation: null, accommodationNote: "" };
  }
  const accommodationId = toObjectId(body.accommodation);
  const accommodationNote = String(body.accommodationNote || "").trim();
  if (!accommodationId) {
    return { accommodation: null, accommodationNote };
  }
  const accommodation = await Accommodation.findById(accommodationId);
  if (!accommodation || accommodation.active === false) {
    const error = new Error("Selected accommodation was not found.");
    error.status = 400;
    throw error;
  }
  return { accommodation: accommodationId, accommodationNote };
};

const isPlaceholderOtherMember = (value) => {
  const text = String(value || "")
    .trim()
    .toLowerCase();
  return !text || text === "0" || text === "n/a" || text === "na" || text === "-";
};

/** Parse other-member names from array or comma/newline separated text. */
const parseOtherMemberNames = (body = {}) => {
  const fromArray = Array.isArray(body.otherMembers)
    ? body.otherMembers
    : null;
  const rawParts = fromArray
    ? fromArray
    : String(body.otherMember || "").split(/[,;\n\r|/]+/);
  const names = [];
  const seen = new Set();
  rawParts.forEach((part) => {
    const name = String(part || "").trim();
    if (isPlaceholderOtherMember(name)) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(name);
  });
  return names;
};

router.get("/next-register-id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessVisitors(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const registerId = await getNextManualRegisterId();
    return res.status(200).json({ registerId });
  } catch (error) {
    console.error("visitor next-register-id failed", error);
    return res
      .status(500)
      .json({ message: "Could not allocate register id." });
  }
});

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessVisitors(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const body = req.body || {};
    const fields = pickVisitorFields({ ...body, registerId: "pending" });
    if (!fields.memberName) {
      return res.status(400).json({ message: "Member Name is required." });
    }
    if (!fields.memberType) {
      return res.status(400).json({ message: "Member Type is required." });
    }
    if (
      isSamaj(req.user.role) &&
      !SAMAJ_MEMBER_TYPES.includes(fields.memberType)
    ) {
      return res
        .status(403)
        .json({ message: "Samaj users cannot add Yuvasangh visitors." });
    }

    const otherNames = parseOtherMemberNames(body);
    const travelUser = isTravel(req.user.role);
    if (travelUser) fields.hasAccommodation = false;
    const assignment = travelUser
      ? { accommodation: null, accommodationNote: "" }
      : await resolveAccommodationAssignment(body, fields.hasAccommodation);
    const registerId = await getNextManualRegisterId();
    const createdBy = req.user._id || req.user.id || null;
    const shared = {
      ...fields,
      otherMember: "",
      accommodation: assignment.accommodation,
      accommodationNote: assignment.accommodationNote,
      createdBy,
    };

    const parent = await Visitor.create({
      ...shared,
      registerId,
      memberName: fields.memberName,
    });

    const children = [];
    for (let index = 0; index < otherNames.length; index += 1) {
      const child = await Visitor.create({
        ...shared,
        registerId: `${registerId}-${index + 1}`,
        memberName: otherNames[index],
      });
      children.push(child);
    }

    const populatedParent = await populateVisitor(Visitor.findById(parent._id));
    const populatedChildren = children.length
      ? await Promise.all(
          children.map((row) => populateVisitor(Visitor.findById(row._id))),
        )
      : [];

    await recordActivity({
      req,
      action: "create",
      entityType: "visitor",
      entity: populatedParent,
      next: populatedParent,
    });
    if (populatedChildren.length) {
      await recordActivityMany(req, "create", "visitor", populatedChildren);
    }

    return res.status(201).json({
      message: otherNames.length
        ? `Visitor created with ${otherNames.length} other member${
            otherNames.length === 1 ? "" : "s"
          }.`
        : "Visitor created.",
      data: toPlainVisitor(populatedParent),
      related: populatedChildren.map(toPlainVisitor),
    });
  } catch (error) {
    if (error?.status === 400) {
      return res.status(400).json({ message: error.message });
    }
    if (error?.code === 11000) {
      return res.status(409).json({
        message: "Register Id already exists. Please try again.",
      });
    }
    console.error("visitor add failed", error);
    return res.status(500).json({ message: "Could not create visitor." });
  }
});

router.post("/bulk-import", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }

  try {
    const incoming = Array.isArray(req.body?.visitors) ? req.body.visitors : [];
    if (!incoming.length) {
      return res.status(400).json({ message: "No visitor rows to import." });
    }
    const memberType = normalizeMemberType(req.body?.memberType);
    if (!memberType) {
      return res.status(400).json({ message: "Member Type is required." });
    }

    const seenInFile = new Set();
    const skippedRegisterIds = [];
    const candidates = [];

    for (const row of incoming) {
      const fields = pickVisitorFields(row);
      const rowMemberType =
        memberTypeFromEventName(row.eventName) || memberType;
      fields.memberType = rowMemberType;
      fields.registerId = withMemberTypePrefix(fields.registerId, rowMemberType);
      fields.remarks = "";
      if (!fields.registerId || !fields.memberName) {
        if (fields.registerId) skippedRegisterIds.push(fields.registerId);
        continue;
      }
      const registerKey = fields.registerId.toUpperCase();
      if (seenInFile.has(registerKey)) {
        skippedRegisterIds.push(fields.registerId);
        continue;
      }
      seenInFile.add(registerKey);
      candidates.push({
        ...fields,
        accommodation: null,
        accommodationNote: "",
      });
    }

    const candidateIds = candidates.map((row) => row.registerId);
    const existing = candidateIds.length
      ? await Visitor.find({ registerId: { $in: candidateIds } })
          .collation({ locale: "en", strength: 2 })
          .select("registerId")
          .lean()
      : [];
    const existingIds = new Set(
      existing.map((row) => String(row.registerId).toUpperCase()),
    );

    const toInsert = [];
    for (const row of candidates) {
      if (existingIds.has(row.registerId.toUpperCase())) {
        skippedRegisterIds.push(row.registerId);
        continue;
      }
      toInsert.push({
        ...row,
        createdBy: req.user._id || req.user.id || null,
      });
    }

    let inserted = [];
    if (toInsert.length) {
      inserted = await Visitor.insertMany(toInsert, { ordered: false });
      await recordActivityMany(req, "create", "visitor", inserted);
    }

    return res.status(200).json({
      imported: inserted.length,
      skipped: skippedRegisterIds.length,
      skippedRegisterIds,
      data: inserted.map(toPlainVisitor),
    });
  } catch (error) {
    console.error("visitor bulk-import failed", error);
    if (error?.code === 11000) {
      return res.status(409).json({
        message: "Some register IDs already exist. Re-try after refreshing.",
      });
    }
    return res.status(500).json({ message: "Could not import visitors." });
  }
});

router.patch("/picked-up/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isTravel(req.user.role) && !isAdmin(req.user.role)) {
    return res.status(403).json({
      message: "Travel or admin access required.",
    });
  }
  if (typeof req.body?.pickedUp !== "boolean") {
    return res.status(400).json({ message: "pickedUp boolean is required." });
  }
  try {
    const row = await Visitor.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Visitor not found." });
    }
    const nextPickedUp = Boolean(req.body.pickedUp);
    if (Boolean(row.arrivalPickedUp) === nextPickedUp) {
      return res.status(200).json({
        message: nextPickedUp
          ? "Visitor already marked as picked up."
          : "Visitor is not picked up.",
        data: toPlainVisitor(await populateVisitor(Visitor.findById(row._id))),
      });
    }
    const previous = row.toObject();
    row.arrivalPickedUp = nextPickedUp;
    await row.save();
    const populated = await populateVisitor(Visitor.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "visitor",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: nextPickedUp
        ? "Visitor marked as picked up."
        : "Picked up reset.",
      data: toPlainVisitor(populated),
    });
  } catch (error) {
    console.error("visitor picked up failed", error);
    return res.status(500).json({
      message: "Could not update picked up status.",
    });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const row = await Visitor.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Visitor not found." });
    }
    const previous = row.toObject();
    const body = req.body || {};
    const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
    const fields = pickVisitorFields({
      registerId: has("registerId") ? body.registerId : row.registerId,
      memberType: has("memberType") ? body.memberType : row.memberType,
      familyId: has("familyId") ? body.familyId : row.familyId,
      memberName: has("memberName") ? body.memberName : row.memberName,
      regionName: has("regionName") ? body.regionName : row.regionName,
      city: has("city") ? body.city : row.city,
      mobileNo: has("mobileNo") ? body.mobileNo : row.mobileNo,
      membersDesignation: has("membersDesignation")
        ? body.membersDesignation
        : row.membersDesignation,
      otherMember: has("otherMember") ? body.otherMember : row.otherMember,
      dateOfArrival: has("dateOfArrival") ? body.dateOfArrival : row.dateOfArrival,
      timeOfArrival: has("timeOfArrival") ? body.timeOfArrival : row.timeOfArrival,
      modeOfTravel: has("modeOfTravel") ? body.modeOfTravel : row.modeOfTravel,
      arrivalStation: has("arrivalStation")
        ? body.arrivalStation
        : row.arrivalStation,
      dateOfDeparture: has("dateOfDeparture")
        ? body.dateOfDeparture
        : row.dateOfDeparture,
      timeOfDeparture: has("timeOfDeparture")
        ? body.timeOfDeparture
        : row.timeOfDeparture,
      departureTravelMode: has("departureTravelMode")
        ? body.departureTravelMode
        : row.departureTravelMode,
      departureStation: has("departureStation")
        ? body.departureStation
        : row.departureStation,
      remarks: has("remarks") ? body.remarks : row.remarks,
      hasAccommodation: has("hasAccommodation")
        ? body.hasAccommodation
        : row.hasAccommodation,
    });

    if (!fields.registerId || !fields.memberName) {
      return res.status(400).json({
        message: "Register Id and Member Name are required.",
      });
    }
    if (!fields.memberType) {
      return res.status(400).json({ message: "Member Type is required." });
    }

    Object.assign(row, fields);
    if (has("hasAccommodation") || has("accommodation") || has("accommodationNote")) {
      const assignment = await resolveAccommodationAssignment(
        {
          accommodation: has("accommodation")
            ? body.accommodation
            : row.accommodation,
          accommodationNote: has("accommodationNote")
            ? body.accommodationNote
            : row.accommodationNote,
        },
        fields.hasAccommodation,
      );
      row.accommodation = assignment.accommodation;
      row.accommodationNote = assignment.accommodationNote;
    } else if (!fields.hasAccommodation) {
      row.accommodation = null;
      row.accommodationNote = "";
    }
    await row.save();
    const populated = await populateVisitor(Visitor.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "visitor",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: "Visitor updated.",
      data: toPlainVisitor(populated),
    });
  } catch (error) {
    if (error?.status === 400) {
      return res.status(400).json({ message: error.message });
    }
    if (error?.code === 11000) {
      return res
        .status(409)
        .json({ message: "Register Id already exists." });
    }
    console.error("visitor update failed", error);
    return res.status(500).json({ message: "Could not update visitor." });
  }
});

const applyVisitorAccommodation = async (
  row,
  { hasAccommodation, accommodationId, note },
) => {
  const previous = row.toObject();
  if (!hasAccommodation) {
    row.hasAccommodation = false;
    row.accommodation = null;
    row.accommodationNote = "";
  } else {
    row.hasAccommodation = true;
    row.accommodation = accommodationId || null;
    row.accommodationNote = note;
  }
  await row.save();
  const populated = await populateVisitor(Visitor.findById(row._id));
  return { previous, populated };
};

const readAccommodationRequest = (body = {}) => {
  const accommodationId = toObjectId(body.accommodation);
  const note = String(body.accommodationNote || "").trim();
  const hasAccommodation =
    body.hasAccommodation === undefined
      ? Boolean(accommodationId)
      : body.hasAccommodation === true || body.hasAccommodation === "true";
  return { hasAccommodation, accommodationId, note };
};

router.patch("/accommodation/bulk", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessVisitors(req.user.role) || isTravel(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids array is required." });
    }

    const { hasAccommodation, accommodationId, note } = readAccommodationRequest(
      req.body,
    );

    if (hasAccommodation && accommodationId) {
      const accommodation = await Accommodation.findById(accommodationId);
      if (!accommodation || accommodation.active === false) {
        return res
          .status(400)
          .json({ message: "Selected accommodation was not found." });
      }
    }

    const rows = await Visitor.find({ _id: { $in: ids } });
    if (!rows.length) {
      return res.status(404).json({ message: "Visitors not found." });
    }

    const updated = [];
    for (const row of rows) {
      const { previous, populated } = await applyVisitorAccommodation(row, {
        hasAccommodation,
        accommodationId,
        note: hasAccommodation ? note : "",
      });
      await recordActivity({
        req,
        action: "update",
        entityType: "visitor",
        previous,
        next: populated,
        entity: populated,
      });
      updated.push(toPlainVisitor(populated));
    }

    return res.status(200).json({
      message: !hasAccommodation
        ? `Accommodation removed from ${updated.length} visitor${
            updated.length === 1 ? "" : "s"
          }.`
        : accommodationId
          ? `Accommodation assigned to ${updated.length} visitor${
              updated.length === 1 ? "" : "s"
            }.`
          : `Accommodation location and note reset for ${updated.length} visitor${
              updated.length === 1 ? "" : "s"
            }.`,
      data: updated,
      updatedCount: updated.length,
    });
  } catch (error) {
    console.error("visitor bulk accommodation failed", error);
    return res.status(500).json({ message: "Could not update accommodation." });
  }
});

router.patch("/check-in/bulk", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids array is required." });
    }
    const checkedIn =
      req.body?.checkedIn === undefined ? true : Boolean(req.body.checkedIn);
    const meetingLocationId = checkedIn
      ? await resolveMeetingLocationId(
          req.body?.meetingLocation || req.body?.meetingLocationId,
          { required: true },
        )
      : null;

    const rows = await Visitor.find({ _id: { $in: ids } });
    if (!rows.length) {
      return res.status(404).json({ message: "Visitors not found." });
    }

    const updated = [];
    for (const row of rows) {
      if (
        Boolean(row.checkedIn) === checkedIn &&
        (!checkedIn ||
          String(row.meetingLocation || "") === String(meetingLocationId || ""))
      ) {
        const populated = await populateVisitor(Visitor.findById(row._id));
        updated.push(toPlainVisitor(populated));
        continue;
      }
      const previous = row.toObject();
      row.checkedIn = checkedIn;
      row.meetingLocation = checkedIn ? meetingLocationId : null;
      await row.save();
      const populated = await populateVisitor(Visitor.findById(row._id));
      await recordActivity({
        req,
        action: "update",
        entityType: "visitor",
        previous,
        next: populated,
        entity: populated,
      });
      updated.push(toPlainVisitor(populated));
    }

    return res.status(200).json({
      message: checkedIn
        ? `Checked in ${updated.length} visitor${updated.length === 1 ? "" : "s"}.`
        : `Removed check-in for ${updated.length} visitor${
            updated.length === 1 ? "" : "s"
          }.`,
      data: updated,
      updatedCount: updated.length,
    });
  } catch (error) {
    if (error?.status === 400) {
      return res.status(400).json({ message: error.message });
    }
    console.error("visitor bulk check-in failed", error);
    return res.status(500).json({ message: "Could not update check-in." });
  }
});

router.patch("/check-in/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const row = await Visitor.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Visitor not found." });
    }

    const checkedIn =
      req.body?.checkedIn === undefined
        ? true
        : Boolean(req.body.checkedIn);
    const meetingLocationId = checkedIn
      ? await resolveMeetingLocationId(
          req.body?.meetingLocation || req.body?.meetingLocationId,
          { required: true },
        )
      : null;

    if (
      Boolean(row.checkedIn) === checkedIn &&
      (!checkedIn ||
        String(row.meetingLocation || "") === String(meetingLocationId || ""))
    ) {
      const populated = await populateVisitor(Visitor.findById(row._id));
      return res.status(200).json({
        message: checkedIn
          ? "Visitor already checked in."
          : "Visitor is not checked in.",
        data: toPlainVisitor(populated),
      });
    }

    const previous = row.toObject();
    row.checkedIn = checkedIn;
    row.meetingLocation = checkedIn ? meetingLocationId : null;
    await row.save();
    const populated = await populateVisitor(Visitor.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "visitor",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: checkedIn ? "Visitor checked in." : "Visitor check-in removed.",
      data: toPlainVisitor(populated),
    });
  } catch (error) {
    if (error?.status === 400) {
      return res.status(400).json({ message: error.message });
    }
    console.error("visitor check-in failed", error);
    return res.status(500).json({ message: "Could not update check-in." });
  }
});

router.patch("/accommodation/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessVisitors(req.user.role) || isTravel(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const row = await Visitor.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Visitor not found." });
    }

    const { hasAccommodation, accommodationId, note } = readAccommodationRequest(
      req.body,
    );

    if (hasAccommodation && accommodationId) {
      const accommodation = await Accommodation.findById(accommodationId);
      if (!accommodation || accommodation.active === false) {
        return res
          .status(400)
          .json({ message: "Selected accommodation was not found." });
      }
    }

    const { previous, populated } = await applyVisitorAccommodation(row, {
      hasAccommodation,
      accommodationId,
      note: hasAccommodation ? note : "",
    });
    await recordActivity({
      req,
      action: "update",
      entityType: "visitor",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: !hasAccommodation
        ? "Accommodation removed."
        : accommodationId
          ? "Accommodation assigned."
          : "Accommodation location and note reset.",
      data: toPlainVisitor(populated),
    });
  } catch (error) {
    console.error("visitor accommodation failed", error);
    return res.status(500).json({ message: "Could not update accommodation." });
  }
});

router.delete("/delete", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids array is required." });
    }
    const rows = await Visitor.find({ _id: { $in: ids } });
    const result = await Visitor.deleteMany({ _id: { $in: ids } });
    await recordActivityMany(req, "delete", "visitor", rows);
    return res.status(200).json({
      message: "Visitors deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("visitor delete failed", error);
    return res.status(500).json({ message: "Could not delete visitors." });
  }
});

module.exports = router;
