const express = require("express");
const ActivityLog = require("../models/activityLog");
const { verifyToken, errorCheck } = require("../utils/auth");

const router = express.Router();

const isAdmin = (role) => String(role || "").toLowerCase() === "admin";

const escapeRegex = (value) =>
  String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

router.use(verifyToken());

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user?.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }

  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
  const offset = (page - 1) * limit;
  const { search, action, entityType } = req.query;
  const query = {};

  if (action) query.action = action;
  if (entityType) query.entityType = entityType;
  if (search) {
    const rx = new RegExp(escapeRegex(search), "i");
    query.$or = [
      { summary: rx },
      { actorName: rx },
      { actorId: rx },
      { entityId: rx },
      { entityLabel: rx },
    ];
  }

  try {
    const [data, total] = await Promise.all([
      ActivityLog.find(query)
        .sort({ createdAt: -1 })
        .skip(offset)
        .limit(limit)
        .lean(),
      Object.keys(query).length
        ? ActivityLog.countDocuments(query)
        : ActivityLog.estimatedDocumentCount(),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 0,
      data: data.map((row) => ({
        ...row,
        id: String(row._id),
        _id: undefined,
        __v: undefined,
      })),
    });
  } catch (error) {
    console.error("activity log list failed", error);
    return res.status(500).json({ message: "Could not load logs." });
  }
});

router.delete("/clear", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user?.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const result = await ActivityLog.deleteMany({});
    return res.status(200).json({
      message: "Logs cleared.",
      deleted: result.deletedCount || 0,
    });
  } catch (error) {
    console.error("activity log clear failed", error);
    return res.status(500).json({ message: "Could not clear logs." });
  }
});

router.get("/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user?.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const log = await ActivityLog.findById(req.params.id);
    if (!log) {
      return res.status(404).json({ message: "Log not found." });
    }
    return res.status(200).json(log);
  } catch (error) {
    console.error("activity log get failed", error);
    return res.status(500).json({ message: "Could not load log." });
  }
});

module.exports = router;
