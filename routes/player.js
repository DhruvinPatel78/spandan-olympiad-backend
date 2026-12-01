const express = require("express");
const Player = require("../models/player");
const { verifyToken, errorCheck } = require("../utils/auth");

const router = express.Router();

const isStaff = (role) => {
  const r = String(role || "").toLowerCase();
  return r === "admin" || r === "manager";
};

const T_SHIRT_SIZES = ["XS", "S", "M", "L", "XL", "XXL"];
const GENDERS = ["male", "female", "other"];

const normalizeFileRef = (value) => {
  if (!value || typeof value !== "object") {
    return { url: "", name: "", awsId: "" };
  }
  return {
    url: String(value.url || "").trim(),
    name: String(value.name || "").trim(),
    awsId: String(value.awsId || "").trim(),
  };
};

const pickPlayerFields = (body = {}) => {
  const firstName = String(body.firstName || "").trim();
  const lastName = String(body.lastName || "").trim();
  const mobile = String(body.mobile || "").trim();
  const dateOfBirth = String(body.dateOfBirth || "").trim();
  const familyId = String(body.familyId || "").trim();
  const yskNo = String(body.yskNo || "").trim();
  const tShirtSize = String(body.tShirtSize || "M").trim().toUpperCase();
  const gender = String(body.gender || "").trim().toLowerCase();
  const region = String(body.region || "").trim();
  const council = String(body.council || "").trim();

  return {
    firstName,
    lastName,
    mobile,
    dateOfBirth,
    familyId,
    yskNo,
    tShirtSize,
    gender,
    region,
    council,
    photo: normalizeFileRef(body.photo),
    aadharCard: normalizeFileRef(body.aadharCard),
  };
};

const validatePlayer = (fields) => {
  if (
    !fields.firstName ||
    !fields.lastName ||
    !fields.mobile ||
    !fields.dateOfBirth ||
    !fields.familyId ||
    !fields.yskNo ||
    !fields.gender ||
    !fields.region ||
    !fields.council
  ) {
    return "All required player fields must be provided.";
  }
  if (!/^(\+\d{1,3}[- ]?)?\d{10}$/.test(fields.mobile)) {
    return "Enter a valid mobile number.";
  }
  if (!T_SHIRT_SIZES.includes(fields.tShirtSize)) {
    return "Invalid t-shirt size.";
  }
  if (!GENDERS.includes(fields.gender)) {
    return "Invalid gender.";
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
        { firstName: new RegExp(q, "i") },
        { lastName: new RegExp(q, "i") },
        { mobile: new RegExp(q, "i") },
        { familyId: new RegExp(q, "i") },
        { yskNo: new RegExp(q, "i") },
        { region: new RegExp(q, "i") },
        { council: new RegExp(q, "i") },
      ];
    }
    const [total, data] = await Promise.all([
      Player.countDocuments(filter),
      Player.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map((row) => row.toJSON()),
    });
  } catch (error) {
    console.error("player list failed", error);
    return res.status(500).json({ message: "Could not load players." });
  }
});

router.get("/get-all-list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const data = await Player.find({ active: { $ne: false } }).sort({
      firstName: 1,
      lastName: 1,
    });
    return res.status(200).json(data.map((row) => row.toJSON()));
  } catch (error) {
    console.error("player get-all-list failed", error);
    return res.status(500).json({ message: "Could not load players." });
  }
});

router.get("/getInfo/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const row = await Player.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Player not found." });
    }
    return res.status(200).json(row.toJSON());
  } catch (error) {
    console.error("player getInfo failed", error);
    return res.status(500).json({ message: "Could not load player." });
  }
});

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const fields = pickPlayerFields(req.body);
    const invalid = validatePlayer(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    const row = await Player.create({
      ...fields,
      createdBy: req.user.id,
    });
    return res.status(201).json({
      message: "Player created.",
      data: row.toJSON(),
    });
  } catch (error) {
    console.error("player add failed", error);
    return res.status(500).json({ message: "Could not create player." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (String(req.user.role).toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const row = await Player.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Player not found." });
    }

    const fields = pickPlayerFields({ ...row.toObject(), ...req.body });
    const invalid = validatePlayer(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    Object.assign(row, fields);
    if (typeof req.body.active === "boolean") {
      row.active = req.body.active;
    }
    await row.save();
    return res.status(200).json({
      message: "Player updated.",
      data: row.toJSON(),
    });
  } catch (error) {
    console.error("player update failed", error);
    return res.status(500).json({ message: "Could not update player." });
  }
});

router.delete("/delete", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (String(req.user.role).toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids array is required." });
    }
    const result = await Player.deleteMany({ _id: { $in: ids } });
    return res.status(200).json({
      message: "Players deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("player delete failed", error);
    return res.status(500).json({ message: "Could not delete players." });
  }
});

module.exports = router;
