const express = require("express");
const mongoose = require("mongoose");
const Event = require("../models/event");
const Sport = require("../models/sport");
const Team = require("../models/team");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const { resolveFileUrl } = require("../utils/r2");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");
const {
  canViewEvents,
  canManageEvents,
  canRunEvents,
} = require("../utils/roles");

const router = express.Router();

const EVENT_TYPES = new Set(["male", "female", "mixed"]);

const toObjectId = (value) => {
  if (!value) return null;
  if (value && typeof value === "object") {
    const id = String(value.id || value._id || "").trim();
    return mongoose.Types.ObjectId.isValid(id) ? id : null;
  }
  const id = String(value || "").trim();
  return mongoose.Types.ObjectId.isValid(id) ? id : null;
};

const withFreshTeamUrls = (team) => {
  if (!team || typeof team !== "object") return team;
  const data =
    typeof team.toJSON === "function"
      ? team.toJSON()
      : { ...team, id: String(team._id || team.id || "") };
  if (data.photo?.awsId) {
    data.photo = {
      ...data.photo,
      url: resolveFileUrl(data.photo.awsId) || data.photo.url || "",
    };
  }
  return data;
};

const withFreshEvent = (event) => {
  const data =
    typeof event?.toJSON === "function"
      ? event.toJSON()
      : { ...event, id: String(event?._id || event?.id || "") };
  if (data._id) delete data._id;
  if (data.__v !== undefined) delete data.__v;
  if (data.sport && typeof data.sport === "object" && data.sport._id && !data.sport.id) {
    data.sport = { ...data.sport, id: String(data.sport._id) };
  }
  if (data.team1 && typeof data.team1 === "object") {
    data.team1 = withFreshTeamUrls(data.team1);
  }
  if (data.team2 && typeof data.team2 === "object") {
    data.team2 = withFreshTeamUrls(data.team2);
  }
  if (data.winningTeam && typeof data.winningTeam === "object") {
    data.winningTeam = withFreshTeamUrls(data.winningTeam);
  }
  return data;
};

const populateEvent = (query) =>
  query
    .populate({
      path: "team1",
      select: "teamName teamType region council photo captain",
    })
    .populate({
      path: "team2",
      select: "teamName teamType region council photo captain",
    })
    .populate({
      path: "winningTeam",
      select: "teamName teamType region council photo captain",
    })
    .populate({
      path: "sport",
      select: "sportName grounds active",
    });

const pickEventFields = (body = {}) => ({
  eventName: String(body.eventName || "").trim(),
  eventStartDateTime: body.eventStartDateTime
    ? new Date(body.eventStartDateTime)
    : null,
  team1: toObjectId(body.team1),
  team2: toObjectId(body.team2),
  eventType: String(body.eventType || "")
    .trim()
    .toLowerCase(),
  sport: toObjectId(body.sport || body.eventCategory),
  eventGround: String(body.eventGround || "").trim(),
  isTeam1CheckedIn: Boolean(body.isTeam1CheckedIn),
  isTeam2CheckedIn: Boolean(body.isTeam2CheckedIn),
  eventStarted: Boolean(body.eventStarted),
  winningTeam: toObjectId(body.winningTeam),
  eventEnd: Boolean(body.eventEnd),
});

const validateEvent = async (fields) => {
  if (
    !fields.eventName ||
    !fields.eventStartDateTime ||
    Number.isNaN(fields.eventStartDateTime.getTime()) ||
    !fields.team1 ||
    !fields.team2 ||
    !fields.eventType ||
    !fields.sport ||
    !fields.eventGround
  ) {
    return "All required event fields must be provided.";
  }
  if (!EVENT_TYPES.has(fields.eventType)) {
    return "Event type must be Male, Female, or Mixed.";
  }
  if (String(fields.team1) === String(fields.team2)) {
    return "Team 1 and Team 2 must be different.";
  }

  const [team1, team2, sport] = await Promise.all([
    Team.findById(fields.team1).select("teamName teamType"),
    Team.findById(fields.team2).select("teamName teamType"),
    Sport.findById(fields.sport).select(
      "sportName grounds active",
    ),
  ]);

  if (!team1 || !team2) {
    return "Selected teams were not found.";
  }
  if (!sport || sport.active === false) {
    return "Selected sport was not found.";
  }

  const grounds = Array.isArray(sport.grounds) ? sport.grounds : [];
  const groundMatch = grounds.some(
    (ground) =>
      String(ground || "").trim().toLowerCase() ===
      fields.eventGround.toLowerCase(),
  );
  if (!groundMatch) {
    return "Event ground must belong to the selected sport.";
  }

  if (fields.winningTeam) {
    const winner = String(fields.winningTeam);
    if (
      winner !== String(fields.team1) &&
      winner !== String(fields.team2)
    ) {
      return "Winning team must be Team 1 or Team 2.";
    }
  } else if (fields.eventEnd) {
    return "Select a winning team before ending the event.";
  }

  return null;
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

const statusClauses = (statuses) => {
  const clauses = [];
  if (statuses.includes("scheduled")) {
    clauses.push({ eventStarted: { $ne: true }, eventEnd: { $ne: true } });
  }
  if (statuses.includes("started")) {
    clauses.push({ eventStarted: true, eventEnd: { $ne: true } });
  }
  if (statuses.includes("ended")) {
    clauses.push({ eventEnd: true });
  }
  return clauses;
};

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canViewEvents(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = {};
    applyIdsFilter(filter, req.query.ids);
    const eventTypes = queryList(req.query.eventType).map((value) =>
      value.toLowerCase(),
    );
    const sportIds = queryList(req.query.sport || req.query.eventCategory).filter(
      (id) => mongoose.Types.ObjectId.isValid(id),
    );
    const grounds = queryList(req.query.ground || req.query.eventGround);
    const statuses = queryList(req.query.status).map((value) => value.toLowerCase());
    const teamIds = queryList(req.query.team).filter((id) =>
      mongoose.Types.ObjectId.isValid(id),
    );
    if (eventTypes.length) filter.eventType = matchAny(eventTypes);
    if (sportIds.length) filter.sport = { $in: sportIds };
    if (grounds.length) filter.eventGround = matchAny(grounds);
    const statusMatch = statusClauses(statuses);
    const andClauses = [];
    if (req.query.q) {
      const q = escapeRegex(String(req.query.q).trim());
      andClauses.push({
        $or: [
          { eventName: new RegExp(q, "i") },
          { eventGround: new RegExp(q, "i") },
          { eventType: new RegExp(q, "i") },
        ],
      });
    }
    if (teamIds.length) {
      andClauses.push({
        $or: [{ team1: { $in: teamIds } }, { team2: { $in: teamIds } }],
      });
    }
    if (statusMatch.length === 1) {
      Object.assign(filter, statusMatch[0]);
    } else if (statusMatch.length > 1) {
      andClauses.push({ $or: statusMatch });
    }
    if (andClauses.length) filter.$and = andClauses;

    const [total, data] = await Promise.all([
      Object.keys(filter).length
        ? Event.countDocuments(filter)
        : Event.estimatedDocumentCount(),
      populateEvent(
        // Earliest first; _id keeps the order stable for events at the same time.
        Event.find(filter)
          .sort({ eventStartDateTime: 1, _id: 1 })
          .skip(skip)
          .limit(limit)
          .lean(),
      ),
    ]);

    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map(withFreshEvent),
    });
  } catch (error) {
    console.error("event list failed", error);
    return res.status(500).json({ message: "Could not load events." });
  }
});

router.get("/getInfo/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canViewEvents(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const row = await populateEvent(Event.findById(req.params.id));
    if (!row) {
      return res.status(404).json({ message: "Event not found." });
    }
    return res.status(200).json(withFreshEvent(row));
  } catch (error) {
    console.error("event getInfo failed", error);
    return res.status(500).json({ message: "Could not load event." });
  }
});

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canManageEvents(req.user.role)) {
    return res.status(403).json({ message: "Admin or sports access required." });
  }
  try {
    const fields = pickEventFields(req.body);
    const invalid = await validateEvent(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    const created = await Event.create({
      ...fields,
      createdBy: req.user.id,
    });
    const row = await populateEvent(Event.findById(created._id));
    await recordActivity({
      req,
      action: "create",
      entityType: "event",
      entity: row,
      next: row,
    });
    return res.status(201).json({
      message: "Event created.",
      data: withFreshEvent(row),
    });
  } catch (error) {
    console.error("event add failed", error);
    return res.status(500).json({ message: "Could not create event." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canManageEvents(req.user.role)) {
    return res.status(403).json({ message: "Admin or sports access required." });
  }
  try {
    const row = await Event.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Event not found." });
    }

    const previous = row.toObject();
    const merged = {
      ...previous,
      ...req.body,
      winningTeam: Object.prototype.hasOwnProperty.call(req.body, "winningTeam")
        ? req.body.winningTeam
        : row.winningTeam,
    };
    const fields = pickEventFields(merged);
    const invalid = await validateEvent(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    Object.assign(row, fields);
    if (typeof req.body.active === "boolean") {
      row.active = req.body.active;
    }
    await row.save();
    const populated = await populateEvent(Event.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "event",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: "Event updated.",
      data: withFreshEvent(populated),
    });
  } catch (error) {
    console.error("event update failed", error);
    return res.status(500).json({ message: "Could not update event." });
  }
});

router.patch("/check-in/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canRunEvents(req.user.role)) {
    return res.status(403).json({ message: "Admin, manager, or sports access required." });
  }
  try {
    const row = await Event.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Event not found." });
    }

    if (row.eventStarted || row.eventEnd) {
      return res.status(400).json({
        message: "Check-in is locked once the event has started.",
      });
    }

    const previous = row.toObject();
    const admin = canManageEvents(req.user.role);
    const hasTeam1 = Object.prototype.hasOwnProperty.call(
      req.body || {},
      "checkInTeam1",
    );
    const hasTeam2 = Object.prototype.hasOwnProperty.call(
      req.body || {},
      "checkInTeam2",
    );

    if (!hasTeam1 && !hasTeam2) {
      return res
        .status(400)
        .json({ message: "Select at least one team to update check-in." });
    }

    if (admin) {
      if (hasTeam1) row.isTeam1CheckedIn = Boolean(req.body.checkInTeam1);
      if (hasTeam2) row.isTeam2CheckedIn = Boolean(req.body.checkInTeam2);
    } else {
      const checkInTeam1 = Boolean(req.body?.checkInTeam1);
      const checkInTeam2 = Boolean(req.body?.checkInTeam2);

      if (
        (hasTeam1 && !checkInTeam1 && row.isTeam1CheckedIn) ||
        (hasTeam2 && !checkInTeam2 && row.isTeam2CheckedIn)
      ) {
        return res.status(403).json({
          message: "Manager cannot undo team check-in. Ask an admin.",
        });
      }

      if (!checkInTeam1 && !checkInTeam2) {
        return res
          .status(400)
          .json({ message: "Select at least one team to check in." });
      }

      if (checkInTeam1) {
        if (row.isTeam1CheckedIn) {
          return res
            .status(400)
            .json({ message: "Team 1 is already checked in." });
        }
        row.isTeam1CheckedIn = true;
      }
      if (checkInTeam2) {
        if (row.isTeam2CheckedIn) {
          return res
            .status(400)
            .json({ message: "Team 2 is already checked in." });
        }
        row.isTeam2CheckedIn = true;
      }
    }

    await row.save();

    const populated = await populateEvent(Event.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "event",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: "Team check-in updated.",
      data: withFreshEvent(populated),
    });
  } catch (error) {
    console.error("event check-in failed", error);
    return res.status(500).json({ message: "Could not check in teams." });
  }
});

// Start an event. Both teams must be checked in first.
router.patch("/start/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canRunEvents(req.user.role)) {
    return res.status(403).json({ message: "Admin, manager, or sports access required." });
  }
  try {
    const row = await Event.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Event not found." });
    }
    if (row.eventEnd) {
      return res.status(400).json({ message: "This event has already ended." });
    }
    if (row.eventStarted) {
      return res.status(400).json({ message: "This event has already started." });
    }
    if (!row.isTeam1CheckedIn || !row.isTeam2CheckedIn) {
      return res
        .status(400)
        .json({ message: "Both teams must be checked in to start the event." });
    }

    const previous = row.toObject();
    row.eventStarted = true;
    await row.save();

    const populated = await populateEvent(Event.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "event",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: "Event started.",
      data: withFreshEvent(populated),
    });
  } catch (error) {
    console.error("event start failed", error);
    return res.status(500).json({ message: "Could not start event." });
  }
});

// End a started event and record the winning team.
router.patch("/end/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canRunEvents(req.user.role)) {
    return res.status(403).json({ message: "Admin, manager, or sports access required." });
  }
  try {
    const row = await Event.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Event not found." });
    }
    if (row.eventEnd) {
      return res.status(400).json({ message: "This event has already ended." });
    }
    if (!row.eventStarted) {
      return res
        .status(400)
        .json({ message: "Start the event before ending it." });
    }

    const winningTeam = toObjectId(req.body?.winningTeam);
    if (!winningTeam) {
      return res
        .status(400)
        .json({ message: "Select a winning team before ending the event." });
    }
    if (
      winningTeam !== String(row.team1) &&
      winningTeam !== String(row.team2)
    ) {
      return res
        .status(400)
        .json({ message: "Winning team must be Team 1 or Team 2." });
    }

    const previous = row.toObject();
    row.eventEnd = true;
    row.winningTeam = winningTeam;
    await row.save();

    const populated = await populateEvent(Event.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "event",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: "Event ended.",
      data: withFreshEvent(populated),
    });
  } catch (error) {
    console.error("event end failed", error);
    return res.status(500).json({ message: "Could not end event." });
  }
});

router.delete("/delete", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canManageEvents(req.user.role)) {
    return res.status(403).json({ message: "Admin or sports access required." });
  }
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids array is required." });
    }
    const rows = await Event.find({ _id: { $in: ids } });
    const result = await Event.deleteMany({ _id: { $in: ids } });
    await recordActivityMany(req, "delete", "event", rows);
    return res.status(200).json({
      message: "Events deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("event delete failed", error);
    return res.status(500).json({ message: "Could not delete events." });
  }
});

module.exports = router;
