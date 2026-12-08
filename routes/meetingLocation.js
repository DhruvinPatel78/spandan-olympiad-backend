const express = require("express");
const MeetingLocation = require("../models/meetingLocation");
const { verifyToken, errorCheck } = require("../utils/auth");
const { isStaff } = require("../utils/roles");

const router = express.Router();

router.use(verifyToken());

const toPlain = (row) => {
  const data =
    typeof row?.toJSON === "function"
      ? row.toJSON()
      : {
          ...row,
          id: String(row?._id || row?.id || ""),
        };
  if (data._id) delete data._id;
  if (data.__v !== undefined) delete data.__v;
  if (!data.id && row?._id) data.id = String(row._id);
  return data;
};

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = { active: { $ne: false } };
    if (req.query.q) {
      filter.name = new RegExp(escapeRegex(String(req.query.q).trim()), "i");
    }
    const [total, data] = await Promise.all([
      MeetingLocation.countDocuments(filter),
      MeetingLocation.find(filter)
        .sort({ createdAt: 1 })
        .skip(skip)
        .limit(limit),
    ]);
    return res.status(200).json({
      data: data.map((row) => toPlain(row)),
      total,
      page,
      limit,
    });
  } catch (error) {
    console.error("meetingLocation list failed", error);
    return res.status(500).json({ message: "Could not load meeting locations." });
  }
});

router.get("/get-all", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const data = await MeetingLocation.find({ active: { $ne: false } })
      .sort({ createdAt: 1 })
      .lean();
    return res.status(200).json({
      data: data.map((row) => ({
        ...row,
        id: String(row._id),
        _id: undefined,
        __v: undefined,
      })),
    });
  } catch (error) {
    console.error("meetingLocation get-all failed", error);
    return res.status(500).json({ message: "Could not load meeting locations." });
  }
});

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const name = String(req.body?.name || "").trim();
    if (!name) {
      return res.status(400).json({ message: "Meeting location name is required." });
    }

    const existing = await MeetingLocation.findOne({
      name: new RegExp(`^${escapeRegex(name)}$`, "i"),
      active: { $ne: false },
    });
    if (existing) {
      return res.status(400).json({ message: "A meeting location with this name already exists." });
    }

    const created = await MeetingLocation.create({
      name,
      createdBy: req.user.id || req.user._id || null,
    });
    return res.status(201).json({
      message: "Meeting location added.",
      data: toPlain(created),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(400).json({ message: "A meeting location with this name already exists." });
    }
    console.error("meetingLocation add failed", error);
    return res.status(500).json({ message: "Could not add meeting location." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const row = await MeetingLocation.findById(req.params.id);
    if (!row || row.active === false) {
      return res.status(404).json({ message: "Meeting location not found." });
    }
    const name = String(req.body?.name || "").trim();
    if (!name) {
      return res.status(400).json({ message: "Meeting location name is required." });
    }
    const existing = await MeetingLocation.findOne({
      _id: { $ne: row._id },
      name: new RegExp(`^${escapeRegex(name)}$`, "i"),
      active: { $ne: false },
    });
    if (existing) {
      return res.status(400).json({ message: "A meeting location with this name already exists." });
    }
    row.name = name;
    await row.save();
    return res.status(200).json({
      message: "Meeting location updated.",
      data: toPlain(row),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(400).json({ message: "A meeting location with this name already exists." });
    }
    console.error("meetingLocation update failed", error);
    return res.status(500).json({ message: "Could not update meeting location." });
  }
});

router.delete("/delete", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids array is required." });
    }
    const result = await MeetingLocation.updateMany(
      { _id: { $in: ids } },
      { $set: { active: false } },
    );
    return res.status(200).json({
      message: "Meeting locations removed.",
      deletedCount: result.modifiedCount || 0,
    });
  } catch (error) {
    console.error("meetingLocation delete failed", error);
    return res.status(500).json({ message: "Could not remove meeting locations." });
  }
});

module.exports = router;
