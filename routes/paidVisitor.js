const express = require("express");
const mongoose = require("mongoose");
const PaidVisitor = require("../models/paidVisitor");
const Accommodation = require("../models/accommodation");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");
const { uniqueTextValues } = require("../utils/designationQuery");
const {
  escapeRegex,
  queryList,
  matchRegionName,
  dateFilterValues,
  registerSortStages,
  travelSortStages,
} = require("../utils/travelQuery");
const {
  isAdmin,
  isStaff,
  isTravel,
  canAccessVisitors,
} = require("../utils/roles");

const router = express.Router();

const toPlainPaidVisitor = (row) => {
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
  return data;
};

const toObjectId = (value) => {
  const id =
    value && typeof value === "object" ? value.id || value._id : value;
  if (!id) return null;
  return mongoose.Types.ObjectId.isValid(id)
    ? new mongoose.Types.ObjectId(id)
    : null;
};

const populatePaidVisitor = (query) =>
  query.populate({
    path: "accommodation",
    select: "name address contactPersonName contactPersonNumber active",
  });

/** Import sends "DGR" for paid visitors staying in arranged accommodation. */
const normalizeHasAccommodation = (value) => {
  if (typeof value === "boolean") return value;
  const text = String(value || "")
    .trim()
    .toLowerCase();
  return ["dgr", "yes", "y", "true", "1"].includes(text);
};

/** 00001 → 1, 000102 → 102 (keeps a lone 0). */
const normalizeRegisterId = (value) =>
  String(value || "")
    .trim()
    .replace(/^0+(?=\d)/, "");

const text = (value) => String(value || "").trim();

const pickPaidVisitorFields = (body = {}) => ({
  registerId: normalizeRegisterId(body.registerId),
  familyId: text(body.familyId),
  memberName: text(body.memberName),
  regionName: text(body.regionName),
  city: text(body.city),
  mobileNo: text(body.mobileNo),
  dateOfArrival: text(body.dateOfArrival),
  timeOfArrival: text(body.timeOfArrival),
  modeOfTravel: text(body.modeOfTravel),
  arrivalStation: text(body.arrivalStation),
  dateOfDeparture: text(body.dateOfDeparture),
  timeOfDeparture: text(body.timeOfDeparture),
  departureTravelMode: text(body.departureTravelMode),
  departureStation: text(body.departureStation),
  hasAccommodation: normalizeHasAccommodation(body.hasAccommodation),
  remarks: text(body.remarks),
});

const exactTextFilter = (values) => ({
  $in: values.map(
    (value) => new RegExp(`^\\s*${escapeRegex(value)}\\s*$`, "i"),
  ),
});

const arrivalSortStages = travelSortStages("dateOfArrival", "timeOfArrival");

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
    $addFields: {
      accommodation: { $arrayElemAt: ["$_accommodationDocs", 0] },
    },
  },
];

const cleanupStage = {
  $project: {
    _accommodationDocs: 0,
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
};

router.use(verifyToken());

const requireVisitorAccess = (req, res) => {
  if (errorCheck(req, res)) return false;
  if (!canAccessVisitors(req.user.role)) {
    res.status(403).json({ message: "Staff access required." });
    return false;
  }
  return true;
};

router.get("/stations", async (req, res) => {
  if (!requireVisitorAccess(req, res)) return;
  try {
    const [arrivalRaw, departureRaw] = await Promise.all([
      PaidVisitor.distinct("arrivalStation"),
      PaidVisitor.distinct("departureStation"),
    ]);
    return res.status(200).json({
      data: {
        arrival: uniqueTextValues(arrivalRaw),
        departure: uniqueTextValues(departureRaw),
      },
    });
  } catch (error) {
    console.error("paid karykarta stations failed", error);
    return res.status(500).json({ message: "Could not load stations." });
  }
});

router.get("/list", async (req, res) => {
  if (!requireVisitorAccess(req, res)) return;
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = {};
    applyIdsFilter(filter, req.query.ids);
    const regions = queryList(req.query.region);
    if (regions.length) filter.regionName = matchRegionName(regions);
    const travelModes = queryList(req.query.modeOfTravel);
    if (travelModes.length) filter.modeOfTravel = exactTextFilter(travelModes);
    const departureModes = queryList(req.query.departureTravelMode);
    if (departureModes.length) {
      filter.departureTravelMode = exactTextFilter(departureModes);
    }
    const arrivalStations = queryList(req.query.arrivalStation);
    if (arrivalStations.length) {
      filter.arrivalStation = exactTextFilter(arrivalStations);
    }
    const departureStations = queryList(req.query.departureStation);
    if (departureStations.length) {
      filter.departureStation = exactTextFilter(departureStations);
    }
    const accommodation = String(req.query.accommodation || "").toLowerCase();
    if (accommodation === "yes") filter.hasAccommodation = true;
    if (accommodation === "no") filter.hasAccommodation = { $ne: true };
    const arrivalDates = dateFilterValues(req.query.dateOfArrival);
    if (arrivalDates.length) filter.dateOfArrival = { $in: arrivalDates };
    const departureDates = dateFilterValues(req.query.dateOfDeparture);
    if (departureDates.length) filter.dateOfDeparture = { $in: departureDates };
    if (req.query.q) {
      const q = new RegExp(escapeRegex(String(req.query.q).trim()), "i");
      filter.$or = [
        { registerId: q },
        { familyId: q },
        { memberName: q },
        { mobileNo: q },
        { regionName: q },
        { city: q },
        { arrivalStation: q },
        { departureStation: q },
        { modeOfTravel: q },
        { departureTravelMode: q },
      ];
    }
    const sortArrival = String(req.query.sortArrival || "").toLowerCase();
    const sortByArrival = sortArrival === "asc" || sortArrival === "desc";
    const dateSortDir = sortArrival === "desc" ? -1 : 1;
    const pipeline = [
      ...(Object.keys(filter).length ? [{ $match: filter }] : []),
      ...(sortByArrival ? arrivalSortStages : registerSortStages),
      {
        $sort: sortByArrival
          ? {
              _hasTravelDate: -1,
              _travelSortKey: dateSortDir,
              createdAt: dateSortDir,
              _id: 1,
            }
          : { _regNum: 1, _regSub: 1, registerId: 1, _id: 1 },
      },
      { $skip: skip },
      { $limit: limit },
      ...accommodationLookupStages,
      cleanupStage,
    ];
    const [total, data] = await Promise.all([
      Object.keys(filter).length
        ? PaidVisitor.countDocuments(filter)
        : PaidVisitor.estimatedDocumentCount(),
      PaidVisitor.aggregate(pipeline),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map(toPlainPaidVisitor),
    });
  } catch (error) {
    console.error("paid karykarta list failed", error);
    return res.status(500).json({ message: "Could not load paid karykartas." });
  }
});

const MANUAL_REGISTER_BASE = 5000;

const getNextManualRegisterId = async () => {
  const rows = await PaidVisitor.find({ registerId: { $regex: /^\d+$/ } })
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

router.get("/next-register-id", async (req, res) => {
  if (!requireVisitorAccess(req, res)) return;
  try {
    const registerId = await getNextManualRegisterId();
    return res.status(200).json({ registerId });
  } catch (error) {
    console.error("paid karykarta next-register-id failed", error);
    return res.status(500).json({ message: "Could not allocate register id." });
  }
});

router.post("/add", async (req, res) => {
  if (!requireVisitorAccess(req, res)) return;
  try {
    const fields = pickPaidVisitorFields(req.body || {});
    if (!fields.memberName) {
      return res.status(400).json({ message: "Name is required." });
    }
    if (isTravel(req.user.role)) fields.hasAccommodation = false;
    const row = await PaidVisitor.create({
      ...fields,
      registerId: await getNextManualRegisterId(),
      createdBy: req.user._id || req.user.id || null,
    });
    await recordActivity({
      req,
      action: "create",
      entityType: "paidVisitor",
      entity: row,
      next: row,
    });
    return res.status(201).json({
      message: "Paid karykarta created.",
      data: toPlainPaidVisitor(row),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        message: "Register Id already exists. Please try again.",
      });
    }
    console.error("paid karykarta add failed", error);
    return res.status(500).json({ message: "Could not create paid karykarta." });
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
      return res.status(400).json({ message: "No paid karykarta rows to import." });
    }

    const seenInFile = new Set();
    const skippedRegisterIds = [];
    const candidates = [];
    for (const row of incoming) {
      const fields = pickPaidVisitorFields(row);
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
      candidates.push(fields);
    }

    const candidateIds = candidates.map((row) => row.registerId);
    const existing = candidateIds.length
      ? await PaidVisitor.find({ registerId: { $in: candidateIds } })
          .collation({ locale: "en", strength: 2 })
          .select("registerId")
          .lean()
      : [];
    const existingIds = new Set(
      existing.map((row) => String(row.registerId).toUpperCase()),
    );
    const createdBy = req.user._id || req.user.id || null;
    const toInsert = [];
    for (const row of candidates) {
      if (existingIds.has(row.registerId.toUpperCase())) {
        skippedRegisterIds.push(row.registerId);
        continue;
      }
      toInsert.push({ ...row, createdBy });
    }

    let inserted = [];
    if (toInsert.length) {
      inserted = await PaidVisitor.insertMany(toInsert, { ordered: false });
      await recordActivityMany(req, "create", "paidVisitor", inserted);
    }
    return res.status(200).json({
      imported: inserted.length,
      skipped: skippedRegisterIds.length,
      skippedRegisterIds,
      data: inserted.map(toPlainPaidVisitor),
    });
  } catch (error) {
    console.error("paid karykarta bulk-import failed", error);
    if (error?.code === 11000) {
      return res.status(409).json({
        message: "Some register IDs already exist. Re-try after refreshing.",
      });
    }
    return res.status(500).json({ message: "Could not import paid karykartas." });
  }
});

const readAccommodationRequest = (body = {}) => {
  const accommodationId = toObjectId(body.accommodation);
  const note = String(body.accommodationNote || "").trim();
  const hasAccommodation =
    body.hasAccommodation === undefined
      ? Boolean(accommodationId)
      : body.hasAccommodation === true || body.hasAccommodation === "true";
  return { hasAccommodation, accommodationId, note };
};

const findActiveAccommodation = async (accommodationId) => {
  if (!accommodationId) return true;
  const accommodation = await Accommodation.findById(accommodationId);
  return Boolean(accommodation && accommodation.active !== false);
};

const applyPaidVisitorAccommodation = async (
  row,
  { hasAccommodation, accommodationId, note },
) => {
  const previous = row.toObject();
  row.hasAccommodation = hasAccommodation;
  row.accommodation = hasAccommodation ? accommodationId || null : null;
  row.accommodationNote = hasAccommodation ? note : "";
  await row.save();
  const populated = await populatePaidVisitor(PaidVisitor.findById(row._id));
  return { previous, populated };
};

const requireAccommodationAccess = (req, res) => {
  if (errorCheck(req, res)) return false;
  if (!canAccessVisitors(req.user.role) || isTravel(req.user.role)) {
    res.status(403).json({ message: "Staff access required." });
    return false;
  }
  return true;
};

router.patch("/accommodation/bulk", async (req, res) => {
  if (!requireAccommodationAccess(req, res)) return;
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids array is required." });
    }
    const request = readAccommodationRequest(req.body);
    if (
      request.hasAccommodation &&
      !(await findActiveAccommodation(request.accommodationId))
    ) {
      return res
        .status(400)
        .json({ message: "Selected accommodation was not found." });
    }
    const rows = await PaidVisitor.find({ _id: { $in: ids } });
    if (!rows.length) {
      return res.status(404).json({ message: "Paid karykartas not found." });
    }
    const updated = [];
    for (const row of rows) {
      const { previous, populated } = await applyPaidVisitorAccommodation(
        row,
        request,
      );
      await recordActivity({
        req,
        action: "update",
        entityType: "paidVisitor",
        previous,
        next: populated,
        entity: populated,
      });
      updated.push(toPlainPaidVisitor(populated));
    }
    const plural = updated.length === 1 ? "" : "s";
    return res.status(200).json({
      message: !request.hasAccommodation
        ? `Accommodation removed from ${updated.length} paid karykarta${plural}.`
        : request.accommodationId
          ? `Accommodation assigned to ${updated.length} paid karykarta${plural}.`
          : `Accommodation location and note reset for ${updated.length} paid karykarta${plural}.`,
      data: updated,
      updatedCount: updated.length,
    });
  } catch (error) {
    console.error("paid karykarta bulk accommodation failed", error);
    return res.status(500).json({ message: "Could not update accommodation." });
  }
});

router.patch("/accommodation/:id", async (req, res) => {
  if (!requireAccommodationAccess(req, res)) return;
  try {
    const row = await PaidVisitor.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Paid karykarta not found." });
    }
    const request = readAccommodationRequest(req.body);
    if (
      request.hasAccommodation &&
      !(await findActiveAccommodation(request.accommodationId))
    ) {
      return res
        .status(400)
        .json({ message: "Selected accommodation was not found." });
    }
    const { previous, populated } = await applyPaidVisitorAccommodation(
      row,
      request,
    );
    await recordActivity({
      req,
      action: "update",
      entityType: "paidVisitor",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: !request.hasAccommodation
        ? "Accommodation removed."
        : request.accommodationId
          ? "Accommodation assigned."
          : "Accommodation location and note reset.",
      data: toPlainPaidVisitor(populated),
    });
  } catch (error) {
    console.error("paid karykarta accommodation failed", error);
    return res.status(500).json({ message: "Could not update accommodation." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const row = await PaidVisitor.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Paid karykarta not found." });
    }
    const previous = row.toObject();
    const body = req.body || {};
    const current = row.toObject();
    const merged = Object.keys(pickPaidVisitorFields({})).reduce(
      (values, key) => ({
        ...values,
        [key]: Object.prototype.hasOwnProperty.call(body, key)
          ? body[key]
          : current[key],
      }),
      {},
    );
    const fields = pickPaidVisitorFields(merged);
    if (!fields.registerId || !fields.memberName) {
      return res
        .status(400)
        .json({ message: "Register Id and Name are required." });
    }
    Object.assign(row, fields);
    if (!fields.hasAccommodation) {
      row.accommodation = null;
      row.accommodationNote = "";
    }
    await row.save();
    const populated = await populatePaidVisitor(PaidVisitor.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "paidVisitor",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: "Paid karykarta updated.",
      data: toPlainPaidVisitor(populated),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: "Register Id already exists." });
    }
    console.error("paid karykarta update failed", error);
    return res.status(500).json({ message: "Could not update paid karykarta." });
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
    const rows = await PaidVisitor.find({ _id: { $in: ids } });
    const result = await PaidVisitor.deleteMany({ _id: { $in: ids } });
    await recordActivityMany(req, "delete", "paidVisitor", rows);
    return res.status(200).json({
      message: "Paid karykartas deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("paid karykarta delete failed", error);
    return res.status(500).json({ message: "Could not delete paid karykartas." });
  }
});

module.exports = router;
