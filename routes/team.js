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
const {
  STAFF_ROLES,
  normalizeStay,
  teamNeedsAccommodation,
  accommodationMatch,
} = require("../utils/teamStay");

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
        hasAccommodation: Boolean(item?.hasAccommodation) || Boolean(item?.accommodation),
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
          hasAccommodation:
            Boolean(saved.hasAccommodation) || Boolean(refId(saved.accommodation)),
          accommodation: refId(saved.accommodation),
          accommodationNote: saved.accommodationNote || "",
        }
      : item;
  });
};

/** Keep each caretaker's own stay. Team edits do not assign accommodation. */
const settleCaretakerAccommodation = (caretakers) =>
  (caretakers || []).map((item) => ({
    ...item,
    ...normalizeStay(item),
  }));

/** Keep the manager and coach stays already saved on the team. */
const settleStaffAccommodation = (source) =>
  Object.fromEntries(
    STAFF_ROLES.flatMap((role) => {
      const stay = normalizeStay({
        hasAccommodation: source?.[`${role}HasAccommodation`],
        accommodation: source?.[`${role}Accommodation`],
        accommodationNote: source?.[`${role}AccommodationNote`],
      });
      return [
        [`${role}HasAccommodation`, stay.hasAccommodation],
        [`${role}Accommodation`, stay.accommodation],
        [`${role}AccommodationNote`, stay.accommodationNote],
      ];
    }),
  );

/** Keep stays for players still on the team, including a need with no location yet. */
const settlePlayerAccommodation = (entries, playerIds) => {
  const teamPlayerIds = new Set((playerIds || []).map(refId).filter(Boolean));
  const byPlayer = new Map();
  (entries || []).forEach((entry) => {
    const player = refId(entry?.player);
    if (!player || !teamPlayerIds.has(player)) return;
    const stay = normalizeStay(entry);
    if (!stay.hasAccommodation) return;
    byPlayer.set(player, { player, ...stay });
  });
  return [...byPlayer.values()];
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
    .map((entry) => {
      const stay = normalizeStay(entry);
      return {
        player: refId(entry?.player),
        hasAccommodation: stay.hasAccommodation,
        accommodation: publicCaretakerAccommodation(entry?.accommodation),
        accommodationNote: stay.accommodationNote,
      };
    })
    .filter((entry) => entry.player && entry.hasAccommodation);
  STAFF_ROLES.forEach((role) => {
    const stay = normalizeStay({
      hasAccommodation: data[`${role}HasAccommodation`],
      accommodation: data[`${role}Accommodation`],
      accommodationNote: data[`${role}AccommodationNote`],
    });
    data[`${role}HasAccommodation`] = stay.hasAccommodation;
    data[`${role}Accommodation`] = publicCaretakerAccommodation(
      data[`${role}Accommodation`],
    );
    data[`${role}AccommodationNote`] = stay.accommodationNote;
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
  data.caretakers = normalizeCaretakers(data.caretakers).map((item) => {
    const stay = normalizeStay(item);
    return {
      ...item,
      hasAccommodation: stay.hasAccommodation,
      accommodation: publicCaretakerAccommodation(item.accommodation),
      accommodationNote: stay.accommodationNote,
      genderMismatch: isCaretakerGenderMismatch(data.teamType, item.gender),
    };
  });
  data.hasAccommodation = teamNeedsAccommodation(data) || Boolean(data.hasAccommodation);
  if (!data.hasAccommodation) {
    data.accommodation = null;
    data.accommodationNote = "";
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
  const base = pickBaseTeamFields(body);
  const fields = {
    ...base,
    caretakers: settleCaretakerAccommodation(base.caretakers),
    ...settleStaffAccommodation(body),
    accommodation: null,
    accommodationNote: "",
  };
  fields.hasAccommodation = teamNeedsAccommodation(fields);
  return fields;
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
    const and = [];
    const accommodationId = toObjectId(req.query.accommodation);
    if (accommodationId) and.push(accommodationMatch(accommodationId));
    if (req.query.q) {
      const q = escapeRegex(String(req.query.q).trim());
      const matchingSports = await Sport.find({
        sportName: new RegExp(q, "i"),
      })
        .select("_id")
        .lean();
      and.push({
        $or: [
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
        ],
      });
    }
    if (and.length) filter.$and = and;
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

const accommodationLabel = (value) => {
  if (!value || typeof value !== "object") return "";
  return String(value.name || "").trim();
};

const memberHasName = (value) => String(value || "").trim().length > 0;

const matchesAny = (value, selected) => {
  if (!selected.length) return true;
  const current = String(value || "").trim().toLowerCase();
  return selected.some((item) => item.toLowerCase() === current);
};

const otherMemberMatchesSearch = (row, q) => {
  if (!q) return true;
  const haystack = [
    row.name,
    row.mobile,
    row.role,
    row.teamName,
    row.region,
    row.council,
    row.sportName,
    row.gender,
    row.tShirtSize,
    row.accommodation,
  ]
    .map((item) => String(item || "").toLowerCase())
    .join(" ");
  return haystack.includes(q);
};

const pushOtherMember = (rows, member) => {
  const name = String(member.name || "").trim();
  if (!name) return;
  rows.push({
    ...member,
    name,
    mobile: String(member.mobile || "").trim(),
    gender: String(member.gender || "").trim().toLowerCase(),
    tShirtSize: String(member.tShirtSize || "").trim().toUpperCase(),
  });
};

const playerNameMatches = (player, name) => {
  const target = String(name || "")
    .trim()
    .toLowerCase();
  if (!target || !player || typeof player !== "object") return false;
  const display = playerDisplayName(player).toLowerCase();
  const legacy = `${player.firstName || ""} ${player.lastName || ""}`
    .trim()
    .toLowerCase();
  return display === target || legacy === target;
};

const findTeamPlayerByName = (team, name) =>
  (Array.isArray(team?.players) ? team.players : []).find(
    (player) => player && player.active !== false && playerNameMatches(player, name),
  ) || null;

const playerStay = (team, playerId) => {
  const entry = (Array.isArray(team?.playerAccommodations)
    ? team.playerAccommodations
    : []
  ).find(
    (item) =>
      String(item?.player?._id || item?.player || "") === String(playerId || ""),
  );
  return {
    accommodation: accommodationLabel(entry?.accommodation),
    accommodationNote: String(entry?.accommodationNote || "").trim(),
  };
};

const pushLeaderMember = (rows, team, base, role, roleOrder, name) => {
  if (!memberHasName(name)) return;
  const player = findTeamPlayerByName(team, name);
  const stay = player ? playerStay(team, player._id || player.id) : {};
  pushOtherMember(rows, {
    id: `${base.teamId}-${role.toLowerCase().replace(/\s+/g, "-")}`,
    role,
    roleOrder,
    name: player ? playerDisplayName(player) : name,
    mobile: player?.mobile,
    gender: player?.gender,
    tShirtSize: player?.tShirtSize,
    tShirtQuantity: player?.tShirtQuantity,
    accommodation: stay.accommodation || "",
    accommodationNote: stay.accommodationNote || "",
    ...base,
  });
};

const flattenOtherMembers = (team) => {
  const teamId = String(team._id || team.id || "");
  const base = {
    teamId,
    teamName: String(team.teamName || "").trim(),
    region: String(team.region || "").trim(),
    council: String(team.council || "").trim(),
    sportName: String(team.sport?.sportName || "").trim(),
  };
  const rows = [];
  pushLeaderMember(rows, team, base, "Captain", 1, team.captain);
  pushLeaderMember(rows, team, base, "Vice Captain", 2, team.viceCaptain);
  pushOtherMember(rows, {
    id: `${teamId}-manager`,
    role: "Manager",
    roleOrder: 3,
    name: team.managerName || team.contactPersonName,
    mobile: team.managerNumber || team.contactPersonNumber,
    gender: team.managerGender,
    tShirtSize: team.managerTShirtSize,
    tShirtQuantity: team.managerTShirtQuantity,
    accommodation: accommodationLabel(team.managerAccommodation),
    accommodationNote: team.managerAccommodationNote || "",
    ...base,
  });
  if (memberHasName(team.coachName)) {
    pushOtherMember(rows, {
      id: `${teamId}-coach`,
      role: "Coach",
      roleOrder: 4,
      name: team.coachName,
      mobile: team.coachNumber,
      gender: team.coachGender,
      tShirtSize: team.coachTShirtSize || "M",
      tShirtQuantity: team.coachTShirtQuantity,
      accommodation: accommodationLabel(team.coachAccommodation),
      accommodationNote: team.coachAccommodationNote || "",
      ...base,
    });
  }
  (Array.isArray(team.caretakers) ? team.caretakers : []).forEach(
    (caretaker, index) => {
      pushOtherMember(rows, {
        id: `${teamId}-caretaker-${index}`,
        role: "Caretaker",
        roleOrder: 5,
        name: caretaker?.name,
        mobile: caretaker?.number,
        gender: caretaker?.gender,
        tShirtSize: caretaker?.tShirtSize,
        tShirtQuantity: caretaker?.tShirtQuantity,
        accommodation: accommodationLabel(caretaker?.accommodation),
        accommodationNote: caretaker?.accommodationNote || "",
        ...base,
      });
    },
  );
  return rows;
};

router.get("/other-members", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const filter = { active: { $ne: false } };
    const regions = queryList(req.query.region);
    const councils = queryList(req.query.council);
    if (regions.length) filter.region = matchAny(regions);
    if (councils.length) filter.council = matchAny(councils);
    const teams = await Team.find(filter)
      .select(
        "teamName region council sport captain viceCaptain players playerAccommodations managerName contactPersonName managerNumber contactPersonNumber managerGender managerTShirtSize managerTShirtQuantity managerAccommodation managerAccommodationNote coachName coachNumber coachGender coachTShirtSize coachTShirtQuantity coachAccommodation coachAccommodationNote caretakers",
      )
      .populate({ path: "sport", select: "sportName" })
      .populate({
        path: "players",
        select: "firstName middleName lastName mobile gender tShirtSize tShirtQuantity yskNo active",
        match: { active: { $ne: false } },
      })
      .populate({ path: "playerAccommodations.accommodation", select: "name" })
      .populate({ path: "managerAccommodation", select: "name" })
      .populate({ path: "coachAccommodation", select: "name" })
      .populate({ path: "caretakers.accommodation", select: "name" })
      .lean();
    const genders = queryList(req.query.gender);
    const tShirtSizes = queryList(req.query.tShirtSize).map((item) =>
      item.toUpperCase(),
    );
    const roles = queryList(req.query.role);
    const q = String(req.query.q || "")
      .trim()
      .toLowerCase();
    const members = teams
      .flatMap(flattenOtherMembers)
      .filter(
        (row) =>
          matchesAny(row.role, roles) &&
          matchesAny(row.gender, genders) &&
          matchesAny(row.tShirtSize, tShirtSizes) &&
          otherMemberMatchesSearch(row, q),
      )
      .sort((a, b) => {
        const region = String(a.region).localeCompare(String(b.region));
        if (region) return region;
        const team = String(a.teamName).localeCompare(String(b.teamName));
        if (team) return team;
        if (a.roleOrder !== b.roleOrder) return a.roleOrder - b.roleOrder;
        return String(a.name).localeCompare(String(b.name));
      });
    const total = members.length;
    const skip = (page - 1) * limit;
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: members.slice(skip, skip + limit),
    });
  } catch (error) {
    console.error("team other members failed", error);
    return res.status(500).json({ message: "Could not load other members." });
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
      managerHasAccommodation: row.managerHasAccommodation,
      managerAccommodation: row.managerAccommodation,
      managerAccommodationNote: row.managerAccommodationNote,
      coachHasAccommodation: row.coachHasAccommodation,
      coachAccommodation: row.coachAccommodation,
      coachAccommodationNote: row.coachAccommodationNote,
    };
    const fields = pickTeamFields(merged);
    fields.playerAccommodations = settlePlayerAccommodation(
      previous.playerAccommodations,
      fields.players,
    );
    fields.hasAccommodation = teamNeedsAccommodation(fields);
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

    const members = Array.isArray(req.body?.members) ? req.body.members : [];
    if (!members.length) {
      return res.status(400).json({ message: "Select at least one person." });
    }

    const accommodationId = toObjectId(req.body?.accommodation);
    const note = String(req.body?.accommodationNote || "").trim();
    const hasAccommodation =
      req.body?.hasAccommodation === undefined
        ? Boolean(accommodationId)
        : toBoolean(req.body.hasAccommodation);
    const stay = normalizeStay({
      hasAccommodation,
      accommodation: hasAccommodation ? accommodationId : null,
      accommodationNote: hasAccommodation ? note : "",
    });

    if (stay.hasAccommodation && stay.accommodation) {
      const accommodation = await Accommodation.findById(stay.accommodation);
      if (!accommodation || accommodation.active === false) {
        return res
          .status(400)
          .json({ message: "Selected accommodation was not found." });
      }
    }

    const previous = row.toObject();
    const playerIds = new Set((row.players || []).map(refId).filter(Boolean));
    const caretakers = (row.caretakers || []).map((item) =>
      typeof item?.toObject === "function" ? item.toObject() : { ...item },
    );
    const playerEntries = new Map(
      (row.playerAccommodations || []).map((entry) => [
        refId(entry.player),
        {
          player: refId(entry.player),
          ...normalizeStay(entry),
        },
      ]),
    );

    for (const member of members) {
      const kind = String(member?.kind || member?.role || "").trim().toLowerCase();
      if (kind === "manager" || kind === "coach") {
        const named =
          kind === "manager"
            ? String(row.managerName || row.contactPersonName || "").trim()
            : String(row.coachName || "").trim();
        if (!named) {
          return res.status(400).json({ message: `This team has no ${kind}.` });
        }
        row[`${kind}HasAccommodation`] = stay.hasAccommodation;
        row[`${kind}Accommodation`] = stay.accommodation;
        row[`${kind}AccommodationNote`] = stay.accommodationNote;
        continue;
      }
      if (kind === "caretaker") {
        const index = Number(member?.index);
        if (!Number.isInteger(index) || !caretakers[index]) {
          return res.status(400).json({ message: "Caretaker was not found." });
        }
        caretakers[index] = { ...caretakers[index], ...stay };
        continue;
      }
      if (kind === "player") {
        const player = refId(member?.player || member?.playerId);
        if (!player || !playerIds.has(player)) {
          return res.status(400).json({ message: "Player was not found on this team." });
        }
        if (stay.hasAccommodation) {
          playerEntries.set(player, { player, ...stay });
        } else {
          playerEntries.delete(player);
        }
        continue;
      }
      return res.status(400).json({ message: "Select a player, manager, coach, or caretaker." });
    }

    row.caretakers = settleCaretakerAccommodation(caretakers);
    row.playerAccommodations = settlePlayerAccommodation(
      [...playerEntries.values()],
      row.players,
    );
    row.accommodation = null;
    row.accommodationNote = "";
    row.hasAccommodation = teamNeedsAccommodation(row);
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
      message: !stay.hasAccommodation
        ? "Accommodation removed."
        : stay.accommodation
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
