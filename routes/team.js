const express = require("express");
const mongoose = require("mongoose");
const Team = require("../models/team");
const Player = require("../models/player");
const Sport = require("../models/sport");
const Accommodation = require("../models/accommodation");
const SportsConvenor = require("../models/sportsConvenor");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const { resolveFileUrl } = require("../utils/r2");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");
const {
  isStaff,
  canManageAccommodation,
  canViewTeams,
} = require("../utils/roles");

const router = express.Router();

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

const playerDisplayName = (player) => {
  if (!player || typeof player !== "object") return String(player || "");
  return (
    [player.firstName, player.middleName, player.lastName]
      .map((part) => String(part || "").trim())
      .filter(Boolean)
      .join(" ") ||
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
    const legacyName = `${player.firstName || ""} ${player.lastName || ""}`
      .trim()
      .toLowerCase();
    if (capTarget && (name === capTarget || legacyName === capTarget)) return 0;
    if (vcTarget && (name === vcTarget || legacyName === vcTarget)) return 1;
    return 2;
  };

  return players
    .map((player, index) => ({ player, index, rank: rankOf(player) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.player);
};

const attachRegionConvenors = async (teams) => {
  const rows = (Array.isArray(teams) ? teams : [teams]).filter(Boolean);
  const regions = [
    ...new Set(
      rows
        .map((team) => String(team.region || "").trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
  const byRegion = new Map();
  if (regions.length) {
    const convenors = await SportsConvenor.find({
      region: { $in: regions },
      active: { $ne: false },
    })
      .select("name contactNumber region")
      .sort({ name: 1 })
      .lean();
    convenors.forEach((item) => {
      const key = String(item.region || "").trim().toUpperCase();
      if (!byRegion.has(key)) byRegion.set(key, []);
      byRegion.get(key).push({
        name: String(item.name || "").trim(),
        contactNumber: String(item.contactNumber || "").trim(),
      });
    });
  }
  rows.forEach((team) => {
    const key = String(team.region || "").trim().toUpperCase();
    team.sportsConvenors = byRegion.get(key) || [];
  });
  return teams;
};

const capitalName = (value) => String(value || "").trim().toUpperCase();

const shirtQuantity = (value) => {
  const rawCount = Number(value);
  return Number.isFinite(rawCount) && rawCount >= 1 ? Math.floor(rawCount) : 1;
};

const isEmptyCaretaker = (item) =>
  !item?.name && !item?.number && !item?.tShirtSize;

const normalizeCaretakerGender = (value) => {
  const gender = String(value || "")
    .trim()
    .toLowerCase();
  return ["male", "female", "other"].includes(gender) ? gender : "";
};

const normalizeCaretakers = (value) => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const tShirtSize = String(item?.tShirtSize || "")
        .trim()
        .toUpperCase();
      return {
        name: capitalName(item?.name || ""),
        number: String(item?.number || "").trim(),
        gender: normalizeCaretakerGender(item?.gender),
        tShirtSize,
        tShirtQuantity: tShirtSize ? shirtQuantity(item?.tShirtQuantity) : 1,
        accommodation: item?.accommodation || null,
        accommodationNote: String(item?.accommodationNote || "").trim(),
      };
    })
    .filter((item) => !isEmptyCaretaker(item));
};

const isCaretakerGenderMismatch = (teamType, gender) => {
  const type = String(teamType || "").trim().toLowerCase();
  return (
    (type === "male" || type === "female") &&
    Boolean(gender) &&
    gender !== type
  );
};

const refId = (value) => {
  if (!value) return null;
  if (value instanceof mongoose.Types.ObjectId) return String(value);
  if (typeof value === "object") {
    const nested = value._id || value.id;
    if (nested instanceof mongoose.Types.ObjectId) return String(nested);
    const id = typeof nested === "string" ? nested.trim() : "";
    return mongoose.Types.ObjectId.isValid(id) ? id : null;
  }
  const id = String(value).trim();
  return mongoose.Types.ObjectId.isValid(id) ? id : null;
};

const caretakerKey = (item) =>
  `${String(item?.name || "").trim().toLowerCase()}|${String(item?.number || "").trim()}`;

/**
 * Team edits don't send caretaker accommodation, so carry it over from the saved
 * caretaker with the same name + number.
 */
const carryCaretakerAccommodation = (incoming = [], previous = []) => {
  const byKey = new Map(
    (previous || []).map((item) => [caretakerKey(item), item]),
  );
  return incoming.map((item) => {
    if (refId(item.accommodation)) return item;
    const saved = byKey.get(caretakerKey(item));
    return saved
      ? {
          ...item,
          accommodation: refId(saved.accommodation),
          accommodationNote: saved.accommodationNote || "",
        }
      : item;
  });
};

/** Separate caretaker accommodation only applies while the team needs it and genders differ. */
const settleCaretakerAccommodation = (caretakers, { teamType, hasAccommodation }) =>
  (caretakers || []).map((item) => {
    const keep = hasAccommodation && isCaretakerGenderMismatch(teamType, item.gender);
    return {
      ...item,
      accommodation: keep ? refId(item.accommodation) : null,
      accommodationNote: keep ? String(item.accommodationNote || "").trim() : "",
    };
  });

const STAFF_ROLES = ["manager", "coach"];

/** Same rule as caretakers, for the manager and coach fields on the team itself. */
const settleStaffAccommodation = (source, { teamType, hasAccommodation }) =>
  Object.fromEntries(
    STAFF_ROLES.flatMap((role) => {
      const keep =
        hasAccommodation &&
        isCaretakerGenderMismatch(
          teamType,
          normalizeCaretakerGender(source?.[`${role}Gender`]),
        );
      return [
        [`${role}Accommodation`, keep ? refId(source?.[`${role}Accommodation`]) : null],
        [
          `${role}AccommodationNote`,
          keep ? String(source?.[`${role}AccommodationNote`] || "").trim() : "",
        ],
      ];
    }),
  );

/**
 * Keep player stays only for current team players whose gender differs from the team,
 * one entry per player, and only while the team needs accommodation.
 */
const settlePlayerAccommodation = async (
  entries,
  { teamType, hasAccommodation, playerIds },
) => {
  if (!hasAccommodation) return [];
  const teamPlayerIds = new Set((playerIds || []).map(refId).filter(Boolean));
  const byPlayer = new Map();
  (entries || []).forEach((entry) => {
    const player = refId(entry?.player);
    const accommodation = refId(entry?.accommodation);
    if (!player || !accommodation || !teamPlayerIds.has(player)) return;
    byPlayer.set(player, {
      player,
      accommodation,
      accommodationNote: String(entry?.accommodationNote || "").trim(),
    });
  });
  if (!byPlayer.size) return [];
  const players = await Player.find({ _id: { $in: [...byPlayer.keys()] } })
    .select("gender")
    .lean();
  const mismatched = new Set(
    players
      .filter((player) => isCaretakerGenderMismatch(teamType, player.gender))
      .map((player) => String(player._id)),
  );
  return [...byPlayer.values()].filter((entry) => mismatched.has(entry.player));
};

const publicCaretakerAccommodation = (value) => {
  const id = refId(value);
  if (!id) return null;
  const populated =
    value && typeof value === "object" && !(value instanceof mongoose.Types.ObjectId);
  return {
    id,
    name: populated ? value.name || "" : "",
    address: populated ? value.address || "" : "",
    mapLocation: populated ? value.mapLocation || "" : "",
  };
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
  if (data.photoHd?.awsId) {
    data.photoHd = {
      ...data.photoHd,
      url: resolveFileUrl(data.photoHd.awsId) || data.photoHd.url || "",
    };
  }
  const managerName = capitalName(data.managerName || data.contactPersonName || "");
  const managerNumber = String(
    data.managerNumber || data.contactPersonNumber || "",
  ).trim();
  data.managerName = managerName;
  data.managerNumber = managerNumber;
  data.contactPersonName = capitalName(data.contactPersonName || managerName);
  data.contactPersonNumber = String(
    data.contactPersonNumber || managerNumber,
  ).trim();
  data.coachName = capitalName(data.coachName || "");
  data.coachNumber = String(data.coachNumber || "").trim();
  data.managerGender = normalizeCaretakerGender(data.managerGender);
  data.coachGender = normalizeCaretakerGender(data.coachGender);
  data.playerAccommodations = (data.playerAccommodations || [])
    .map((entry) => ({
      player: refId(entry?.player),
      accommodation: publicCaretakerAccommodation(entry?.accommodation),
      accommodationNote: String(entry?.accommodationNote || "").trim(),
    }))
    .filter((entry) => entry.player);
  STAFF_ROLES.forEach((role) => {
    data[`${role}Accommodation`] = publicCaretakerAccommodation(
      data[`${role}Accommodation`],
    );
    data[`${role}AccommodationNote`] = String(
      data[`${role}AccommodationNote`] || "",
    ).trim();
    data[`${role}GenderMismatch`] = isCaretakerGenderMismatch(
      data.teamType,
      data[`${role}Gender`],
    );
  });
  data.coachTShirtSize =
    data.coachTShirtSize !== undefined && data.coachTShirtSize !== null
      ? String(data.coachTShirtSize).trim()
      : "M";
  data.coachTShirtQuantity = Number.isFinite(Number(data.coachTShirtQuantity))
    ? Math.max(0, Math.floor(Number(data.coachTShirtQuantity)))
    : 1;
  data.caretakers = normalizeCaretakers(data.caretakers).map((item) => ({
    ...item,
    accommodation: publicCaretakerAccommodation(item.accommodation),
    genderMismatch: isCaretakerGenderMismatch(data.teamType, item.gender),
  }));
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
  const base = pickBaseTeamFields(body);
  return {
    ...base,
    caretakers: settleCaretakerAccommodation(base.caretakers, {
      teamType: base.teamType,
      hasAccommodation,
    }),
    ...settleStaffAccommodation(
      { ...body, managerGender: base.managerGender, coachGender: base.coachGender },
      { teamType: base.teamType, hasAccommodation },
    ),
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
  contactPersonName: capitalName(
    body.contactPersonName || body.managerName || "",
  ),
  contactPersonNumber: String(
    body.contactPersonNumber || body.managerNumber || "",
  ).trim(),
  managerName: capitalName(body.managerName || body.contactPersonName || ""),
  managerNumber: String(
    body.managerNumber || body.contactPersonNumber || "",
  ).trim(),
  managerGender: normalizeCaretakerGender(body.managerGender),
  managerTShirtSize: String(body.managerTShirtSize || "").trim().toUpperCase(),
  managerTShirtQuantity: (() => {
    const rawCount = Number(body.managerTShirtQuantity);
    return Number.isFinite(rawCount) && rawCount >= 0 ? Math.floor(rawCount) : 1;
  })(),
  coachName: capitalName(body.coachName || ""),
  coachNumber: String(body.coachNumber || "").trim(),
  coachGender: normalizeCaretakerGender(body.coachGender),
  coachTShirtSize:
    body.coachTShirtSize !== undefined && body.coachTShirtSize !== null
      ? String(body.coachTShirtSize).trim().toUpperCase()
      : "M",
  coachTShirtQuantity: (() => {
    const rawCount = Number(body.coachTShirtQuantity);
    return Number.isFinite(rawCount) && rawCount >= 0 ? Math.floor(rawCount) : 1;
  })(),
  caretakers: normalizeCaretakers(body.caretakers),
  players: normalizePlayers(body),
  photo: normalizeFileRef(body.photo),
  photoHd: (() => {
    const photo = normalizeFileRef(body.photo);
    return photo.awsId || photo.url
      ? normalizeFileRef(body.photoHd)
      : { url: "", name: "", awsId: "" };
  })(),
});

const validateTeam = async (fields) => {
  if (
    !fields.teamName ||
    !fields.teamType ||
    !fields.sport ||
    !fields.region ||
    !fields.council ||
    !fields.captain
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
  if (
    fields.contactPersonNumber &&
    !/^(\+\d{1,3}[- ]?)?\d{10}$/.test(fields.contactPersonNumber)
  ) {
    return "Enter a valid manager number.";
  }
  if (
    fields.managerTShirtSize &&
    !Player.T_SHIRT_SIZES.includes(fields.managerTShirtSize)
  ) {
    return "Invalid manager t-shirt size.";
  }
  if (
    fields.managerTShirtSize &&
    (!Number.isFinite(fields.managerTShirtQuantity) ||
      fields.managerTShirtQuantity < 0 ||
      !Number.isInteger(fields.managerTShirtQuantity))
  ) {
    return "Manager t-shirt quantity must be 0 or more.";
  }
  if (
    fields.coachNumber &&
    !/^(\+\d{1,3}[- ]?)?\d{10}$/.test(fields.coachNumber)
  ) {
    return "Enter a valid coach number.";
  }
  if (
    fields.coachTShirtSize &&
    !Player.T_SHIRT_SIZES.includes(fields.coachTShirtSize)
  ) {
    return "Invalid coach t-shirt size.";
  }
  if (
    !Number.isFinite(fields.coachTShirtQuantity) ||
    fields.coachTShirtQuantity < 0 ||
    !Number.isInteger(fields.coachTShirtQuantity)
  ) {
    return "Coach t-shirt quantity must be 0 or more.";
  }
  for (const caretaker of fields.caretakers || []) {
    if (
      caretaker.number &&
      !/^(\+\d{1,3}[- ]?)?\d{10}$/.test(caretaker.number)
    ) {
      return "Enter a valid caretaker number.";
    }
    if (
      caretaker.gender &&
      !["male", "female", "other"].includes(caretaker.gender)
    ) {
      return "Invalid caretaker gender.";
    }
    if (
      caretaker.tShirtSize &&
      !Player.T_SHIRT_SIZES.includes(caretaker.tShirtSize)
    ) {
      return "Invalid caretaker t-shirt size.";
    }
    if (
      caretaker.tShirtSize &&
      (!Number.isFinite(caretaker.tShirtQuantity) ||
        caretaker.tShirtQuantity < 1 ||
        !Number.isInteger(caretaker.tShirtQuantity))
    ) {
      return "Caretaker t-shirt quantity must be at least 1.";
    }
  }
  if (fields.hasAccommodation && fields.accommodation) {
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
      select:
        "name address contactPersonName contactPersonNumber mapLocation active",
    })
    .populate({
      path: "caretakers.accommodation",
      select: "name address mapLocation active",
    })
    .populate({
      path: "playerAccommodations.accommodation",
      select: "name address mapLocation active",
    })
    .populate({
      path: "managerAccommodation",
      select: "name address mapLocation active",
    })
    .populate({
      path: "coachAccommodation",
      select: "name address mapLocation active",
    });

const populatePlayers = (query) =>
  populateTeamMeta(query).populate({
    path: "players",
    select:
      "firstName middleName lastName mobile dateOfBirth familyId yskNo tShirtSize tShirtQuantity gender region council photo photoHd aadharCard active",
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
  if (!canViewTeams(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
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
    const accommodationId = toObjectId(req.query.accommodation);
    if (accommodationId) filter.accommodation = accommodationId;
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
        { managerName: new RegExp(q, "i") },
        { contactPersonNumber: new RegExp(q, "i") },
        { managerNumber: new RegExp(q, "i") },
        { coachName: new RegExp(q, "i") },
        { coachNumber: new RegExp(q, "i") },
        { "caretakers.name": new RegExp(q, "i") },
        { "caretakers.number": new RegExp(q, "i") },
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
      data: await (async () => {
        const rows = data.map((row) => withFreshFileUrls(row));
        if (includePlayers) await attachRegionConvenors(rows);
        return rows;
      })(),
    });
  } catch (error) {
    console.error("team list failed", error);
    return res.status(500).json({ message: "Could not load teams." });
  }
});

router.get("/get-all-list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canViewTeams(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    // Picker/options only — never hydrate every team's full player roster.
    const data = await Team.find({ active: { $ne: false } })
      .select("teamName teamType region sport")
      .sort({ teamName: 1 })
      .lean();
    return res.status(200).json(
      data.map((row) => ({
        id: String(row._id),
        teamName: row.teamName,
        teamType: row.teamType,
        region: row.region,
        sport: row.sport ? String(row.sport) : "",
      })),
    );
  } catch (error) {
    console.error("team get-all-list failed", error);
    return res.status(500).json({ message: "Could not load teams." });
  }
});

router.get("/getInfo/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canViewTeams(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const row = await populatePlayers(Team.findById(req.params.id));
    if (!row) {
      return res.status(404).json({ message: "Team not found." });
    }
    const team = withFreshFileUrls(row);
    await attachRegionConvenors(team);
    return res.status(200).json(team);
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
      photoHd: Object.prototype.hasOwnProperty.call(req.body, "photoHd")
        ? req.body.photoHd
        : row.photoHd,
      caretakers: Object.prototype.hasOwnProperty.call(req.body, "caretakers")
        ? carryCaretakerAccommodation(
            normalizeCaretakers(req.body.caretakers),
            row.caretakers,
          )
        : row.caretakers,
    };
    const fields = pickTeamFields(merged);
    const invalid = await validateTeam(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }

    Object.assign(row, fields);
    row.playerAccommodations = await settlePlayerAccommodation(
      previous.playerAccommodations,
      {
        teamType: fields.teamType,
        hasAccommodation: fields.hasAccommodation,
        playerIds: fields.players,
      },
    );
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

// Assign (or clear) a team's accommodation. Staff + accommodation managers.
router.patch("/accommodation/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canManageAccommodation(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const row = await Team.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Team not found." });
    }

    const accommodationId = toObjectId(req.body?.accommodation);
    const note = String(req.body?.accommodationNote || "").trim();
    const hasAccommodation =
      req.body?.hasAccommodation === undefined
        ? Boolean(accommodationId)
        : toBoolean(req.body.hasAccommodation);

    const previous = row.toObject();
    if (!hasAccommodation) {
      row.hasAccommodation = false;
      row.accommodation = null;
      row.accommodationNote = "";
    } else if (accommodationId) {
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
      row.hasAccommodation = true;
      row.accommodation = null;
      row.accommodationNote = note;
    }

    const caretakerUpdates = Array.isArray(req.body?.caretakerAccommodations)
      ? req.body.caretakerAccommodations
      : null;
    const staffUpdates =
      req.body?.staffAccommodations && typeof req.body.staffAccommodations === "object"
        ? req.body.staffAccommodations
        : {};
    const playerUpdates = Array.isArray(req.body?.playerAccommodations)
      ? req.body.playerAccommodations
      : null;
    const requestedIds = [
      ...new Set(
        [
          ...(caretakerUpdates || []),
          ...(playerUpdates || []),
          ...STAFF_ROLES.map((role) => staffUpdates[role]).filter(Boolean),
        ]
          .map((item) => refId(item?.accommodation))
          .filter(Boolean),
      ),
    ];
    if (requestedIds.length) {
      const found = await Accommodation.find({
        _id: { $in: requestedIds },
        active: { $ne: false },
      })
        .select("_id")
        .lean();
      if (found.length !== requestedIds.length) {
        return res
          .status(400)
          .json({ message: "Selected separate accommodation was not found." });
      }
    }

    const staff = {
      managerGender: row.managerGender,
      coachGender: row.coachGender,
      managerAccommodation: row.managerAccommodation,
      managerAccommodationNote: row.managerAccommodationNote,
      coachAccommodation: row.coachAccommodation,
      coachAccommodationNote: row.coachAccommodationNote,
    };
    STAFF_ROLES.forEach((role) => {
      const update = staffUpdates[role];
      if (!update || typeof update !== "object") return;
      staff[`${role}Accommodation`] = refId(update.accommodation);
      staff[`${role}AccommodationNote`] = String(update.accommodationNote || "").trim();
    });
    Object.assign(
      row,
      settleStaffAccommodation(staff, {
        teamType: row.teamType,
        hasAccommodation: row.hasAccommodation,
      }),
    );

    const caretakers = (row.caretakers || []).map((item) =>
      typeof item?.toObject === "function" ? item.toObject() : { ...item },
    );
    if (caretakerUpdates) {
      caretakerUpdates.forEach((update) => {
        const index = Number(update?.index);
        if (!Number.isInteger(index) || !caretakers[index]) return;
        caretakers[index].accommodation = refId(update?.accommodation);
        caretakers[index].accommodationNote = String(
          update?.accommodationNote || "",
        ).trim();
      });
    }
    row.caretakers = settleCaretakerAccommodation(caretakers, {
      teamType: row.teamType,
      hasAccommodation: row.hasAccommodation,
    });

    const playerEntries = new Map(
      (row.playerAccommodations || []).map((entry) => [
        refId(entry.player),
        {
          player: refId(entry.player),
          accommodation: refId(entry.accommodation),
          accommodationNote: entry.accommodationNote || "",
        },
      ]),
    );
    (playerUpdates || []).forEach((update) => {
      const player = refId(update?.player);
      if (!player) return;
      playerEntries.set(player, {
        player,
        accommodation: refId(update?.accommodation),
        accommodationNote: String(update?.accommodationNote || "").trim(),
      });
    });
    row.playerAccommodations = await settlePlayerAccommodation(
      [...playerEntries.values()],
      {
        teamType: row.teamType,
        hasAccommodation: row.hasAccommodation,
        playerIds: row.players,
      },
    );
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
      message: !hasAccommodation
        ? "Accommodation removed."
        : accommodationId
          ? "Accommodation assigned."
          : "Accommodation location and note reset.",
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
