const express = require("express");
const mongoose = require("mongoose");
const Player = require("../models/player");
const Team = require("../models/team");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const { resolveFileUrl } = require("../utils/r2");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");

const router = express.Router();

const isStaff = (role) => {
  const r = String(role || "").toLowerCase();
  return r === "admin" || r === "manager";
};

const withFreshFileUrls = (player) => {
  const data =
    typeof player?.toJSON === "function"
      ? player.toJSON()
      : { ...player, id: String(player?._id || player?.id || "") };
  if (data._id) delete data._id;
  if (data.__v !== undefined) delete data.__v;
  if (data.photo?.awsId) {
    data.photo = {
      ...data.photo,
      url: resolveFileUrl(data.photo.awsId) || data.photo.url || "",
    };
  }
  if (data.photoHd?.awsId) {
    data.photoHd = {
      ...data.photoHd,
      url: resolveFileUrl(data.photoHd.awsId) || data.photoHd.url || "",
    };
  }
  if (data.aadharCard?.awsId) {
    data.aadharCard = {
      ...data.aadharCard,
      url: resolveFileUrl(data.aadharCard.awsId) || data.aadharCard.url || "",
    };
  }
  return data;
};

const T_SHIRT_SIZES = Player.T_SHIRT_SIZES;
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
  const middleName = String(body.middleName || "").trim();
  const lastName = String(body.lastName || "").trim();
  const mobile = String(body.mobile || "").trim();
  const dateOfBirth = String(body.dateOfBirth || "").trim();
  const familyId = String(body.familyId || "").trim();
  const yskNo = String(body.yskNo || "").trim();
  const remarks = String(body.remarks || "").trim();
  const tShirtSize = String(body.tShirtSize || "M").trim().toUpperCase();
  const rawCount = Number(body.tShirtQuantity);
  const tShirtQuantity =
    Number.isFinite(rawCount) && rawCount >= 1 ? Math.floor(rawCount) : 1;
  const gender = String(body.gender || "").trim().toLowerCase();
  const region = String(body.region || "").trim();
  const council = String(body.council || "").trim();

  const photo = normalizeFileRef(body.photo);
  const photoHd =
    photo.awsId || photo.url
      ? normalizeFileRef(body.photoHd)
      : { url: "", name: "", awsId: "" };

  return {
    firstName,
    middleName,
    lastName,
    mobile,
    dateOfBirth,
    familyId,
    yskNo,
    remarks,
    tShirtSize,
    tShirtQuantity,
    gender,
    region,
    council,
    photo,
    photoHd,
    aadharCard: normalizeFileRef(body.aadharCard),
  };
};

const DIGITS_ONLY = /^\d+$/;

const validatePlayer = (fields) => {
  if (
    !fields.firstName ||
    !fields.lastName ||
    !fields.mobile ||
    !fields.dateOfBirth ||
    !fields.familyId ||
    !fields.gender ||
    !fields.region ||
    !fields.council
  ) {
    return "All required player fields must be provided.";
  }
  if (!/^(\+\d{1,3}[- ]?)?\d{10}$/.test(fields.mobile)) {
    return "Enter a valid mobile number.";
  }
  if (!DIGITS_ONLY.test(fields.familyId)) {
    return "Family ID must contain numbers only.";
  }
  if (!T_SHIRT_SIZES.includes(fields.tShirtSize)) {
    return "Invalid t-shirt size.";
  }
  if (
    !Number.isFinite(fields.tShirtQuantity) ||
    fields.tShirtQuantity < 1 ||
    !Number.isInteger(fields.tShirtQuantity)
  ) {
    return "Number of t-shirts must be at least 1.";
  }
  if (!GENDERS.includes(fields.gender)) {
    return "Invalid gender.";
  }
  return null;
};

const findUniqueConflict = async (fields, excludeId = null) => {
  if (!fields.yskNo) return null;
  const filter = { yskNo: fields.yskNo };
  if (excludeId) {
    filter._id = { $ne: excludeId };
  }
  const existing = await Player.findOne(filter).select("yskNo").lean();
  if (!existing) return null;
  return "YSK number already exists.";
};

const duplicateKeyMessage = (error) => {
  const key = Object.keys(error?.keyPattern || {})[0];
  if (key === "yskNo") return "YSK number already exists.";
  return "A player with these details already exists.";
};

router.use(verifyToken());

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const queryList = (value) => {
  const raw = Array.isArray(value) ? value : String(value || "").split(",");
  return [
    ...new Set(raw.map((item) => String(item).trim()).filter(Boolean)),
  ];
};

const matchAny = (values) => ({
  $in: values.map((value) => new RegExp(`^${escapeRegex(value)}$`, "i")),
});

router.get("/check-ysk", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const yskNo = String(req.query.yskNo || "").trim();
    if (!yskNo) {
      return res.status(200).json({ available: true });
    }
    const excludeId = mongoose.Types.ObjectId.isValid(req.query.excludeId)
      ? req.query.excludeId
      : null;
    const conflict = await findUniqueConflict({ yskNo }, excludeId);
    return res.status(200).json({
      available: !conflict,
      message: conflict || "",
    });
  } catch (error) {
    console.error("player check-ysk failed", error);
    return res.status(500).json({ message: "Could not check YSK number." });
  }
});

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
    applyIdsFilter(filter, req.query.ids);
    const regions = queryList(req.query.region);
    const councils = queryList(req.query.council);
    const genders = queryList(req.query.gender);
    const tShirtSizes = queryList(req.query.tShirtSize);
    if (regions.length) filter.region = matchAny(regions);
    if (councils.length) filter.council = matchAny(councils);
    if (genders.length) filter.gender = matchAny(genders);
    if (tShirtSizes.length) filter.tShirtSize = matchAny(tShirtSizes);
    if (req.query.q) {
      const q = escapeRegex(String(req.query.q).trim());
      filter.$or = [
        { firstName: new RegExp(q, "i") },
        { middleName: new RegExp(q, "i") },
        { lastName: new RegExp(q, "i") },
        { mobile: new RegExp(q, "i") },
        { familyId: new RegExp(q, "i") },
        { yskNo: new RegExp(q, "i") },
        { region: new RegExp(q, "i") },
        { council: new RegExp(q, "i") },
      ];
    }
    const includeAadhaar =
      String(req?.query?.includeAadhaar || "") === "1" ||
      String(req?.query?.includeAadhaar || "").toLowerCase() === "true";
    const playerQuery = Player.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    // List payloads skip aadhaar. Detail and edit pass includeAadhaar=1.
    if (!includeAadhaar) playerQuery.select("-aadharCard");
    const [total, data] = await Promise.all([
      Object.keys(filter).length
        ? Player.countDocuments(filter)
        : Player.estimatedDocumentCount(),
      playerQuery,
    ]);
    const players = data.map((row) => withFreshFileUrls(row));
    const playerIds = data.map((row) => row._id);
    const teamsByPlayer = new Map();
    if (playerIds.length) {
      const teams = await Team.find({
        players: { $in: playerIds },
        active: { $ne: false },
      })
        .select("teamName teamType region photo players sport")
        .populate("sport", "sportName")
        .lean();
      for (const team of teams) {
        const photo = team?.photo || {};
        const summary = {
          id: String(team?._id),
          teamName: team?.teamName || "",
          teamType: team?.teamType || "",
          region: team?.region || "",
          sportName: team?.sport?.sportName || "",
          photo: photo.awsId
            ? {
                ...photo,
                url: resolveFileUrl(photo.awsId) || photo.url || "",
              }
            : photo,
        };
        for (const playerId of team?.players || []) {
          const key = String(playerId);
          if (!teamsByPlayer.has(key)) teamsByPlayer.set(key, []);
          teamsByPlayer.get(key).push(summary);
        }
      }
    }
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: players.map((player) => ({
        ...player,
        teams: teamsByPlayer.get(String(player.id)) || [],
      })),
    });
  } catch (error) {
    console.error("player list failed", error);
    return res.status(500).json({ message: "Could not load players." });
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

    const conflict = await findUniqueConflict(fields);
    if (conflict) {
      return res.status(409).json({ message: conflict });
    }

    const row = await Player.create({
      ...fields,
      createdBy: req.user.id,
    });
    await recordActivity({
      req,
      action: "create",
      entityType: "player",
      entity: row,
      next: row,
    });
    return res.status(201).json({
      message: "Player created.",
      data: withFreshFileUrls(row),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: duplicateKeyMessage(error) });
    }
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

    const previous = row.toObject();
    const fields = pickPlayerFields({ ...previous, ...req.body });
    const invalid = validatePlayer(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    const conflict = await findUniqueConflict(fields, row._id);
    if (conflict) {
      return res.status(409).json({ message: conflict });
    }

    Object.assign(row, fields);
    if (typeof req.body.active === "boolean") {
      row.active = req.body.active;
    }
    await row.save();
    await recordActivity({
      req,
      action: "update",
      entityType: "player",
      previous,
      next: row,
      entity: row,
    });
    return res.status(200).json({
      message: "Player updated.",
      data: withFreshFileUrls(row),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: duplicateKeyMessage(error) });
    }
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
    const rows = await Player.find({ _id: { $in: ids } });
    const result = await Player.deleteMany({ _id: { $in: ids } });
    if (rows.length) {
      const playerIds = rows.map((row) => row._id);
      await Team.updateMany(
          { players: { $in: playerIds } },
          { $pull: { players: { $in: playerIds } } },
      );
    }
    await recordActivityMany(req, "delete", "player", rows);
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
