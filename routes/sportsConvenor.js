const express = require("express");
const mongoose = require("mongoose");
const SportsConvenor = require("../models/sportsConvenor");
const Player = require("../models/player");
const Accommodation = require("../models/accommodation");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");
const { designationList, uniqueTextValues } = require("../utils/designationQuery");
const {
  isAdmin,
  isStaff,
  canManageAccommodation,
  canViewAccommodations,
} = require("../utils/roles");

const router = express.Router();

const PHONE_REGEX = /^(\+\d{1,3}[- ]?)?\d{10}$/;
const DIGITS_ONLY = /^\d+$/;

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

const pickFields = (body = {}) => {
  const rawQty = body.tShirtQuantity;
  const hasQty = !(rawQty === "" || rawQty === null || rawQty === undefined);
  const rawCount = Number(rawQty);
  return {
    name: String(body.name || "").trim(),
    region: String(body.region || "").trim().toUpperCase(),
    contactNumber: String(body.contactNumber || "").trim(),
    designation: String(body.designation || "").trim(),
    familyId: String(body.familyId || "").trim(),
    yskNo: String(body.yskNo || "").trim(),
    tShirtSize: String(body.tShirtSize || "").trim().toUpperCase(),
    tShirtQuantity: hasQty
      ? Number.isFinite(rawCount)
        ? Math.floor(rawCount)
        : rawCount
      : null,
  };
};

const validateFields = (fields) => {
  if (!fields.region) return "Region is required.";
  if (!SportsConvenor.REGION_CODES.includes(fields.region)) {
    return "Select a valid region.";
  }
  if (fields.contactNumber && !PHONE_REGEX.test(fields.contactNumber)) {
    return "Enter a valid contact number.";
  }
  if (fields.familyId && !DIGITS_ONLY.test(fields.familyId)) {
    return "Family ID must contain numbers only.";
  }
  if (fields.yskNo && !DIGITS_ONLY.test(fields.yskNo)) {
    return "YSK number must contain numbers only.";
  }
  if (fields.tShirtSize && !Player.T_SHIRT_SIZES.includes(fields.tShirtSize)) {
    return "Invalid t-shirt size.";
  }
  if (
    fields.tShirtQuantity !== null &&
    (!Number.isFinite(fields.tShirtQuantity) ||
      fields.tShirtQuantity < 1 ||
      !Number.isInteger(fields.tShirtQuantity))
  ) {
    return "T-shirt quantity must be at least 1.";
  }
  return null;
};

const toObjectId = (value) => {
  if (!value) return null;
  if (typeof value === "object") {
    const id = String(value.id || value._id || "").trim();
    return mongoose.Types.ObjectId.isValid(id) ? id : null;
  }
  const id = String(value || "").trim();
  return mongoose.Types.ObjectId.isValid(id) ? id : null;
};

const toPublic = (row) => {
  const data = typeof row?.toJSON === "function" ? row.toJSON() : { ...row };
  if (data._id) {
    data.id = String(data._id);
    delete data._id;
  }
  delete data.__v;
  if (!data.id && row?._id) data.id = String(row._id);
  data.designation = data.designation || "";
  data.familyId = data.familyId || "";
  data.yskNo = data.yskNo || "";
  data.hasAccommodation = Boolean(data.hasAccommodation);
  data.accommodationNote = data.hasAccommodation
    ? String(data.accommodationNote || "").trim()
    : "";
  if (
    data.accommodation &&
    typeof data.accommodation === "object" &&
    (data.accommodation._id || data.accommodation.id)
  ) {
    data.accommodation = {
      ...data.accommodation,
      id: String(data.accommodation.id || data.accommodation._id),
    };
    delete data.accommodation._id;
    delete data.accommodation.__v;
  } else if (!data.hasAccommodation) {
    data.accommodation = null;
  }
  return data;
};

const populateMember = (query) =>
  query.populate({
    path: "accommodation",
    select: "name address contactPersonName contactPersonNumber mapLocation active",
  });

const canReadMembers = (role) => isStaff(role) || canViewAccommodations(role);

const resolveAccommodation = async (body, hasAccommodation) => {
  if (!hasAccommodation) return { accommodation: null, accommodationNote: "" };
  const accommodationId = toObjectId(body.accommodation);
  const accommodationNote = String(body.accommodationNote || "").trim();
  if (!accommodationId) return { accommodation: null, accommodationNote };
  const accommodation = await Accommodation.findById(accommodationId);
  if (!accommodation || accommodation.active === false) {
    const error = new Error("Selected accommodation was not found.");
    error.status = 400;
    throw error;
  }
  return { accommodation: accommodationId, accommodationNote };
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

router.use(verifyToken());

router.get("/designations", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canReadMembers(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const raw = await SportsConvenor.distinct("designation");
    return res.status(200).json({ data: uniqueTextValues(raw) });
  } catch (error) {
    console.error("sports convenor designations failed", error);
    return res.status(500).json({ message: "Could not load designations." });
  }
});

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canReadMembers(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = {};
    applyIdsFilter(filter, req.query.ids);
    const regions = queryList(req.query.region)
      .map((item) => item.toUpperCase())
      .filter((item) => SportsConvenor.REGION_CODES.includes(item));
    if (regions.length) filter.region = { $in: regions };
    const designations = designationList(req.query.designation);
    if (designations.length) {
      filter.designation = {
        $in: designations.map(
          (value) => new RegExp(`^\\s*${escapeRegex(value)}\\s*$`, "i"),
        ),
      };
    }
    const accommodationId = toObjectId(req.query.accommodation);
    if (accommodationId) filter.accommodation = accommodationId;
    const needsAccommodation = String(req.query.hasAccommodation || "").toLowerCase();
    if (needsAccommodation === "yes") filter.hasAccommodation = true;
    if (needsAccommodation === "no") filter.hasAccommodation = { $ne: true };
    if (req.query.q) {
      const raw = String(req.query.q).trim();
      const q = new RegExp(escapeRegex(raw), "i");
      const matchedRegions = Object.entries(REGION_LABELS)
        .filter(([, label]) => q.test(label))
        .map(([code]) => code);
      filter.$or = [
        { name: q },
        { region: q },
        { contactNumber: q },
        { designation: q },
        { familyId: q },
        { yskNo: q },
        { tShirtSize: q },
        ...(matchedRegions.length ? [{ region: { $in: matchedRegions } }] : []),
      ];
    }
    const [total, data] = await Promise.all([
      Object.keys(filter).length
        ? SportsConvenor.countDocuments(filter)
        : SportsConvenor.estimatedDocumentCount(),
      populateMember(
        SportsConvenor.find(filter).sort({ region: 1, name: 1 }).skip(skip).limit(limit),
      ).lean(),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map(toPublic),
    });
  } catch (error) {
    console.error("sports convenor list failed", error);
    return res.status(500).json({ message: "Could not load members." });
  }
});

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const fields = pickFields(req.body);
    const invalid = validateFields(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }
    const hasAccommodation =
      req.body?.hasAccommodation === true || req.body?.hasAccommodation === "true";
    const assignment = await resolveAccommodation(req.body, hasAccommodation);
    const created = await SportsConvenor.create({
      ...fields,
      hasAccommodation,
      accommodation: assignment.accommodation,
      accommodationNote: assignment.accommodationNote,
      createdBy: req.user.id,
    });
    const populated = await populateMember(SportsConvenor.findById(created._id));
    await recordActivity({
      req,
      action: "create",
      entityType: "sportsConvenor",
      entity: populated,
      next: populated,
    });
    return res.status(201).json({
      message: "Member created.",
      data: toPublic(populated),
    });
  } catch (error) {
    if (error?.status === 400) {
      return res.status(400).json({ message: error.message });
    }
    console.error("sports convenor add failed", error);
    return res.status(500).json({ message: "Could not create member." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const row = await SportsConvenor.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Member not found." });
    }
    const previous = row.toObject();
    const has = (key) => Object.prototype.hasOwnProperty.call(req.body, key);
    const fields = pickFields({
      name: has("name") ? req.body.name : row.name,
      region: has("region") ? req.body.region : row.region,
      contactNumber: has("contactNumber")
        ? req.body.contactNumber
        : row.contactNumber,
      designation: has("designation") ? req.body.designation : row.designation,
      familyId: has("familyId") ? req.body.familyId : row.familyId,
      yskNo: has("yskNo") ? req.body.yskNo : row.yskNo,
      tShirtSize: has("tShirtSize") ? req.body.tShirtSize : row.tShirtSize,
      tShirtQuantity: has("tShirtQuantity")
        ? req.body.tShirtQuantity
        : row.tShirtQuantity,
    });
    const invalid = validateFields(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }
    Object.assign(row, fields);
    if (
      has("hasAccommodation") ||
      has("accommodation") ||
      has("accommodationNote")
    ) {
      const hasAccommodation = has("hasAccommodation")
        ? req.body.hasAccommodation === true || req.body.hasAccommodation === "true"
        : Boolean(row.hasAccommodation);
      const assignment = await resolveAccommodation(
        {
          accommodation: has("accommodation") ? req.body.accommodation : row.accommodation,
          accommodationNote: has("accommodationNote")
            ? req.body.accommodationNote
            : row.accommodationNote,
        },
        hasAccommodation,
      );
      row.hasAccommodation = hasAccommodation;
      row.accommodation = assignment.accommodation;
      row.accommodationNote = assignment.accommodationNote;
    }
    await row.save();
    const populated = await populateMember(SportsConvenor.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "sportsConvenor",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: "Member updated.",
      data: toPublic(populated),
    });
  } catch (error) {
    if (error?.status === 400) {
      return res.status(400).json({ message: error.message });
    }
    console.error("sports convenor update failed", error);
    return res.status(500).json({ message: "Could not update member." });
  }
});

const applyMemberAccommodation = async (row, { hasAccommodation, accommodationId, note }) => {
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
  const populated = await populateMember(SportsConvenor.findById(row._id));
  return { previous, populated };
};

router.patch("/accommodation/bulk", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canManageAccommodation(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids array is required." });
    }
    const { hasAccommodation, accommodationId, note } = readAccommodationRequest(req.body);
    if (hasAccommodation && accommodationId) {
      const accommodation = await Accommodation.findById(accommodationId);
      if (!accommodation || accommodation.active === false) {
        return res.status(400).json({ message: "Selected accommodation was not found." });
      }
    }
    const rows = await SportsConvenor.find({ _id: { $in: ids } });
    const updated = [];
    for (const row of rows) {
      const { previous, populated } = await applyMemberAccommodation(row, {
        hasAccommodation,
        accommodationId,
        note: hasAccommodation ? note : "",
      });
      await recordActivity({
        req,
        action: "update",
        entityType: "sportsConvenor",
        previous,
        next: populated,
        entity: populated,
      });
      updated.push(toPublic(populated));
    }
    return res.status(200).json({
      message: !hasAccommodation
        ? "Accommodation removed."
        : accommodationId
          ? "Accommodation assigned."
          : "Accommodation location and note reset.",
      data: updated,
    });
  } catch (error) {
    console.error("member bulk accommodation failed", error);
    return res.status(500).json({ message: "Could not update accommodation." });
  }
});

router.patch("/accommodation/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canManageAccommodation(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const row = await SportsConvenor.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Member not found." });
    }
    const { hasAccommodation, accommodationId, note } = readAccommodationRequest(req.body);
    if (hasAccommodation && accommodationId) {
      const accommodation = await Accommodation.findById(accommodationId);
      if (!accommodation || accommodation.active === false) {
        return res.status(400).json({ message: "Selected accommodation was not found." });
      }
    }
    const { previous, populated } = await applyMemberAccommodation(row, {
      hasAccommodation,
      accommodationId,
      note: hasAccommodation ? note : "",
    });
    await recordActivity({
      req,
      action: "update",
      entityType: "sportsConvenor",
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
      data: toPublic(populated),
    });
  } catch (error) {
    console.error("member accommodation failed", error);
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
    const rows = await SportsConvenor.find({ _id: { $in: ids } });
    const result = await SportsConvenor.deleteMany({ _id: { $in: ids } });
    await recordActivityMany(req, "delete", "sportsConvenor", rows);
    return res.status(200).json({
      message: "Members deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("sports convenor delete failed", error);
    return res.status(500).json({ message: "Could not delete members." });
  }
});

module.exports = router;
