const express = require("express");
const mongoose = require("mongoose");
const Accommodation = require("../models/accommodation");
const Team = require("../models/team");
const Visitor = require("../models/visitor");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");
const {
  isAdmin,
  canManageAccommodation,
  canAccessVisitors,
} = require("../utils/roles");

const countsByAccommodation = async (Model, ids = []) => {
  if (!ids.length) return new Map();
  const rows = await Model.aggregate([
    { $match: { accommodation: { $in: ids } } },
    { $group: { _id: "$accommodation", count: { $sum: 1 } } },
  ]);
  return new Map(
    rows.map((row) => [String(row._id), Number(row.count) || 0]),
  );
};

const router = express.Router();

const PHONE_REGEX = /^(\+\d{1,3}[- ]?)?\d{10}$/;

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const pickFields = (body = {}) => ({
  name: String(body.name || "").trim(),
  address: String(body.address || "").trim(),
  contactPersonName: String(body.contactPersonName || "").trim(),
  contactPersonNumber: String(body.contactPersonNumber || "").trim(),
});

const validateFields = (fields) => {
  if (!fields.name) {
    return "Accommodation name is required.";
  }
  if (!fields.address) {
    return "Accommodation address is required.";
  }
  if (
    fields.contactPersonNumber &&
    !PHONE_REGEX.test(fields.contactPersonNumber)
  ) {
    return "Enter a valid contact person number.";
  }
  return null;
};

router.use(verifyToken());

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canManageAccommodation(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = {};
    applyIdsFilter(filter, req.query.ids);
    if (req.query.q) {
      const q = new RegExp(escapeRegex(String(req.query.q).trim()), "i");
      filter.$or = [
        { name: q },
        { address: q },
        { contactPersonName: q },
        { contactPersonNumber: q },
      ];
    }
    const [total, data] = await Promise.all([
      Object.keys(filter).length
        ? Accommodation.countDocuments(filter)
        : Accommodation.estimatedDocumentCount(),
      Accommodation.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
    ]);
    const accommodationIds = data
      .map((row) => row._id)
      .filter((id) => mongoose.Types.ObjectId.isValid(id));
    const [teamCounts, visitorCounts] = await Promise.all([
      countsByAccommodation(Team, accommodationIds),
      countsByAccommodation(Visitor, accommodationIds),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map((row) => {
        const id = String(row._id);
        return {
          ...row,
          id,
          teamCount: teamCounts.get(id) || 0,
          visitorCount: visitorCounts.get(id) || 0,
          _id: undefined,
          __v: undefined,
        };
      }),
    });
  } catch (error) {
    console.error("accommodation list failed", error);
    return res.status(500).json({ message: "Could not load accommodations." });
  }
});

router.get("/get-all-list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessVisitors(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const data = await Accommodation.find({ active: true })
      .select("name address contactPersonName contactPersonNumber active")
      .sort({ name: 1 })
      .lean();
    return res.status(200).json({
      data: data.map((row) => ({
        id: String(row._id),
        name: row.name,
        address: row.address,
        contactPersonName: row.contactPersonName,
        contactPersonNumber: row.contactPersonNumber,
        active: row.active !== false,
      })),
    });
  } catch (error) {
    console.error("accommodation get-all-list failed", error);
    return res.status(500).json({ message: "Could not load accommodations." });
  }
});

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const fields = pickFields(req.body);
    const invalid = validateFields(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    const created = await Accommodation.create({
      ...fields,
      createdBy: req.user.id,
    });
    await recordActivity({
      req,
      action: "create",
      entityType: "accommodation",
      entity: created,
      next: created,
    });
    return res.status(201).json({
      message: "Accommodation created.",
      data: created,
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res
        .status(409)
        .json({ message: "Accommodation name already exists." });
    }
    console.error("accommodation add failed", error);
    return res.status(500).json({ message: "Could not create accommodation." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const row = await Accommodation.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Accommodation not found." });
    }

    const previous = row.toObject();
    const has = (key) => Object.prototype.hasOwnProperty.call(req.body, key);
    const fields = pickFields({
      name: has("name") ? req.body.name : row.name,
      address: has("address") ? req.body.address : row.address,
      contactPersonName: has("contactPersonName")
        ? req.body.contactPersonName
        : row.contactPersonName,
      contactPersonNumber: has("contactPersonNumber")
        ? req.body.contactPersonNumber
        : row.contactPersonNumber,
    });
    const invalid = validateFields(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    Object.assign(row, fields);
    if (typeof req.body.active === "boolean") {
      row.active = req.body.active;
    }
    await row.save();
    await recordActivity({
      req,
      action: "update",
      entityType: "accommodation",
      previous,
      next: row,
      entity: row,
    });
    return res.status(200).json({
      message: "Accommodation updated.",
      data: row,
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res
        .status(409)
        .json({ message: "Accommodation name already exists." });
    }
    console.error("accommodation update failed", error);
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
    const rows = await Accommodation.find({ _id: { $in: ids } });
    const result = await Accommodation.deleteMany({ _id: { $in: ids } });
    await Team.updateMany(
      { accommodation: { $in: ids } },
      {
        $set: {
          hasAccommodation: false,
          accommodation: null,
          accommodationNote: "",
        },
      },
    );
    await Visitor.updateMany(
      { accommodation: { $in: ids } },
      {
        $set: {
          hasAccommodation: false,
          accommodation: null,
          accommodationNote: "",
        },
      },
    );
    await recordActivityMany(req, "delete", "accommodation", rows);
    return res.status(200).json({
      message: "Accommodations deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("accommodation delete failed", error);
    return res.status(500).json({ message: "Could not delete accommodations." });
  }
});

module.exports = router;
