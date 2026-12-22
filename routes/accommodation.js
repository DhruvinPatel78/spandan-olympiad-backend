const express = require("express");
const mongoose = require("mongoose");
const Accommodation = require("../models/accommodation");
const Team = require("../models/team");
const Player = require("../models/player");
const Visitor = require("../models/visitor");
const PaidVisitor = require("../models/paidVisitor");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");
const {
  isAdmin,
  canManageAccommodation,
  canAccessVisitors,
} = require("../utils/roles");

const countsByAccommodation = async (Model, ids = [], match = {}) => {
  if (!ids.length) return new Map();
  const rows = await Model.aggregate([
    { $match: { ...match, accommodation: { $in: ids } } },
    { $group: { _id: "$accommodation", count: { $sum: 1 } } },
  ]);
  return new Map(
    rows.map((row) => [String(row._id), Number(row.count) || 0]),
  );
};

// People staying apart from their team: gender-mismatched manager, coach,
// caretakers, and players.
const separateStayCounts = async (ids = [], teamMatch = {}) => {
  if (!ids.length) return new Map();
  const rows = await Team.aggregate([
    ...(Object.keys(teamMatch).length ? [{ $match: teamMatch }] : []),
    {
      $project: {
        stays: {
          $concatArrays: [
            ["$managerAccommodation", "$coachAccommodation"],
            {
              $map: {
                input: { $ifNull: ["$caretakers", []] },
                as: "row",
                in: "$$row.accommodation",
              },
            },
            {
              $map: {
                input: { $ifNull: ["$playerAccommodations", []] },
                as: "row",
                in: "$$row.accommodation",
              },
            },
          ],
        },
      },
    },
    { $unwind: "$stays" },
    { $match: { stays: { $in: ids } } },
    { $group: { _id: "$stays", count: { $sum: 1 } } },
  ]);
  return new Map(
    rows.map((row) => [String(row._id), Number(row.count) || 0]),
  );
};

const router = express.Router();

const PHONE_REGEX = /^(\+\d{1,3}[- ]?)?\d{10}$/;

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const queryList = (value) => {
  const raw = Array.isArray(value) ? value : String(value || "").split(",");
  return [
    ...new Set(raw.map((item) => String(item).trim()).filter(Boolean)),
  ];
};

/**
 * Teams store a region code; visitors store free-text region names. Matches
 * the team and visitor list filters so counts agree with the linked tabs.
 */
const regionMatches = (regions = []) => {
  if (!regions.length) return { team: {}, visitor: {} };
  return {
    team: {
      region: {
        $in: regions.map((value) => new RegExp(`^${escapeRegex(value)}$`, "i")),
      },
    },
    visitor: {
      regionName: {
        $in: regions.map((value) => new RegExp(escapeRegex(value), "i")),
      },
    },
  };
};

const pickFields = (body = {}) => ({
  name: String(body.name || "").trim(),
  address: String(body.address || "").trim(),
  contactPersonName: String(body.contactPersonName || "").trim(),
  contactPersonNumber: String(body.contactPersonNumber || "").trim(),
  mapLocation: String(body.mapLocation || "").trim(),
});

const isWebUrl = (value) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

const validateFields = (fields) => {
  if (!fields.name) {
    return "Accommodation name is required.";
  }
  if (!fields.address) {
    return "Accommodation address is required.";
  }
  if (
    fields.contactPersonNumber &&
    !PHONE_REGEX.test(fields.contactPersonNumber)
  ) {
    return "Enter a valid contact person number.";
  }
  if (
    fields.mapLocation &&
    (fields.mapLocation.length > 2000 || !isWebUrl(fields.mapLocation))
  ) {
    return "Enter a valid map link starting with http:// or https://.";
  }
  return null;
};

router.use(verifyToken());

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canManageAccommodation(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = {};
    applyIdsFilter(filter, req.query.ids);
    if (req.query.q) {
      const q = new RegExp(escapeRegex(String(req.query.q).trim()), "i");
      filter.$or = [
        { name: q },
        { address: q },
        { contactPersonName: q },
        { contactPersonNumber: q },
      ];
    }
    const [total, data] = await Promise.all([
      Object.keys(filter).length
        ? Accommodation.countDocuments(filter)
        : Accommodation.estimatedDocumentCount(),
      Accommodation.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
    ]);
    const accommodationIds = data
      .map((row) => row._id)
      .filter((id) => mongoose.Types.ObjectId.isValid(id));
    const region = regionMatches(queryList(req.query.region));
    const [teamCounts, otherCounts, visitorCounts] = await Promise.all([
      countsByAccommodation(Team, accommodationIds, region.team),
      separateStayCounts(accommodationIds, region.team),
      countsByAccommodation(Visitor, accommodationIds, region.visitor),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map((row) => {
        const id = String(row._id);
        return {
          ...row,
          id,
          teamCount: teamCounts.get(id) || 0,
          otherCount: otherCounts.get(id) || 0,
          visitorCount: visitorCounts.get(id) || 0,
          _id: undefined,
          __v: undefined,
        };
      }),
    });
  } catch (error) {
    console.error("accommodation list failed", error);
    return res.status(500).json({ message: "Could not load accommodations." });
  }
});

router.get("/others/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canManageAccommodation(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ message: "Invalid accommodation id." });
  }
  try {
    const id = new mongoose.Types.ObjectId(req.params.id);
    const teams = await Team.find({
      ...regionMatches(queryList(req.query.region)).team,
      $or: [
        { managerAccommodation: id },
        { coachAccommodation: id },
        { "caretakers.accommodation": id },
        { "playerAccommodations.accommodation": id },
      ],
    })
      .select(
        "teamName region hasAccommodation accommodation accommodationNote managerName managerNumber managerGender managerAccommodation managerAccommodationNote coachName coachNumber coachGender coachAccommodation coachAccommodationNote caretakers playerAccommodations",
      )
      .sort({ teamName: 1 })
      .lean();
    const same = (value) => value && String(value) === String(id);
    const playerIds = teams.flatMap((team) =>
      (team.playerAccommodations || [])
        .filter((entry) => same(entry?.accommodation))
        .map((entry) => entry.player),
    );
    const players = playerIds.length
      ? await Player.find({ _id: { $in: playerIds } })
          .select("firstName lastName mobile gender")
          .lean()
      : [];
    const playersById = new Map(
      players.map((player) => [String(player._id), player]),
    );
    const data = [];
    teams.forEach((team) => {
      const base = {
        teamId: String(team._id),
        teamName: team.teamName || "",
        region: team.region || "",
        teamHasAccommodation: Boolean(team.hasAccommodation),
        teamAccommodation: team.accommodation ? String(team.accommodation) : "",
        teamAccommodationNote: team.accommodationNote || "",
        accommodation: String(id),
      };
      ["manager", "coach"].forEach((role) => {
        if (!same(team[`${role}Accommodation`])) return;
        data.push({
          ...base,
          id: `${base.teamId}:${role}`,
          role,
          name: team[`${role}Name`] || "",
          number: team[`${role}Number`] || "",
          gender: team[`${role}Gender`] || "",
          accommodationNote: team[`${role}AccommodationNote`] || "",
        });
      });
      (team.caretakers || []).forEach((caretaker, index) => {
        if (!same(caretaker?.accommodation)) return;
        data.push({
          ...base,
          id: `${base.teamId}:caretaker:${index}`,
          index,
          role: "caretaker",
          name: caretaker.name || "",
          number: caretaker.number || "",
          gender: caretaker.gender || "",
          accommodationNote: caretaker.accommodationNote || "",
        });
      });
      (team.playerAccommodations || []).forEach((entry) => {
        if (!same(entry?.accommodation)) return;
        const playerId = String(entry.player || "");
        const player = playersById.get(playerId);
        data.push({
          ...base,
          id: `${base.teamId}:player:${playerId}`,
          playerId,
          role: "player",
          name: [player?.firstName, player?.lastName]
            .map((part) => String(part || "").trim())
            .filter(Boolean)
            .join(" "),
          number: player?.mobile || "",
          gender: player?.gender || "",
          accommodationNote: entry.accommodationNote || "",
        });
      });
    });
    return res.status(200).json({ total: data.length, data });
  } catch (error) {
    console.error("accommodation others failed", error);
    return res.status(500).json({ message: "Could not load others." });
  }
});

router.get("/get-all-list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessVisitors(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const data = await Accommodation.find({ active: true })
      .select("name address contactPersonName contactPersonNumber active")
      .sort({ name: 1 })
      .lean();
    return res.status(200).json({
      data: data.map((row) => ({
        id: String(row._id),
        name: row.name,
        address: row.address,
        contactPersonName: row.contactPersonName,
        contactPersonNumber: row.contactPersonNumber,
        active: row.active !== false,
      })),
    });
  } catch (error) {
    console.error("accommodation get-all-list failed", error);
    return res.status(500).json({ message: "Could not load accommodations." });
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

    const created = await Accommodation.create({
      ...fields,
      createdBy: req.user.id,
    });
    await recordActivity({
      req,
      action: "create",
      entityType: "accommodation",
      entity: created,
      next: created,
    });
    return res.status(201).json({
      message: "Accommodation created.",
      data: created,
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res
        .status(409)
        .json({ message: "Accommodation name already exists." });
    }
    console.error("accommodation add failed", error);
    return res.status(500).json({ message: "Could not create accommodation." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const row = await Accommodation.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Accommodation not found." });
    }

    const previous = row.toObject();
    const has = (key) => Object.prototype.hasOwnProperty.call(req.body, key);
    const fields = pickFields({
      name: has("name") ? req.body.name : row.name,
      address: has("address") ? req.body.address : row.address,
      contactPersonName: has("contactPersonName")
        ? req.body.contactPersonName
        : row.contactPersonName,
      contactPersonNumber: has("contactPersonNumber")
        ? req.body.contactPersonNumber
        : row.contactPersonNumber,
      mapLocation: has("mapLocation") ? req.body.mapLocation : row.mapLocation,
    });
    const invalid = validateFields(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    Object.assign(row, fields);
    if (typeof req.body.active === "boolean") {
      row.active = req.body.active;
    }
    await row.save();
    await recordActivity({
      req,
      action: "update",
      entityType: "accommodation",
      previous,
      next: row,
      entity: row,
    });
    return res.status(200).json({
      message: "Accommodation updated.",
      data: row,
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res
        .status(409)
        .json({ message: "Accommodation name already exists." });
    }
    console.error("accommodation update failed", error);
    return res.status(500).json({ message: "Could not update accommodation." });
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
    const rows = await Accommodation.find({ _id: { $in: ids } });
    const result = await Accommodation.deleteMany({ _id: { $in: ids } });
    await Team.updateMany(
      { accommodation: { $in: ids } },
      {
        $set: {
          hasAccommodation: false,
          accommodation: null,
          accommodationNote: "",
        },
      },
    );
    await Visitor.updateMany(
      { accommodation: { $in: ids } },
      {
        $set: {
          hasAccommodation: false,
          accommodation: null,
          accommodationNote: "",
        },
      },
    );
    await PaidVisitor.updateMany(
      { accommodation: { $in: ids } },
      {
        $set: {
          hasAccommodation: false,
          accommodation: null,
          accommodationNote: "",
        },
      },
    );
    await recordActivityMany(req, "delete", "accommodation", rows);
    return res.status(200).json({
      message: "Accommodations deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("accommodation delete failed", error);
    return res.status(500).json({ message: "Could not delete accommodations." });
  }
});

module.exports = router;
