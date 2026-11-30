const express = require("express");
const Registration = require("../models/registration");
const Olympiad = require("../models/olympiad");
const { verifyToken, errorCheck, requireAdmin } = require("../utils/auth");

const router = express.Router();

const makeRegistrationCode = () => {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `SPN-${stamp}-${rand}`;
};

router.use(verifyToken());

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  try {
    const olympiadId = String(req.body?.olympiadId || "").trim();
    const studentName = String(req.body?.studentName || "").trim();
    const grade = String(req.body?.grade || "").trim();
    const schoolName = String(req.body?.schoolName || "").trim();
    const parentPhone = String(req.body?.parentPhone || "").trim();
    const email = String(req.body?.email || req.user.email || "")
      .trim()
      .toLowerCase();

    if (!olympiadId || !studentName || !grade || !schoolName || !parentPhone || !email) {
      return res.status(400).json({
        message:
          "olympiadId, studentName, grade, schoolName, parentPhone and email are required.",
      });
    }

    const olympiad = await Olympiad.findById(olympiadId);
    if (!olympiad || !olympiad.isActive || !olympiad.isPublished) {
      return res.status(404).json({ message: "Olympiad not available for registration." });
    }

    const now = new Date();
    if (olympiad.registrationOpensAt && now < new Date(olympiad.registrationOpensAt)) {
      return res.status(400).json({ message: "Registration has not opened yet." });
    }
    if (olympiad.registrationClosesAt && now > new Date(olympiad.registrationClosesAt)) {
      return res.status(400).json({ message: "Registration is closed." });
    }

    if (olympiad.maxSeats > 0) {
      const taken = await Registration.countDocuments({
        olympiadId,
        status: { $in: ["pending", "confirmed"] },
      });
      if (taken >= olympiad.maxSeats) {
        return res.status(409).json({ message: "No seats remaining." });
      }
    }

    const duplicate = await Registration.findOne({ olympiadId, email });
    if (duplicate) {
      return res.status(409).json({ message: "Already registered for this olympiad." });
    }

    let registrationCode = makeRegistrationCode();
    for (let i = 0; i < 5; i += 1) {
      const clash = await Registration.findOne({ registrationCode });
      if (!clash) break;
      registrationCode = makeRegistrationCode();
    }

    const row = await Registration.create({
      olympiadId,
      userId: req.user.id,
      studentName,
      dateOfBirth: req.body?.dateOfBirth || null,
      gender: req.body?.gender || "",
      grade,
      schoolName,
      parentName: String(req.body?.parentName || "").trim(),
      parentPhone,
      email,
      city: String(req.body?.city || "").trim(),
      state: String(req.body?.state || "").trim(),
      address: String(req.body?.address || "").trim(),
      registrationCode,
      status: "pending",
      paymentStatus: olympiad.registrationFee > 0 ? "unpaid" : "waived",
      notes: String(req.body?.notes || "").trim(),
    });

    return res.status(201).json(row.toJSON());
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: "Already registered for this olympiad." });
    }
    console.error("registration add failed", error);
    return res.status(500).json({ message: "Could not submit registration." });
  }
});

router.get("/my-list", async (req, res) => {
  if (errorCheck(req, res)) return;
  try {
    const data = await Registration.find({ userId: req.user.id })
      .populate("olympiadId")
      .sort({ createdAt: -1 });
    return res.status(200).json(
      data.map((row) => {
        const json = row.toJSON();
        if (row.olympiadId && typeof row.olympiadId.toJSON === "function") {
          json.olympiad = row.olympiadId.toJSON();
          json.olympiadId = String(row.olympiadId._id || row.olympiadId.id);
        }
        return json;
      }),
    );
  } catch (error) {
    console.error("registration my-list failed", error);
    return res.status(500).json({ message: "Could not load registrations." });
  }
});

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  const isAdmin = String(req.user.role).toLowerCase() === "admin";
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;
    const filter = {};
    if (!isAdmin) {
      filter.userId = req.user.id;
    } else if (req.query.userId) {
      filter.userId = req.query.userId;
    }
    if (req.query.olympiadId) filter.olympiadId = req.query.olympiadId;
    if (req.query.status) filter.status = req.query.status;
    if (req.query.paymentStatus) filter.paymentStatus = req.query.paymentStatus;
    if (req.query.q) {
      const q = String(req.query.q).trim();
      filter.$or = [
        { studentName: new RegExp(q, "i") },
        { email: new RegExp(q, "i") },
        { schoolName: new RegExp(q, "i") },
        { registrationCode: new RegExp(q, "i") },
        { parentPhone: new RegExp(q, "i") },
      ];
    }

    const [total, data] = await Promise.all([
      Registration.countDocuments(filter),
      Registration.find(filter)
        .populate("olympiadId")
        .populate("userId", "name email phone role")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
    ]);

    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map((row) => {
        const json = row.toJSON();
        if (row.olympiadId && typeof row.olympiadId.toJSON === "function") {
          json.olympiad = row.olympiadId.toJSON();
          json.olympiadId = String(row.olympiadId._id || row.olympiadId.id);
        }
        if (row.userId && typeof row.userId.toJSON === "function") {
          json.user = row.userId.toJSON();
          json.userId = String(row.userId._id || row.userId.id);
        }
        return json;
      }),
    });
  } catch (error) {
    console.error("registration list failed", error);
    return res.status(500).json({ message: "Could not load registrations." });
  }
});

router.get("/getInfo/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  try {
    const row = await Registration.findById(req.params.id)
      .populate("olympiadId")
      .populate("userId", "name email phone role");
    if (!row) {
      return res.status(404).json({ message: "Registration not found." });
    }
    const isAdmin = String(req.user.role).toLowerCase() === "admin";
    if (!isAdmin && String(row.userId?._id || row.userId) !== req.user.id) {
      return res.status(403).json({ message: "Not allowed." });
    }
    const json = row.toJSON();
    if (row.olympiadId && typeof row.olympiadId.toJSON === "function") {
      json.olympiad = row.olympiadId.toJSON();
      json.olympiadId = String(row.olympiadId._id || row.olympiadId.id);
    }
    if (row.userId && typeof row.userId.toJSON === "function") {
      json.user = row.userId.toJSON();
      json.userId = String(row.userId._id || row.userId.id);
    }
    return res.status(200).json(json);
  } catch (error) {
    console.error("registration getInfo failed", error);
    return res.status(500).json({ message: "Could not load registration." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  try {
    const row = await Registration.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Registration not found." });
    }
    const isAdmin = String(req.user.role).toLowerCase() === "admin";
    if (!isAdmin && String(row.userId) !== req.user.id) {
      return res.status(403).json({ message: "Not allowed." });
    }

    const participantFields = [
      "studentName",
      "dateOfBirth",
      "gender",
      "grade",
      "schoolName",
      "parentName",
      "parentPhone",
      "city",
      "state",
      "address",
      "notes",
    ];
    const adminFields = ["status", "paymentStatus", "notes"];

    const allowed = isAdmin
      ? [...participantFields, ...adminFields]
      : participantFields.filter((f) => f !== "notes");

    allowed.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, key)) {
        row[key] = req.body[key];
      }
    });

    await row.save();
    return res.status(200).json(row.toJSON());
  } catch (error) {
    console.error("registration update failed", error);
    return res.status(500).json({ message: "Could not update registration." });
  }
});

router.delete("/delete", requireAdmin, async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids are required." });
    }
    const result = await Registration.deleteMany({ _id: { $in: ids } });
    return res.status(200).json({ message: "Deleted.", deletedCount: result.deletedCount });
  } catch (error) {
    console.error("registration delete failed", error);
    return res.status(500).json({ message: "Could not delete registrations." });
  }
});

module.exports = router;
