const express = require("express");
const Travel = require("../models/travel");
const TravelLocation = require("../models/travelLocation");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");
const {
  isAdmin,
  isTravel,
  canManageAccommodation,
  canAccessTravel,
} = require("../utils/roles");

const router = express.Router();

const REGION_LABELS = {
  TAP: "TAP - TELANGANA AP REGION",
  CGR: "CGR - CHHATTISGRAH REGION",
  NCR: "NCR - NAVCHETAN REGION",
  DKR: "DKR - DAKSHIN KARNATAKA REGION",
  KCR: "KCR - KUTCH REGION",
  MPR: "MPR - MADHYA PRADESH REGION",
  MMR: "MMR - MADHYA MAHARASHTRA REGION",
  KVR: "KVR - KARNAVATI REGION",
  MUR: "MUR - MUMBAI REGION",
  SBR: "SBR - SABAR REGION",
  UBR: "UBR - UTTAR BHARAT REGION",
  ORR: "ORR - ORISSA REGION",
  SVR: "SVR - SWAMI VIVEKANAND REGION",
  SPR: "SPR - SARDAR PATEL REGION",
  DBR: "DBR - DAKSHIN BHARAT REGION",
  VDR: "VDR - VIDARBH REGION",
  UGR: "UGR - UTTAR GUJARAT REGION",
  FRR: "FRR - FOREIGN REGION",
  CSR: "CSR - SHREE CHHATRAPATI SHIVAJI MAHARAJ REGION",
  DMG: "DMG - DAKSHIN MAHARASHTRA GOA REGION",
  DGR: "DGR - DAKSHIN GUJARAT REGION",
  UKR: "UKR - UTTAR KARNATAKA REGION",
  SUR: "SUR - SAURASHTRA REGION",
  KPR: "KPR - KUTCH PURVA REGION",
};

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const queryList = (value) => {
  if (value === undefined || value === null || value === "") return [];
  const list = Array.isArray(value) ? value : String(value).split(",");
  return list.map((item) => String(item).trim()).filter(Boolean);
};

const toIsoDate = (value) => {
  const text = String(value || "").trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return text;
  const dmy = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (!dmy) return "";
  const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
  return `${year}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
};

const toTime = (value) => {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return "";
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return "";
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
};

const parseMemberCount = (value) => {
  if (value === undefined || value === null || String(value).trim() === "") {
    return { value: null, invalid: false };
  }
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return { value: null, invalid: true };
  const count = Number(text);
  if (!Number.isInteger(count) || count < 1) {
    return { value: null, invalid: true };
  }
  return { value: count, invalid: false };
};

const pickFields = (body = {}) => {
  const member = parseMemberCount(body.memberCount);
  return {
    direction: String(body.direction || "").trim().toLowerCase(),
    region: String(body.region || "").trim().toUpperCase(),
    modeOfTravel: String(body.modeOfTravel || "").trim(),
    date: toIsoDate(body.date),
    time: toTime(body.time),
    station: String(body.station || "").trim(),
    memberCount: member.value,
    memberCountInvalid: member.invalid,
    contactPersonName: String(body.contactPersonName || "").trim(),
    contactPersonNumber: String(body.contactPersonNumber || "").trim(),
    contactPerson2Name: String(body.contactPerson2Name || "").trim(),
    contactPerson2Number: String(body.contactPerson2Number || "").trim(),
    remarks: String(body.remarks || "").trim(),
  };
};

const resolveStation = async (station, previousStation = "") => {
  const value = String(station || "").trim();
  if (!value) return { station: "" };
  const previous = String(previousStation || "").trim();
  if (previous && value.toLowerCase() === previous.toLowerCase()) {
    return { station: previous };
  }
  const location = await TravelLocation.findOne({
    locationName: new RegExp(`^${escapeRegex(value)}$`, "i"),
    active: { $ne: false },
  }).lean();
  if (!location) return { error: "Select a valid location." };
  return { station: location.locationName };
};

const validateFields = (fields) => {
  if (fields.direction !== "arrival" && fields.direction !== "departure") {
    return "Travel type must be arrival or departure.";
  }
  if (!fields.region) return "Region is required.";
  if (!Travel.REGION_CODES.includes(fields.region)) {
    return "Select a valid region.";
  }
  if (!fields.modeOfTravel) return "Mode of travel is required.";
  if (!Travel.TRAVEL_MODES.includes(fields.modeOfTravel)) {
    return "Select a valid mode of travel.";
  }
  if (!fields.date) return "Date is required.";
  if (!fields.time) return "Time is required.";
  if (fields.memberCountInvalid) return "Enter a valid No. of Members.";
  if (
    fields.contactPersonNumber &&
    !/^\d{10}$/.test(fields.contactPersonNumber)
  ) {
    return "Enter a valid 10-digit Contact 1 Number.";
  }
  if (
    fields.contactPerson2Number &&
    !/^\d{10}$/.test(fields.contactPerson2Number)
  ) {
    return "Enter a valid 10-digit Contact 2 Number.";
  }
  return null;
};

const toPublic = (row) => {
  const data = typeof row?.toJSON === "function" ? row.toJSON() : { ...row };
  if (data._id) {
    data.id = String(data._id);
    delete data._id;
  }
  delete data.__v;
  data.remarks = data.remarks || "";
  data.station = data.station || "";
  data.memberCount =
    data.memberCount === undefined || data.memberCount === null
      ? ""
      : data.memberCount;
  data.contactPersonName = data.contactPersonName || "";
  data.contactPersonNumber = data.contactPersonNumber || "";
  data.contactPerson2Name = data.contactPerson2Name || "";
  data.contactPerson2Number = data.contactPerson2Number || "";
  data.pickedUp = Boolean(data.pickedUp);
  return data;
};

const canUpdatePickedUp = (role) => isAdmin(role) || isTravel(role);

router.use(verifyToken());

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessTravel(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = {};
    applyIdsFilter(filter, req.query.ids);
    const direction = String(req.query.direction || req.query.travel || "")
      .trim()
      .toLowerCase();
    if (direction === "arrival" || direction === "departure") {
      filter.direction = direction;
    }
    const regions = queryList(req.query.region).map((item) => item.toUpperCase());
    if (regions.length) filter.region = { $in: regions };
    const modes = queryList(req.query.modeOfTravel);
    if (modes.length) filter.modeOfTravel = { $in: modes };
    const stations = queryList(req.query.station);
    if (stations.length) {
      filter.station = {
        $in: stations.map(
          (value) => new RegExp(`^\\s*${escapeRegex(value)}\\s*$`, "i"),
        ),
      };
    }
    const date = toIsoDate(req.query.date);
    if (date) filter.date = date;
    if (req.query.q) {
      const raw = String(req.query.q).trim();
      const q = new RegExp(escapeRegex(raw), "i");
      const matchedRegions = Object.entries(REGION_LABELS)
        .filter(([, label]) => q.test(label))
        .map(([code]) => code);
      filter.$or = [
        { region: q },
        { modeOfTravel: q },
        { date: q },
        { time: q },
        { station: q },
        { contactPersonName: q },
        { contactPersonNumber: q },
        { contactPerson2Name: q },
        { contactPerson2Number: q },
        { remarks: q },
        ...(matchedRegions.length ? [{ region: { $in: matchedRegions } }] : []),
      ];
    }
    const [total, data] = await Promise.all([
      Object.keys(filter).length
        ? Travel.countDocuments(filter)
        : Travel.estimatedDocumentCount(),
      Travel.find(filter)
        .sort({ date: 1, time: 1, createdAt: 1, _id: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map(toPublic),
    });
  } catch (error) {
    console.error("travel list failed", error);
    return res.status(500).json({ message: "Could not load travel records." });
  }
});

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canManageAccommodation(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const fields = pickFields(req.body);
    const invalid = validateFields(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }
    const resolvedStation = await resolveStation(fields.station);
    if (resolvedStation.error) {
      return res.status(400).json({ message: resolvedStation.error });
    }
    fields.station = resolvedStation.station;
    const { memberCountInvalid, ...saveFields } = fields;
    const created = await Travel.create({
      ...saveFields,
      createdBy: req.user.id,
    });
    await recordActivity({
      req,
      action: "create",
      entityType: "travel",
      entity: created,
      next: created,
    });
    return res.status(201).json({
      message: "Travel record created.",
      data: toPublic(created),
    });
  } catch (error) {
    console.error("travel add failed", error);
    return res.status(500).json({ message: "Could not create travel record." });
  }
});

router.patch("/picked-up/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canUpdatePickedUp(req.user.role)) {
    return res.status(403).json({
      message: "Travel or admin access required.",
    });
  }
  if (typeof req.body?.pickedUp !== "boolean") {
    return res.status(400).json({ message: "pickedUp boolean is required." });
  }
  try {
    const row = await Travel.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Travel record not found." });
    }
    if (row.direction !== "arrival") {
      return res.status(400).json({
        message: "Picked up is available for arrival records only.",
      });
    }
    const nextPickedUp = Boolean(req.body.pickedUp);
    if (Boolean(row.pickedUp) === nextPickedUp) {
      return res.status(200).json({
        message: nextPickedUp
          ? "Travel record already marked as picked up."
          : "Travel record is not picked up.",
        data: toPublic(row),
      });
    }
    const previous = row.toObject();
    row.pickedUp = nextPickedUp;
    await row.save();
    await recordActivity({
      req,
      action: "update",
      entityType: "travel",
      previous,
      next: row,
      entity: row,
    });
    return res.status(200).json({
      message: nextPickedUp
        ? "Travel record marked as picked up."
        : "Picked up reset.",
      data: toPublic(row),
    });
  } catch (error) {
    console.error("travel picked up failed", error);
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
    const row = await Travel.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Travel record not found." });
    }
    const previous = row.toObject();
    const has = (key) => Object.prototype.hasOwnProperty.call(req.body, key);
    const fields = pickFields({
      direction: has("direction") ? req.body.direction : row.direction,
      region: has("region") ? req.body.region : row.region,
      modeOfTravel: has("modeOfTravel")
        ? req.body.modeOfTravel
        : row.modeOfTravel,
      date: has("date") ? req.body.date : row.date,
      time: has("time") ? req.body.time : row.time,
      station: has("station") ? req.body.station : row.station,
      memberCount: has("memberCount") ? req.body.memberCount : row.memberCount,
      contactPersonName: has("contactPersonName")
        ? req.body.contactPersonName
        : row.contactPersonName,
      contactPersonNumber: has("contactPersonNumber")
        ? req.body.contactPersonNumber
        : row.contactPersonNumber,
      contactPerson2Name: has("contactPerson2Name")
        ? req.body.contactPerson2Name
        : row.contactPerson2Name,
      contactPerson2Number: has("contactPerson2Number")
        ? req.body.contactPerson2Number
        : row.contactPerson2Number,
      remarks: has("remarks") ? req.body.remarks : row.remarks,
    });
    const invalid = validateFields(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }
    const resolvedStation = await resolveStation(fields.station, row.station);
    if (resolvedStation.error) {
      return res.status(400).json({ message: resolvedStation.error });
    }
    fields.station = resolvedStation.station;
    const { memberCountInvalid, ...saveFields } = fields;
    Object.assign(row, saveFields);
    await row.save();
    await recordActivity({
      req,
      action: "update",
      entityType: "travel",
      previous,
      next: row,
      entity: row,
    });
    return res.status(200).json({
      message: "Travel record updated.",
      data: toPublic(row),
    });
  } catch (error) {
    console.error("travel update failed", error);
    return res.status(500).json({ message: "Could not update travel record." });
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
    const rows = await Travel.find({ _id: { $in: ids } });
    const result = await Travel.deleteMany({ _id: { $in: ids } });
    await recordActivityMany(req, "delete", "travel", rows);
    return res.status(200).json({
      message: "Travel records deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("travel delete failed", error);
    return res.status(500).json({ message: "Could not delete travel records." });
  }
});

module.exports = router;
