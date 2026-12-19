const express = require("express");
const TravelLocation = require("../models/travelLocation");
const { verifyToken, errorCheck } = require("../utils/auth");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");
const { isAdmin, canAccessTravel } = require("../utils/roles");

const router = express.Router();

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const pickLocationName = (body = {}) =>
  String(body.locationName || body.name || "").trim();

const toPublic = (row) => ({
  id: String(row._id || row.id || ""),
  locationName: row.locationName || "",
  active: row.active !== false,
});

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
    const filter = { active: { $ne: false } };
    if (req.query.q) {
      filter.locationName = new RegExp(
        escapeRegex(String(req.query.q).trim()),
        "i",
      );
    }
    const [total, data] = await Promise.all([
      TravelLocation.countDocuments(filter),
      TravelLocation.find(filter)
        .sort({ locationName: 1 })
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
    console.error("travelLocation list failed", error);
    return res.status(500).json({ message: "Could not load locations." });
  }
});

router.get("/get-all-list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessTravel(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const data = await TravelLocation.find({ active: { $ne: false } })
      .select("locationName active")
      .sort({ locationName: 1 })
      .lean();
    return res.status(200).json({
      data: data.map(toPublic),
    });
  } catch (error) {
    console.error("travelLocation get-all-list failed", error);
    return res.status(500).json({ message: "Could not load locations." });
  }
});

const findDuplicate = (locationName, excludeId) => {
  const filter = {
    locationName: new RegExp(`^${escapeRegex(locationName)}$`, "i"),
    active: { $ne: false },
  };
  if (excludeId) filter._id = { $ne: excludeId };
  return TravelLocation.findOne(filter);
};

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const locationName = pickLocationName(req.body);
    if (!locationName) {
      return res.status(400).json({ message: "Location name is required." });
    }
    if (await findDuplicate(locationName)) {
      return res.status(409).json({ message: "Location name already exists." });
    }

    const created = await TravelLocation.create({
      locationName,
      createdBy: req.user.id,
    });
    await recordActivity({
      req,
      action: "create",
      entityType: "travelLocation",
      entity: created,
      next: created,
    });
    return res.status(201).json({
      message: "Location created.",
      data: toPublic(created),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: "Location name already exists." });
    }
    console.error("travelLocation add failed", error);
    return res.status(500).json({ message: "Could not create location." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const row = await TravelLocation.findById(req.params.id);
    if (!row || row.active === false) {
      return res.status(404).json({ message: "Location not found." });
    }

    const locationName = Object.prototype.hasOwnProperty.call(
      req.body || {},
      "locationName",
    )
      ? pickLocationName(req.body)
      : Object.prototype.hasOwnProperty.call(req.body || {}, "name")
        ? pickLocationName(req.body)
        : row.locationName;
    if (!locationName) {
      return res.status(400).json({ message: "Location name is required." });
    }
    if (await findDuplicate(locationName, row._id)) {
      return res.status(409).json({ message: "Location name already exists." });
    }

    const previous = row.toObject();
    row.locationName = locationName;
    await row.save();
    await recordActivity({
      req,
      action: "update",
      entityType: "travelLocation",
      previous,
      next: row,
      entity: row,
    });
    return res.status(200).json({
      message: "Location updated.",
      data: toPublic(row),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: "Location name already exists." });
    }
    console.error("travelLocation update failed", error);
    return res.status(500).json({ message: "Could not update location." });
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
    const rows = await TravelLocation.find({ _id: { $in: ids } });
    const result = await TravelLocation.deleteMany({ _id: { $in: ids } });
    await recordActivityMany(req, "delete", "travelLocation", rows);
    return res.status(200).json({
      message: "Locations deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("travelLocation delete failed", error);
    return res.status(500).json({ message: "Could not delete locations." });
  }
});

module.exports = router;
