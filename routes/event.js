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
  isCricketSportName,
  ensureCricketState,
  idStr,
  currentInnings,
  nextBallPlacement,
  recomputeInningsTotals,
  syncTeamScoresFromCricket,
  deriveBatFirst,
  enrichEventCricket,
  inningsCompleteReason,
  normalizeBallInput,
  applyStrikeRotation,
  emptyExtras,
  MAX_WICKETS,
} = require("../utils/cricket");

const router = express.Router();

const EVENT_TYPES = new Set(["male", "female", "mixed"]);

const isAdmin = (role) => String(role || "").toLowerCase() === "admin";
const isStaff = (role) => {
  const r = String(role || "").toLowerCase();
  return r === "admin" || r === "manager";
};
const isScorer = (role) => String(role || "").toLowerCase() === "scorer";
const canViewEvents = (role) => isStaff(role) || isScorer(role);
const canScoreEvents = (role) => isStaff(role) || isScorer(role);

const toObjectId = (value) => {
  if (!value) return null;
  if (value && typeof value === "object") {
    const id = String(value.id || value._id || "").trim();
    return mongoose.Types.ObjectId.isValid(id) ? id : null;
  }
  const id = String(value || "").trim();
  return mongoose.Types.ObjectId.isValid(id) ? id : null;
};

const withFreshPlayerUrls = (player, { publicView = false } = {}) => {
  if (!player || typeof player !== "object") return player;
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
  if (publicView) {
    delete data.aadharCard;
    delete data.aadharNumber;
    delete data.mobile;
  } else if (data.aadharCard?.awsId) {
    data.aadharCard = {
      ...data.aadharCard,
      url: resolveFileUrl(data.aadharCard.awsId) || data.aadharCard.url || "",
    };
  }
  return data;
};

const withFreshTeamUrls = (team, { publicView = false } = {}) => {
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
  if (Array.isArray(data.players)) {
    data.players = data.players.map((player) =>
      player && typeof player === "object"
        ? withFreshPlayerUrls(player, { publicView })
        : player,
    );
  }
  return data;
};

const withFreshEvent = (event, { publicView = false } = {}) => {
  const data =
    typeof event?.toJSON === "function" ? event.toJSON() : { ...event };
  if (data.team1 && typeof data.team1 === "object") {
    data.team1 = withFreshTeamUrls(data.team1, { publicView });
  }
  if (data.team2 && typeof data.team2 === "object") {
    data.team2 = withFreshTeamUrls(data.team2, { publicView });
  }
  if (data.winningTeam && typeof data.winningTeam === "object") {
    data.winningTeam = withFreshTeamUrls(data.winningTeam, { publicView });
  }
  if (data.tossWinner && typeof data.tossWinner === "object") {
    data.tossWinner = withFreshTeamUrls(data.tossWinner, { publicView });
  }
  if (data.batFirst && typeof data.batFirst === "object") {
    data.batFirst = withFreshTeamUrls(data.batFirst, { publicView });
  }
  if (data.manOfTheMatch && typeof data.manOfTheMatch === "object") {
    data.manOfTheMatch = withFreshPlayerUrls(data.manOfTheMatch, {
      publicView,
    });
  }
  if (publicView) {
    delete data.createdBy;
  }
  return enrichEventCricket(data);
};

const TEAM_LIST_SELECT =
  "teamName teamType region council photo captain viceCaptain";
const TEAM_DETAIL_SELECT =
  "teamName teamType region council photo captain viceCaptain contactPersonName contactPersonNumber players";
const PLAYER_PUBLIC_SELECT =
  "firstName lastName dateOfBirth familyId yskNo tShirtSize gender region council photo active";

const populateEvent = (query) =>
  query
    .populate({
      path: "team1",
      select: TEAM_LIST_SELECT,
    })
    .populate({
      path: "team2",
      select: TEAM_LIST_SELECT,
    })
    .populate({
      path: "winningTeam",
      select: TEAM_LIST_SELECT,
    })
    .populate({
      path: "tossWinner",
      select: TEAM_LIST_SELECT,
    })
    .populate({
      path: "batFirst",
      select: TEAM_LIST_SELECT,
    })
    .populate({
      path: "manOfTheMatch",
      select: PLAYER_PUBLIC_SELECT,
    })
    .populate({
      path: "sport",
      select: "sportName grounds active",
    });

const populateEventWithRosters = (query) =>
  query
    .populate({
      path: "team1",
      select: TEAM_DETAIL_SELECT,
      populate: {
        path: "players",
        select: PLAYER_PUBLIC_SELECT,
      },
    })
    .populate({
      path: "team2",
      select: TEAM_DETAIL_SELECT,
      populate: {
        path: "players",
        select: PLAYER_PUBLIC_SELECT,
      },
    })
    .populate({
      path: "winningTeam",
      select: TEAM_LIST_SELECT,
    })
    .populate({
      path: "tossWinner",
      select: TEAM_LIST_SELECT,
    })
    .populate({
      path: "batFirst",
      select: TEAM_LIST_SELECT,
    })
    .populate({
      path: "manOfTheMatch",
      select: PLAYER_PUBLIC_SELECT,
    })
    .populate({
      path: "sport",
      select: "sportName grounds active",
    });

const populatePublicEventDetail = (query) =>
  populateEventWithRosters(query);

const pickEventFields = (body = {}) => {
  const fields = {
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
  };
  if (
    Object.prototype.hasOwnProperty.call(body, "maxOvers") &&
    body.maxOvers !== "" &&
    body.maxOvers !== null &&
    body.maxOvers !== undefined
  ) {
    const n = Number(body.maxOvers);
    fields.maxOvers = Number.isFinite(n) ? Math.floor(n) : NaN;
  } else {
    fields.maxOvers = null;
  }
  return fields;
};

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
    Sport.findById(fields.sport).select("sportName grounds active"),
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

  if (isCricketSportName(sport.sportName)) {
    if (
      fields.maxOvers == null ||
      Number.isNaN(fields.maxOvers) ||
      !Number.isInteger(fields.maxOvers) ||
      fields.maxOvers < 1
    ) {
      return "Max overs is required for cricket events (whole number ≥ 1).";
    }
  } else {
    fields.maxOvers = null;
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

const statusClauses = (statuses = []) => {
  const clauses = [];
  // Accept both staff labels (scheduled/started) and public labels (upcoming/live).
  if (statuses.includes("scheduled") || statuses.includes("upcoming")) {
    clauses.push({
      eventStarted: { $ne: true },
      eventEnd: { $ne: true },
    });
  }
  if (statuses.includes("started") || statuses.includes("live")) {
    clauses.push({ eventStarted: true, eventEnd: { $ne: true } });
  }
  if (statuses.includes("ended")) {
    clauses.push({ eventEnd: true });
  }
  return clauses;
};

const buildEventListFilter = (query = {}) => {
  const filter = {};
  const eventTypes = queryList(query.eventType).map((value) =>
    value.toLowerCase(),
  );
  const sportIds = queryList(query.sport || query.eventCategory).filter((id) =>
    mongoose.Types.ObjectId.isValid(id),
  );
  const grounds = queryList(query.ground || query.eventGround);
  const statuses = queryList(query.status).map((value) => value.toLowerCase());
  if (eventTypes.length) filter.eventType = matchAny(eventTypes);
  if (sportIds.length) filter.sport = { $in: sportIds };
  if (grounds.length) filter.eventGround = matchAny(grounds);
  const statusMatch = statusClauses(statuses);
  if (query.q) {
    const q = String(query.q).trim();
    filter.$or = [
      { eventName: new RegExp(q, "i") },
      { eventGround: new RegExp(q, "i") },
      { eventType: new RegExp(q, "i") },
    ];
  }
  if (statusMatch.length === 1) {
    Object.assign(filter, statusMatch[0]);
  } else if (statusMatch.length > 1) {
    const searchOr = filter.$or;
    delete filter.$or;
    filter.$and = [
      ...(searchOr ? [{ $or: searchOr }] : []),
      { $or: statusMatch },
    ];
  }
  return filter;
};

const parseScore = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) return NaN;
  return n;
};

const VOLLEYBALL_SET_COUNT = 3;

const emptySet = () => ({
  team1Score: 0,
  team2Score: 0,
  started: false,
  ended: false,
  winningTeam: null,
});

const ensureSets = (row, count = VOLLEYBALL_SET_COUNT) => {
  if (!Array.isArray(row.sets) || row.sets.length !== count) {
    row.sets = Array.from({ length: count }, emptySet);
  }
  return row.sets;
};

const recomputeSetWins = (row) => {
  const team1Id = String(row.team1 || "");
  const team2Id = String(row.team2 || "");
  let team1 = 0;
  let team2 = 0;
  (row.sets || []).forEach((set) => {
    if (!set?.ended) return;
    const winnerId = String(set.winningTeam || "");
    if (winnerId && winnerId === team1Id) {
      team1 += 1;
      return;
    }
    if (winnerId && winnerId === team2Id) {
      team2 += 1;
      return;
    }
    // Legacy sets without an explicit winner fall back to point lead.
    const s1 = Number(set.team1Score) || 0;
    const s2 = Number(set.team2Score) || 0;
    if (s1 > s2) team1 += 1;
    else if (s2 > s1) team2 += 1;
  });
  row.team1Score = team1;
  row.team2Score = team2;
};

// Public board: no login required.
router.get("/public/list", async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = buildEventListFilter(req.query);
    filter.active = { $ne: false };

    const [total, data] = await Promise.all([
      Event.countDocuments(filter),
      populateEvent(
        Event.find(filter)
          .sort({ eventStartDateTime: 1, _id: 1 })
          .skip(skip)
          .limit(limit),
      ),
    ]);

    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map((row) => withFreshEvent(row, { publicView: true })),
    });
  } catch (error) {
    console.error("event public list failed", error);
    return res.status(500).json({ message: "Could not load events." });
  }
});

router.get("/public/:id", async (req, res) => {
  try {
    const id = String(req.params.id || "").trim();
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Event not found." });
    }
    const row = await populatePublicEventDetail(
      Event.findOne({ _id: id, active: { $ne: false } }),
    );
    if (!row) {
      return res.status(404).json({ message: "Event not found." });
    }
    return res.status(200).json(withFreshEvent(row, { publicView: true }));
  } catch (error) {
    console.error("event public get failed", error);
    return res.status(500).json({ message: "Could not load event." });
  }
});

router.use(verifyToken());

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canViewEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = buildEventListFilter(req.query);
    applyIdsFilter(filter, req.query.ids);

    const [total, data] = await Promise.all([
      Event.countDocuments(filter),
      populateEvent(
        // Earliest first; _id keeps the order stable for events at the same time.
        Event.find(filter)
          .sort({ eventStartDateTime: 1, _id: 1 })
          .skip(skip)
          .limit(limit),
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
    return res.status(403).json({ message: "Access required." });
  }
  try {
    // Include rosters so cricket (and other) scorers can pick players.
    const row = await populateEventWithRosters(Event.findById(req.params.id));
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
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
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
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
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
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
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
    const admin = isAdmin(req.user.role);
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
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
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
    row.team1Score = 0;
    row.team2Score = 0;
    row.sets = [];
    row.tossWinner = null;
    row.electedTo = null;
    row.batFirst = null;
    row.manOfTheMatch = null;
    row.cricket = {
      innings: [],
      currentInningsIndex: -1,
      strikerId: null,
      nonStrikerId: null,
      bowlerId: null,
      lastBowlerId: null,
      awaitingNewBatter: false,
      awaitingNewBowler: false,
    };
    await row.save();

    const populated = await populateEventWithRosters(Event.findById(row._id));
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
  // Admins, managers, and scorers can end a live match from the scoreboard.
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const row = await Event.findById(req.params.id).populate("sport", "sportName");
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

    const sportName =
      row.sport && typeof row.sport === "object"
        ? row.sport.sportName
        : "";
    const manOfTheMatch = toObjectId(req.body?.manOfTheMatch);
    if (isCricketSportName(sportName) && !manOfTheMatch) {
      return res.status(400).json({
        message: "Select Man of the Match before ending a cricket match.",
      });
    }

    const previous = row.toObject();
    row.eventEnd = true;
    row.winningTeam = winningTeam;
    if (manOfTheMatch) {
      row.manOfTheMatch = manOfTheMatch;
    }
    // Close any open innings when ending the match.
    const cricket = ensureCricketState(row);
    const inn = currentInnings(row);
    if (inn && inn.started && !inn.ended) {
      inn.ended = true;
      recomputeInningsTotals(inn);
      syncTeamScoresFromCricket(row);
      row.markModified("cricket");
    }
    await row.save();

    const populated = await populateEventWithRosters(Event.findById(row._id));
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

// Update live match score. Allowed only while the event is in progress.
// Optional setIndex updates a volleyball set's point score instead of match score.
router.patch("/score/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const row = await Event.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Event not found." });
    }
    if (!row.eventStarted) {
      return res
        .status(400)
        .json({ message: "Start the event before updating the score." });
    }
    if (row.eventEnd) {
      return res
        .status(400)
        .json({ message: "Scores are locked after the event ends." });
    }

    const team1Score = parseScore(req.body?.team1Score);
    const team2Score = parseScore(req.body?.team2Score);
    if (team1Score === null || team2Score === null) {
      return res
        .status(400)
        .json({ message: "team1Score and team2Score are required." });
    }
    if (Number.isNaN(team1Score) || Number.isNaN(team2Score)) {
      return res.status(400).json({
        message: "Scores must be whole numbers greater than or equal to 0.",
      });
    }

    const previous = row.toObject();
    const hasSetIndex = req.body?.setIndex !== undefined && req.body?.setIndex !== null && req.body?.setIndex !== "";
    if (hasSetIndex) {
      const setIndex = Number(req.body.setIndex);
      if (!Number.isInteger(setIndex) || setIndex < 0 || setIndex >= VOLLEYBALL_SET_COUNT) {
        return res.status(400).json({ message: "Invalid set index." });
      }
      ensureSets(row);
      const set = row.sets[setIndex];
      if (set.ended) {
        return res.status(400).json({ message: "This set has already ended." });
      }
      if (!set.started) {
        return res
          .status(400)
          .json({ message: "Start the set before updating the score." });
      }
      set.team1Score = team1Score;
      set.team2Score = team2Score;
      row.markModified("sets");
    } else {
      row.team1Score = team1Score;
      row.team2Score = team2Score;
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
      message: "Score updated.",
      data: withFreshEvent(populated),
    });
  } catch (error) {
    console.error("event score failed", error);
    return res.status(500).json({ message: "Could not update score." });
  }
});

// Ensure volleyball sets exist (creates 3 empty sets if needed).
router.patch("/sets/ensure/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const row = await Event.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Event not found." });
    }
    if (!row.eventStarted) {
      return res
        .status(400)
        .json({ message: "Start the event before scoring sets." });
    }
    if (row.eventEnd) {
      return res.status(400).json({ message: "This event has already ended." });
    }

    const previous = row.toObject();
    ensureSets(row);
    row.markModified("sets");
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
      message: "Sets ready.",
      data: withFreshEvent(populated),
    });
  } catch (error) {
    console.error("event ensure sets failed", error);
    return res.status(500).json({ message: "Could not prepare sets." });
  }
});

// Start one volleyball set / round. Scoring is locked until this runs.
router.patch("/set/start/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const row = await Event.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Event not found." });
    }
    if (!row.eventStarted) {
      return res
        .status(400)
        .json({ message: "Start the event before starting a set." });
    }
    if (row.eventEnd) {
      return res.status(400).json({ message: "This event has already ended." });
    }

    const setIndex = Number(req.body?.setIndex);
    if (!Number.isInteger(setIndex) || setIndex < 0 || setIndex >= VOLLEYBALL_SET_COUNT) {
      return res.status(400).json({ message: "Invalid set index." });
    }
    ensureSets(row);
    const set = row.sets[setIndex];
    if (set.ended) {
      return res.status(400).json({ message: "This set has already ended." });
    }
    if (set.started) {
      return res.status(400).json({ message: "This set has already started." });
    }

    const previous = row.toObject();
    set.started = true;
    row.markModified("sets");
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
      message: "Set started.",
      data: withFreshEvent(populated),
    });
  } catch (error) {
    console.error("event set start failed", error);
    return res.status(500).json({ message: "Could not start set." });
  }
});

// End one volleyball set / round and refresh sets-won totals.
router.patch("/set/end/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const row = await Event.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Event not found." });
    }
    if (!row.eventStarted) {
      return res
        .status(400)
        .json({ message: "Start the event before ending a set." });
    }
    if (row.eventEnd) {
      return res.status(400).json({ message: "This event has already ended." });
    }

    const setIndex = Number(req.body?.setIndex);
    if (!Number.isInteger(setIndex) || setIndex < 0 || setIndex >= VOLLEYBALL_SET_COUNT) {
      return res.status(400).json({ message: "Invalid set index." });
    }
    ensureSets(row);
    const set = row.sets[setIndex];
    if (set.ended) {
      return res.status(400).json({ message: "This set has already ended." });
    }
    if (!set.started) {
      return res
        .status(400)
        .json({ message: "Start the set before ending it." });
    }

    const winningTeam = toObjectId(req.body?.winningTeam);
    if (!winningTeam) {
      return res
        .status(400)
        .json({ message: "Select a winning team before ending the set." });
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
    set.ended = true;
    set.winningTeam = winningTeam;
    recomputeSetWins(row);
    row.markModified("sets");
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
      message: "Set ended.",
      data: withFreshEvent(populated),
    });
  } catch (error) {
    console.error("event set end failed", error);
    return res.status(500).json({ message: "Could not end set." });
  }
});

// Reset all volleyball sets (and sets-won totals) while the match is live.
router.patch("/sets/reset/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const row = await Event.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Event not found." });
    }
    if (!row.eventStarted) {
      return res
        .status(400)
        .json({ message: "Start the event before resetting sets." });
    }
    if (row.eventEnd) {
      return res.status(400).json({ message: "Scores are locked after the event ends." });
    }

    const previous = row.toObject();
    row.sets = Array.from({ length: VOLLEYBALL_SET_COUNT }, emptySet);
    row.team1Score = 0;
    row.team2Score = 0;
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
      message: "Sets reset.",
      data: withFreshEvent(populated),
    });
  } catch (error) {
    console.error("event sets reset failed", error);
    return res.status(500).json({ message: "Could not reset sets." });
  }
});

const loadCricketEvent = async (id) => {
  const row = await Event.findById(id).populate("sport", "sportName");
  if (!row) return { error: { status: 404, message: "Event not found." } };
  const sportName =
    row.sport && typeof row.sport === "object" ? row.sport.sportName : "";
  if (!isCricketSportName(sportName)) {
    return { error: { status: 400, message: "This event is not a cricket match." } };
  }
  if (!row.eventStarted) {
    return {
      error: { status: 400, message: "Start the event before cricket scoring." },
    };
  }
  if (row.eventEnd) {
    return {
      error: { status: 400, message: "This event has already ended." },
    };
  }
  if (!row.maxOvers || row.maxOvers < 1) {
    return {
      error: {
        status: 400,
        message: "This cricket event has no max overs configured.",
      },
    };
  }
  ensureCricketState(row);
  return { row };
};

const saveCricketResponse = async (req, res, row, previous, message) => {
  row.markModified("cricket");
  await row.save();
  const populated = await populateEventWithRosters(Event.findById(row._id));
  await recordActivity({
    req,
    action: "update",
    entityType: "event",
    previous,
    next: populated,
    entity: populated,
  });
  return res.status(200).json({
    message,
    data: withFreshEvent(populated),
  });
};

const playerOnTeam = (teamDoc, playerId) => {
  const pid = idStr(playerId);
  if (!teamDoc || !pid) return false;
  const players = Array.isArray(teamDoc.players) ? teamDoc.players : [];
  return players.some((p) => idStr(p) === pid);
};

// Cricket: toss + elected to bat/bowl.
router.patch("/cricket/toss/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const loaded = await loadCricketEvent(req.params.id);
    if (loaded.error) {
      return res.status(loaded.error.status).json({ message: loaded.error.message });
    }
    const row = loaded.row;
    const cricket = ensureCricketState(row);
    if (cricket.innings.some((inn) => inn.started)) {
      return res
        .status(400)
        .json({ message: "Toss is locked after an innings has started." });
    }

    const tossWinner = toObjectId(req.body?.tossWinner);
    const electedTo = String(req.body?.electedTo || "")
      .trim()
      .toLowerCase();
    if (!tossWinner || (electedTo !== "bat" && electedTo !== "bowl")) {
      return res.status(400).json({
        message: "Select toss winner and whether they elected to bat or bowl.",
      });
    }
    if (
      tossWinner !== String(row.team1) &&
      tossWinner !== String(row.team2)
    ) {
      return res
        .status(400)
        .json({ message: "Toss winner must be Team 1 or Team 2." });
    }

    const previous = row.toObject();
    row.tossWinner = tossWinner;
    row.electedTo = electedTo;
    row.batFirst = deriveBatFirst(
      row.team1,
      row.team2,
      tossWinner,
      electedTo,
    );
    return saveCricketResponse(req, res, row, previous, "Toss recorded.");
  } catch (error) {
    console.error("cricket toss failed", error);
    return res.status(500).json({ message: "Could not record toss." });
  }
});

// Cricket: open next innings.
router.patch("/cricket/open-innings/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const loaded = await loadCricketEvent(req.params.id);
    if (loaded.error) {
      return res.status(loaded.error.status).json({ message: loaded.error.message });
    }
    const row = loaded.row;
    if (!row.batFirst) {
      return res
        .status(400)
        .json({ message: "Record the toss before opening an innings." });
    }

    const cricket = ensureCricketState(row);
    const open = currentInnings(row);
    if (open && open.started && !open.ended) {
      return res
        .status(400)
        .json({ message: "End the current innings before opening another." });
    }
    if (cricket.innings.length >= 2) {
      return res
        .status(400)
        .json({ message: "Both innings are already available." });
    }

    const previous = row.toObject();
    const t1 = String(row.team1);
    const t2 = String(row.team2);
    const batFirst = String(row.batFirst);
    const bowlFirst = batFirst === t1 ? t2 : t1;

    let battingTeam;
    let bowlingTeam;
    let target = null;

    if (cricket.innings.length === 0) {
      battingTeam = batFirst;
      bowlingTeam = bowlFirst;
    } else {
      const first = cricket.innings[0];
      battingTeam = String(first.bowlingTeam);
      bowlingTeam = String(first.battingTeam);
      target = (Number(first.runs) || 0) + 1;
      if (!first.ended) {
        return res
          .status(400)
          .json({ message: "First innings must end before the chase." });
      }
    }

    cricket.innings.push({
      battingTeam,
      bowlingTeam,
      started: true,
      ended: false,
      target,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      extras: emptyExtras(),
      balls: [],
    });
    cricket.currentInningsIndex = cricket.innings.length - 1;
    cricket.strikerId = null;
    cricket.nonStrikerId = null;
    cricket.bowlerId = null;
    cricket.lastBowlerId = null;
    cricket.awaitingNewBatter = false;
    cricket.awaitingNewBowler = false;

    return saveCricketResponse(req, res, row, previous, "Innings opened.");
  } catch (error) {
    console.error("cricket open innings failed", error);
    return res.status(500).json({ message: "Could not open innings." });
  }
});

// Cricket: set striker / non-striker / bowler.
router.patch("/cricket/players/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const loaded = await loadCricketEvent(req.params.id);
    if (loaded.error) {
      return res.status(loaded.error.status).json({ message: loaded.error.message });
    }
    const row = loaded.row;
    const inn = currentInnings(row);
    if (!inn || !inn.started || inn.ended) {
      return res
        .status(400)
        .json({ message: "Open an innings before setting players." });
    }

    const [battingTeam, bowlingTeam] = await Promise.all([
      Team.findById(inn.battingTeam).select("players"),
      Team.findById(inn.bowlingTeam).select("players"),
    ]);

    const cricket = ensureCricketState(row);
    const previous = row.toObject();

    const hasStriker = Object.prototype.hasOwnProperty.call(
      req.body || {},
      "strikerId",
    );
    const hasNonStriker = Object.prototype.hasOwnProperty.call(
      req.body || {},
      "nonStrikerId",
    );
    const hasBowler = Object.prototype.hasOwnProperty.call(
      req.body || {},
      "bowlerId",
    );

    if (hasStriker) {
      const strikerId = toObjectId(req.body.strikerId);
      if (!strikerId || !playerOnTeam(battingTeam, strikerId)) {
        return res
          .status(400)
          .json({ message: "Striker must be a batting-team player." });
      }
      cricket.strikerId = strikerId;
      cricket.awaitingNewBatter = false;
    }
    if (hasNonStriker) {
      const nonStrikerId = toObjectId(req.body.nonStrikerId);
      if (!nonStrikerId || !playerOnTeam(battingTeam, nonStrikerId)) {
        return res
          .status(400)
          .json({ message: "Non-striker must be a batting-team player." });
      }
      cricket.nonStrikerId = nonStrikerId;
    }
    if (hasBowler) {
      const bowlerId = toObjectId(req.body.bowlerId);
      if (!bowlerId || !playerOnTeam(bowlingTeam, bowlerId)) {
        return res
          .status(400)
          .json({ message: "Bowler must be a bowling-team player." });
      }
      if (
        cricket.awaitingNewBowler &&
        idStr(cricket.lastBowlerId) &&
        idStr(cricket.lastBowlerId) === idStr(bowlerId)
      ) {
        return res.status(400).json({
          message: "Same bowler cannot bowl consecutive overs.",
        });
      }
      cricket.bowlerId = bowlerId;
      cricket.awaitingNewBowler = false;
    }

    if (
      cricket.strikerId &&
      cricket.nonStrikerId &&
      idStr(cricket.strikerId) === idStr(cricket.nonStrikerId)
    ) {
      return res
        .status(400)
        .json({ message: "Striker and non-striker must be different players." });
    }

    return saveCricketResponse(req, res, row, previous, "Players updated.");
  } catch (error) {
    console.error("cricket players failed", error);
    return res.status(500).json({ message: "Could not update players." });
  }
});

// Cricket: record one delivery.
router.post("/cricket/ball/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const loaded = await loadCricketEvent(req.params.id);
    if (loaded.error) {
      return res.status(loaded.error.status).json({ message: loaded.error.message });
    }
    const row = loaded.row;
    const cricket = ensureCricketState(row);
    const inn = currentInnings(row);
    if (!inn || !inn.started || inn.ended) {
      return res
        .status(400)
        .json({ message: "No open innings to score against." });
    }
    if (cricket.awaitingNewBatter) {
      return res
        .status(400)
        .json({ message: "Select the next batter before the next ball." });
    }
    if (cricket.awaitingNewBowler || !cricket.bowlerId) {
      return res
        .status(400)
        .json({ message: "Select a bowler before the next ball." });
    }
    if (!cricket.strikerId || !cricket.nonStrikerId) {
      return res
        .status(400)
        .json({ message: "Select striker and non-striker first." });
    }

    const completeAlready = inningsCompleteReason(inn, row.maxOvers);
    if (completeAlready) {
      return res.status(400).json({
        message: "Innings is complete. End the innings to continue.",
        inningsComplete: completeAlready,
      });
    }

    const parsed = normalizeBallInput(req.body || {});
    if (parsed.error) {
      return res.status(400).json({ message: parsed.error });
    }

    let dismissedPlayer = toObjectId(parsed.dismissedPlayer);
    const fielder = toObjectId(parsed.fielder);
    if (parsed.isWicket) {
      if (!dismissedPlayer) {
        dismissedPlayer = cricket.strikerId;
      }
      const dismissedOk =
        idStr(dismissedPlayer) === idStr(cricket.strikerId) ||
        idStr(dismissedPlayer) === idStr(cricket.nonStrikerId);
      if (!dismissedOk) {
        return res.status(400).json({
          message: "Dismissed player must be the striker or non-striker.",
        });
      }
    }

    const previous = row.toObject();
    const place = nextBallPlacement(inn);
    const ball = {
      over: place.over,
      ballInOver: place.ballInOver,
      batsman: cricket.strikerId,
      nonStriker: cricket.nonStrikerId,
      bowler: cricket.bowlerId,
      runsOffBat: parsed.runsOffBat,
      extraType: parsed.extraType,
      extraRuns: parsed.extraRuns,
      isWicket: parsed.isWicket,
      wicketType: parsed.wicketType,
      dismissedPlayer: parsed.isWicket ? dismissedPlayer : null,
      fielder: fielder || null,
      isLegal: parsed.isLegal,
      totalRuns: parsed.totalRuns,
    };

    // For illegal extras, ballInOver stays conceptual; still store placement over index.
    if (!parsed.isLegal) {
      ball.ballInOver = (inn.legalBalls % 6) + 1;
      ball.over = Math.floor(inn.legalBalls / 6);
    }

    inn.balls.push(ball);
    recomputeInningsTotals(inn);
    applyStrikeRotation(cricket, ball);

    if (parsed.isWicket && parsed.wicketType !== "retired") {
      // Remove dismissed batter from crease.
      if (idStr(dismissedPlayer) === idStr(cricket.strikerId)) {
        cricket.strikerId = null;
        cricket.awaitingNewBatter = inn.wickets < MAX_WICKETS;
      } else if (idStr(dismissedPlayer) === idStr(cricket.nonStrikerId)) {
        cricket.nonStrikerId = null;
        cricket.awaitingNewBatter = inn.wickets < MAX_WICKETS;
      }
    }

    syncTeamScoresFromCricket(row);
    const complete = inningsCompleteReason(inn, row.maxOvers);

    row.markModified("cricket");
    await row.save();
    const populated = await populateEventWithRosters(Event.findById(row._id));
    await recordActivity({
      req,
      action: "update",
      entityType: "event",
      previous,
      next: populated,
      entity: populated,
    });
    return res.status(200).json({
      message: "Ball recorded.",
      inningsComplete: complete,
      data: withFreshEvent(populated),
    });
  } catch (error) {
    console.error("cricket ball failed", error);
    return res.status(500).json({ message: "Could not record ball." });
  }
});

// Cricket: undo last ball.
router.post("/cricket/undo-ball/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const loaded = await loadCricketEvent(req.params.id);
    if (loaded.error) {
      return res.status(loaded.error.status).json({ message: loaded.error.message });
    }
    const row = loaded.row;
    const cricket = ensureCricketState(row);
    const inn = currentInnings(row);
    if (!inn || !inn.started || inn.ended) {
      return res.status(400).json({ message: "No open innings to undo." });
    }
    if (!Array.isArray(inn.balls) || !inn.balls.length) {
      return res.status(400).json({ message: "No balls to undo." });
    }

    const previous = row.toObject();
    inn.balls.pop();
    recomputeInningsTotals(inn);

    // Rebuild live pointers from remaining balls (best effort).
    if (!inn.balls.length) {
      cricket.strikerId = null;
      cricket.nonStrikerId = null;
      cricket.bowlerId = null;
      cricket.lastBowlerId = null;
      cricket.awaitingNewBatter = false;
      cricket.awaitingNewBowler = false;
    } else {
      const last = inn.balls[inn.balls.length - 1];
      // Re-simulate strike from scratch for accuracy.
      cricket.strikerId = inn.balls[0].batsman;
      cricket.nonStrikerId = inn.balls[0].nonStriker;
      cricket.bowlerId = null;
      cricket.lastBowlerId = null;
      cricket.awaitingNewBatter = false;
      cricket.awaitingNewBowler = false;
      // Reset and replay strike rotation
      const temp = {
        strikerId: cricket.strikerId,
        nonStrikerId: cricket.nonStrikerId,
        bowlerId: null,
        lastBowlerId: null,
        awaitingNewBowler: false,
      };
      for (const b of inn.balls) {
        temp.bowlerId = b.bowler;
        applyStrikeRotation(temp, b);
        if (b.isWicket && b.wicketType !== "retired") {
          if (idStr(b.dismissedPlayer) === idStr(temp.strikerId)) {
            temp.strikerId = null;
          } else if (idStr(b.dismissedPlayer) === idStr(temp.nonStrikerId)) {
            temp.nonStrikerId = null;
          }
        }
      }
      cricket.strikerId = temp.strikerId;
      cricket.nonStrikerId = temp.nonStrikerId;
      cricket.bowlerId = temp.awaitingNewBowler ? null : last.bowler;
      cricket.lastBowlerId = temp.lastBowlerId;
      cricket.awaitingNewBowler = Boolean(temp.awaitingNewBowler);
      cricket.awaitingNewBatter = !cricket.strikerId || !cricket.nonStrikerId;
      // If wicket left a hole but we don't know next batter, keep awaiting.
      if (!cricket.strikerId && cricket.nonStrikerId) {
        cricket.awaitingNewBatter = true;
      }
    }

    syncTeamScoresFromCricket(row);
    return saveCricketResponse(req, res, row, previous, "Last ball undone.");
  } catch (error) {
    console.error("cricket undo ball failed", error);
    return res.status(500).json({ message: "Could not undo ball." });
  }
});

// Cricket: end current innings.
router.patch("/cricket/end-innings/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canScoreEvents(req.user.role)) {
    return res.status(403).json({ message: "Access required." });
  }
  try {
    const loaded = await loadCricketEvent(req.params.id);
    if (loaded.error) {
      return res.status(loaded.error.status).json({ message: loaded.error.message });
    }
    const row = loaded.row;
    const cricket = ensureCricketState(row);
    const inn = currentInnings(row);
    if (!inn || !inn.started || inn.ended) {
      return res.status(400).json({ message: "No open innings to end." });
    }

    const previous = row.toObject();
    recomputeInningsTotals(inn);
    inn.ended = true;
    cricket.strikerId = null;
    cricket.nonStrikerId = null;
    cricket.bowlerId = null;
    cricket.lastBowlerId = null;
    cricket.awaitingNewBatter = false;
    cricket.awaitingNewBowler = false;
    syncTeamScoresFromCricket(row);

    return saveCricketResponse(req, res, row, previous, "Innings ended.");
  } catch (error) {
    console.error("cricket end innings failed", error);
    return res.status(500).json({ message: "Could not end innings." });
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
