const express = require("express");
const Sport = require("../models/sport");
const { verifyToken, errorCheck } = require("../utils/auth");

const router = express.Router();

const isAdmin = (role) => String(role || "").toLowerCase() === "admin";
const isStaff = (role) => {
  const r = String(role || "").toLowerCase();
  return r === "admin" || r === "manager";
};

const normalizeGrounds = (value) => {
  const source = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  return [
    ...new Set(
      source
        .map((item) => String(item || "").trim())
        .filter(Boolean),
    ),
  ];
};

const pickFields = (body = {}) => ({
  sportName: String(body.sportName || body.categoryName || "").trim(),
  grounds: normalizeGrounds(body.grounds),
});

const validateFields = (fields) => {
  if (!fields.sportName) {
    return "Sport name is required.";
  }
  if (!fields.grounds.length) {
    return "Add at least one ground.";
  }
  return null;
};

router.use(verifyToken());

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = {};
    if (req.query.q) {
      const q = String(req.query.q).trim();
      filter.$or = [
        { sportName: new RegExp(q, "i") },
        { grounds: new RegExp(q, "i") },
      ];
    }
    const [total, data] = await Promise.all([
      Sport.countDocuments(filter),
      Sport.find(filter).sort({ sportName: 1 }).skip(skip).limit(limit),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data,
    });
  } catch (error) {
    console.error("sport list failed", error);
    return res.status(500).json({ message: "Could not load sports." });
  }
});

router.get("/get-all-list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const data = await Sport.find({ active: true }).sort({ sportName: 1 });
    return res.status(200).json({ data });
  } catch (error) {
    console.error("sport get-all-list failed", error);
    return res.status(500).json({ message: "Could not load sports." });
  }
});

router.get("/getInfo/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const row = await Sport.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Sport not found." });
    }
    return res.status(200).json(row);
  } catch (error) {
    console.error("sport getInfo failed", error);
    return res.status(500).json({ message: "Could not load sport." });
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

    const created = await Sport.create({
      ...fields,
      createdBy: req.user.id,
    });
    return res.status(201).json({
      message: "Sport created.",
      data: created,
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: "Sport name already exists." });
    }
    console.error("sport add failed", error);
    return res.status(500).json({ message: "Could not create sport." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const row = await Sport.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Sport not found." });
    }

    const merged = {
      sportName: Object.prototype.hasOwnProperty.call(req.body, "sportName")
        ? req.body.sportName
        : Object.prototype.hasOwnProperty.call(req.body, "categoryName")
          ? req.body.categoryName
          : row.sportName,
      grounds: Object.prototype.hasOwnProperty.call(req.body, "grounds")
        ? req.body.grounds
        : row.grounds,
    };
    const fields = pickFields(merged);
    const invalid = validateFields(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    Object.assign(row, fields);
    if (typeof req.body.active === "boolean") {
      row.active = req.body.active;
    }
    await row.save();
    return res.status(200).json({
      message: "Sport updated.",
      data: row,
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: "Sport name already exists." });
    }
    console.error("sport update failed", error);
    return res.status(500).json({ message: "Could not update sport." });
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
    const result = await Sport.deleteMany({ _id: { $in: ids } });
    return res.status(200).json({
      message: "Sports deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("sport delete failed", error);
    return res.status(500).json({ message: "Could not delete sports." });
  }
});

module.exports = router;
