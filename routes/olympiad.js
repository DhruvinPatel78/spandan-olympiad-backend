const express = require("express");
const Olympiad = require("../models/olympiad");
const { verifyToken, errorCheck, requireAdmin } = require("../utils/auth");

const router = express.Router();

const slugify = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

router.get("/get-all-list", async (req, res) => {
  try {
    const now = new Date();
    const filter = { isPublished: true, isActive: true };
    if (req.query.includeClosed !== "true") {
      filter.$or = [
        { registrationClosesAt: { $exists: false } },
        { registrationClosesAt: null },
        { registrationClosesAt: { $gte: now } },
      ];
    }
    const data = await Olympiad.find(filter).sort({ examDate: 1, createdAt: -1 });
    return res.status(200).json(data.map((row) => row.toJSON()));
  } catch (error) {
    console.error("olympiad get-all-list failed", error);
    return res.status(500).json({ message: "Could not load olympiads." });
  }
});

router.get("/public/:slugOrId", async (req, res) => {
  try {
    const key = String(req.params.slugOrId || "").trim();
    let row = await Olympiad.findOne({ slug: key, isPublished: true, isActive: true });
    if (!row && /^[a-fA-F0-9]{24}$/.test(key)) {
      row = await Olympiad.findOne({ _id: key, isPublished: true, isActive: true });
    }
    if (!row) {
      return res.status(404).json({ message: "Olympiad not found." });
    }
    return res.status(200).json(row.toJSON());
  } catch (error) {
    console.error("olympiad public get failed", error);
    return res.status(500).json({ message: "Could not load olympiad." });
  }
});

router.use(verifyToken());

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;
    const isAdmin = String(req.user.role).toLowerCase() === "admin";
    const filter = isAdmin ? {} : { isPublished: true, isActive: true };
    if (req.query.q) {
      const q = String(req.query.q).trim();
      filter.$or = [
        { title: new RegExp(q, "i") },
        { category: new RegExp(q, "i") },
        { venue: new RegExp(q, "i") },
      ];
    }
    const [total, data] = await Promise.all([
      Olympiad.countDocuments(filter),
      Olympiad.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map((row) => row.toJSON()),
    });
  } catch (error) {
    console.error("olympiad list failed", error);
    return res.status(500).json({ message: "Could not load olympiads." });
  }
});

router.get("/getInfo/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  try {
    const row = await Olympiad.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Olympiad not found." });
    }
    const isAdmin = String(req.user.role).toLowerCase() === "admin";
    if (!isAdmin && (!row.isPublished || !row.isActive)) {
      return res.status(404).json({ message: "Olympiad not found." });
    }
    return res.status(200).json(row.toJSON());
  } catch (error) {
    console.error("olympiad getInfo failed", error);
    return res.status(500).json({ message: "Could not load olympiad." });
  }
});

router.post("/add", requireAdmin, async (req, res) => {
  try {
    const title = String(req.body?.title || "").trim();
    if (!title) {
      return res.status(400).json({ message: "Title is required." });
    }
    let slug = slugify(req.body?.slug || title);
    if (!slug) slug = `olympiad-${Date.now()}`;

    const exists = await Olympiad.findOne({ slug });
    if (exists) {
      return res.status(409).json({ message: "Slug already exists." });
    }

    const row = await Olympiad.create({
      title,
      slug,
      description: String(req.body?.description || ""),
      category: req.body?.category || "general",
      gradeFrom: Number(req.body?.gradeFrom) || 1,
      gradeTo: Number(req.body?.gradeTo) || 12,
      registrationFee: Number(req.body?.registrationFee) || 0,
      examDate: req.body?.examDate || null,
      registrationOpensAt: req.body?.registrationOpensAt || null,
      registrationClosesAt: req.body?.registrationClosesAt || null,
      venue: String(req.body?.venue || ""),
      maxSeats: Number(req.body?.maxSeats) || 0,
      isPublished: req.body?.isPublished !== false,
      isActive: req.body?.isActive !== false,
    });
    return res.status(201).json(row.toJSON());
  } catch (error) {
    console.error("olympiad add failed", error);
    return res.status(500).json({ message: "Could not create olympiad." });
  }
});

router.patch("/update/:id", requireAdmin, async (req, res) => {
  try {
    const row = await Olympiad.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Olympiad not found." });
    }
    const fields = [
      "title",
      "description",
      "category",
      "gradeFrom",
      "gradeTo",
      "registrationFee",
      "examDate",
      "registrationOpensAt",
      "registrationClosesAt",
      "venue",
      "maxSeats",
      "isPublished",
      "isActive",
    ];
    fields.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, key)) {
        row[key] = req.body[key];
      }
    });
    if (req.body?.slug) {
      const nextSlug = slugify(req.body.slug);
      if (nextSlug && nextSlug !== row.slug) {
        const clash = await Olympiad.findOne({ slug: nextSlug, _id: { $ne: row._id } });
        if (clash) {
          return res.status(409).json({ message: "Slug already exists." });
        }
        row.slug = nextSlug;
      }
    }
    await row.save();
    return res.status(200).json(row.toJSON());
  } catch (error) {
    console.error("olympiad update failed", error);
    return res.status(500).json({ message: "Could not update olympiad." });
  }
});

router.delete("/delete", requireAdmin, async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids are required." });
    }
    const result = await Olympiad.deleteMany({ _id: { $in: ids } });
    return res.status(200).json({ message: "Deleted.", deletedCount: result.deletedCount });
  } catch (error) {
    console.error("olympiad delete failed", error);
    return res.status(500).json({ message: "Could not delete olympiads." });
  }
});

module.exports = router;
