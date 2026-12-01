const express = require("express");
const Team = require("../models/team");
const { verifyToken, errorCheck } = require("../utils/auth");
const { resolveFileUrl } = require("../utils/r2");

const router = express.Router();

const isStaff = (role) => {
  const r = String(role || "").toLowerCase();
  return r === "admin" || r === "manager";
};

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

const withFreshFileUrls = (team) => {
  const data = typeof team?.toJSON === "function" ? team.toJSON() : { ...team };
  if (data.photo?.awsId) {
    data.photo = {
      ...data.photo,
      url: resolveFileUrl(data.photo.awsId) || data.photo.url || "",
    };
  }
  return data;
};

const normalizePlayers = (body = {}) => {
  if (Array.isArray(body.players)) {
    return body.players.map((name) => String(name || "").trim()).filter(Boolean);
  }
  if (typeof body.playersText === "string") {
    return body.playersText
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
  }
  return [];
};

const pickTeamFields = (body = {}) => ({
  teamName: String(body.teamName || "").trim(),
  sponsor: String(body.sponsor || "").trim(),
  region: String(body.region || "").trim(),
  council: String(body.council || "").trim(),
  captain: String(body.captain || "").trim(),
  viceCaptain: String(body.viceCaptain || "").trim(),
  contactPersonName: String(body.contactPersonName || "").trim(),
  contactPersonNumber: String(body.contactPersonNumber || "").trim(),
  players: normalizePlayers(body),
  photo: normalizeFileRef(body.photo),
});

const validateTeam = (fields) => {
  if (
    !fields.teamName ||
    !fields.sponsor ||
    !fields.region ||
    !fields.council ||
    !fields.captain ||
    !fields.viceCaptain ||
    !fields.contactPersonName ||
    !fields.contactPersonNumber
  ) {
    return "All required team fields must be provided.";
  }
  if (!/^(\+\d{1,3}[- ]?)?\d{10}$/.test(fields.contactPersonNumber)) {
    return "Enter a valid contact person number.";
  }
  if (!fields.players.length) {
    return "Add at least one player.";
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
        { teamName: new RegExp(q, "i") },
        { sponsor: new RegExp(q, "i") },
        { region: new RegExp(q, "i") },
        { council: new RegExp(q, "i") },
        { captain: new RegExp(q, "i") },
        { viceCaptain: new RegExp(q, "i") },
        { contactPersonName: new RegExp(q, "i") },
      ];
    }
    const [total, data] = await Promise.all([
      Team.countDocuments(filter),
      Team.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map((row) => withFreshFileUrls(row)),
    });
  } catch (error) {
    console.error("team list failed", error);
    return res.status(500).json({ message: "Could not load teams." });
  }
});

router.get("/get-all-list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const data = await Team.find({ active: { $ne: false } }).sort({ teamName: 1 });
    return res.status(200).json(data.map((row) => withFreshFileUrls(row)));
  } catch (error) {
    console.error("team get-all-list failed", error);
    return res.status(500).json({ message: "Could not load teams." });
  }
});

router.get("/getInfo/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const row = await Team.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Team not found." });
    }
    return res.status(200).json(withFreshFileUrls(row));
  } catch (error) {
    console.error("team getInfo failed", error);
    return res.status(500).json({ message: "Could not load team." });
  }
});

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const fields = pickTeamFields(req.body);
    const invalid = validateTeam(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    const row = await Team.create({
      ...fields,
      createdBy: req.user.id,
    });
    return res.status(201).json({
      message: "Team created.",
      data: withFreshFileUrls(row),
    });
  } catch (error) {
    console.error("team add failed", error);
    return res.status(500).json({ message: "Could not create team." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (String(req.user.role).toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const row = await Team.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Team not found." });
    }

    const merged = {
      ...row.toObject(),
      ...req.body,
      players: req.body.players || req.body.playersText ? normalizePlayers(req.body) : row.players,
      photo: Object.prototype.hasOwnProperty.call(req.body, "photo")
        ? req.body.photo
        : row.photo,
    };
    const fields = pickTeamFields(merged);
    const invalid = validateTeam(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    Object.assign(row, fields);
    if (typeof req.body.active === "boolean") {
      row.active = req.body.active;
    }
    await row.save();
    return res.status(200).json({
      message: "Team updated.",
      data: withFreshFileUrls(row),
    });
  } catch (error) {
    console.error("team update failed", error);
    return res.status(500).json({ message: "Could not update team." });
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
    const result = await Team.deleteMany({ _id: { $in: ids } });
    return res.status(200).json({
      message: "Teams deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("team delete failed", error);
    return res.status(500).json({ message: "Could not delete teams." });
  }
});

module.exports = router;
