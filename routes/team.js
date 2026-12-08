const express = require("express");
const mongoose = require("mongoose");
const Team = require("../models/team");
const Sport = require("../models/sport");
const Accommodation = require("../models/accommodation");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const { resolveFileUrl } = require("../utils/r2");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");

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

const withFreshPlayerUrls = (player) => {
  if (!player) return player;
  const data =
    typeof player.toJSON === "function"
      ? player.toJSON()
      : { ...player, id: String(player._id || player.id || "") };
  if (data.photo?.awsId) {
    data.photo = {
      ...data.photo,
      url: resolveFileUrl(data.photo.awsId) || data.photo.url || "",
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

const playerDisplayName = (player) => {
  if (!player || typeof player !== "object") return String(player || "");
  return (
    `${player.firstName || ""} ${player.lastName || ""}`.trim() ||
    player.yskNo ||
    "Player"
  );
};

const sortPlayersByRole = (players = [], captain = "", viceCaptain = "") => {
  const capTarget = String(captain || "").trim().toLowerCase();
  const vcTarget = String(viceCaptain || "").trim().toLowerCase();
  if (!capTarget && !vcTarget) return players;

  const rankOf = (player) => {
    if (!player || typeof player !== "object") return 2;
    const name = playerDisplayName(player).toLowerCase();
    if (capTarget && name === capTarget) return 0;
    if (vcTarget && name === vcTarget) return 1;
    return 2;
  };

  return players
    .map((player, index) => ({ player, index, rank: rankOf(player) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.player);
};

const withFreshFileUrls = (team) => {
  const data =
    typeof team?.toJSON === "function"
      ? team.toJSON()
      : { ...team, id: String(team?._id || team?.id || "") };
  if (data._id) delete data._id;
  if (data.__v !== undefined) delete data.__v;
  if (data.sport && typeof data.sport === "object" && data.sport._id && !data.sport.id) {
    data.sport = { ...data.sport, id: String(data.sport._id) };
  }
  if (
    data.accommodation &&
    typeof data.accommodation === "object" &&
    data.accommodation._id &&
    !data.accommodation.id
  ) {
    data.accommodation = {
      ...data.accommodation,
      id: String(data.accommodation._id),
    };
  }
  if (data.photo?.awsId) {
    data.photo = {
      ...data.photo,
      url: resolveFileUrl(data.photo.awsId) || data.photo.url || "",
    };
  }
  if (Array.isArray(data.players)) {
    const mapped = data.players.map((player) => {
      if (player && typeof player === "object" && (player.firstName || player._id || player.id)) {
        return withFreshPlayerUrls(player);
      }
      return player;
    });
    data.players = sortPlayersByRole(mapped, data.captain, data.viceCaptain);
  }
  return data;
};

const normalizePlayers = (body = {}) => {
  const source = Array.isArray(body.players)
    ? body.players
    : typeof body.playersText === "string"
      ? body.playersText.split(",")
      : [];

  return [
    ...new Set(
      source
        .map((item) => {
          if (item && typeof item === "object") {
            return String(item.id || item._id || "").trim();
          }
          return String(item || "").trim();
        })
        .filter((id) => mongoose.Types.ObjectId.isValid(id)),
    ),
  ];
};

const toObjectId = (value) => {
  if (!value) return null;
  if (value && typeof value === "object") {
    const id = String(value.id || value._id || "").trim();
    return mongoose.Types.ObjectId.isValid(id) ? id : null;
  }
  const id = String(value || "").trim();
  return mongoose.Types.ObjectId.isValid(id) ? id : null;
};

const TEAM_TYPES = new Set(["male", "female", "mixed"]);

const toBoolean = (value) => value === true || value === "true";

const pickTeamFields = (body = {}) => {
  const hasAccommodation = toBoolean(body.hasAccommodation);
  return {
    ...pickBaseTeamFields(body),
    hasAccommodation,
    accommodation: hasAccommodation ? toObjectId(body.accommodation) : null,
    accommodationNote: hasAccommodation
      ? String(body.accommodationNote || "").trim()
      : "",
  };
};

const pickBaseTeamFields = (body = {}) => ({
  teamName: String(body.teamName || "").trim(),
  teamType: String(body.teamType || "")
    .trim()
    .toLowerCase(),
  sport: toObjectId(body.sport),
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

const validateTeam = async (fields) => {
  if (
    !fields.teamName ||
    !fields.teamType ||
    !fields.sport ||
    !fields.region ||
    !fields.council ||
    !fields.captain ||
    !fields.contactPersonName ||
    !fields.contactPersonNumber
  ) {
    return "All required team fields must be provided.";
  }
  if (!TEAM_TYPES.has(fields.teamType)) {
    return "Team type must be Male, Female, or Mixed.";
  }
  const sport = await Sport.findById(fields.sport).select("sportName active");
  if (!sport || sport.active === false) {
    return "Selected sport was not found.";
  }
  if (!/^(\+\d{1,3}[- ]?)?\d{10}$/.test(fields.contactPersonNumber)) {
    return "Enter a valid contact person number.";
  }
  if (fields.hasAccommodation) {
    if (!fields.accommodation) {
      return "Select an accommodation.";
    }
    const accommodation = await Accommodation.findById(
      fields.accommodation,
    ).select("active");
    if (!accommodation || accommodation.active === false) {
      return "Selected accommodation was not found.";
    }
  }
  if (!fields.players.length) {
    return "Add at least one player.";
  }
  return null;
};

const populateTeamMeta = (query) =>
  query
    .populate({
      path: "sport",
      select: "sportName active",
    })
    .populate({
      path: "accommodation",
      select: "name address contactPersonName contactPersonNumber active",
    });

const populatePlayers = (query) =>
  populateTeamMeta(query).populate({
    path: "players",
    select:
      "firstName lastName mobile dateOfBirth familyId yskNo tShirtSize gender region council photo aadharCard active",
  });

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
    const teamTypes = queryList(req.query.teamType);
    const sportIds = queryList(req.query.sport).filter((id) =>
      mongoose.Types.ObjectId.isValid(id),
    );
    if (regions.length) filter.region = matchAny(regions);
    if (councils.length) filter.council = matchAny(councils);
    if (teamTypes.length) filter.teamType = matchAny(teamTypes);
    if (sportIds.length) filter.sport = { $in: sportIds };
    if (req.query.q) {
      const q = escapeRegex(String(req.query.q).trim());
      const matchingSports = await Sport.find({
        sportName: new RegExp(q, "i"),
      })
        .select("_id")
        .lean();
      filter.$or = [
        { teamName: new RegExp(q, "i") },
        { teamType: new RegExp(q, "i") },
        { sponsor: new RegExp(q, "i") },
        { region: new RegExp(q, "i") },
        { council: new RegExp(q, "i") },
        { captain: new RegExp(q, "i") },
        { viceCaptain: new RegExp(q, "i") },
        { contactPersonName: new RegExp(q, "i") },
        ...(matchingSports.length
          ? [{ sport: { $in: matchingSports.map((s) => s._id) } }]
          : []),
      ];
    }
    // List UI only needs player count; export / detail pass includePlayers=1.
    const includePlayers =
      String(req.query.includePlayers || "") === "1" ||
      String(req.query.includePlayers || "").toLowerCase() === "true";
    const findQuery = Team.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    const [total, data] = await Promise.all([
      Object.keys(filter).length
        ? Team.countDocuments(filter)
        : Team.estimatedDocumentCount(),
      includePlayers ? populatePlayers(findQuery) : populateTeamMeta(findQuery),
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
    // Picker/options only — never hydrate every team's full player roster.
    const data = await Team.find({ active: { $ne: false } })
      .select("teamName teamType region")
      .sort({ teamName: 1 })
      .lean();
    return res.status(200).json(
      data.map((row) => ({
        id: String(row._id),
        teamName: row.teamName,
        teamType: row.teamType,
        region: row.region,
      })),
    );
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
    const row = await populatePlayers(Team.findById(req.params.id));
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
    const invalid = await validateTeam(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    const created = await Team.create({
      ...fields,
      createdBy: req.user.id,
    });
    const row = await populatePlayers(Team.findById(created._id));
    await recordActivity({
      req,
      action: "create",
      entityType: "team",
      entity: row,
      next: row,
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

    const previous = row.toObject();
    const merged = {
      ...previous,
      ...req.body,
      players:
        req.body.players || req.body.playersText
          ? normalizePlayers(req.body)
          : row.players,
      sport: Object.prototype.hasOwnProperty.call(req.body, "sport")
        ? req.body.sport
        : row.sport,
      accommodation: Object.prototype.hasOwnProperty.call(
        req.body,
        "accommodation",
      )
        ? req.body.accommodation
        : row.accommodation,
      photo: Object.prototype.hasOwnProperty.call(req.body, "photo")
        ? req.body.photo
        : row.photo,
    };
    const fields = pickTeamFields(merged);
    const invalid = await validateTeam(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    Object.assign(row, fields);
    if (typeof req.body.active === "boolean") {
      row.active = req.body.active;
    }
    await row.save();
    const populated = await populatePlayers(Team.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "team",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: "Team updated.",
      data: withFreshFileUrls(populated),
    });
  } catch (error) {
    console.error("team update failed", error);
    return res.status(500).json({ message: "Could not update team." });
  }
});

// Assign (or clear) a team's accommodation. Allowed for admins and managers,
// and only touches the accommodation fields.
router.patch("/accommodation/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const row = await Team.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Team not found." });
    }

    const accommodationId = toObjectId(req.body?.accommodation);
    const note = String(req.body?.accommodationNote || "").trim();

    const previous = row.toObject();
    if (accommodationId) {
      const accommodation = await Accommodation.findById(accommodationId);
      if (!accommodation || accommodation.active === false) {
        return res
          .status(400)
          .json({ message: "Selected accommodation was not found." });
      }
      row.hasAccommodation = true;
      row.accommodation = accommodationId;
      row.accommodationNote = note;
    } else {
      row.hasAccommodation = false;
      row.accommodation = null;
      row.accommodationNote = "";
    }
    await row.save();

    const populated = await populatePlayers(Team.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "team",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: accommodationId ? "Accommodation assigned." : "Accommodation removed.",
      data: withFreshFileUrls(populated),
    });
  } catch (error) {
    console.error("team accommodation failed", error);
    return res.status(500).json({ message: "Could not update accommodation." });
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
    const rows = await Team.find({ _id: { $in: ids } });
    const result = await Team.deleteMany({ _id: { $in: ids } });
    await recordActivityMany(req, "delete", "team", rows);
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
