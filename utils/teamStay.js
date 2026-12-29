const mongoose = require("mongoose");

const STAFF_ROLES = ["manager", "coach"];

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

const named = (value) => Boolean(String(value || "").trim());

const toBoolean = (value) => value === true || value === "true";

/** A person needs a stay when the flag is on or a location is already assigned. */
const stayNeeds = (hasAccommodation, accommodation) =>
  toBoolean(hasAccommodation) || Boolean(refId(accommodation));

const normalizeStay = ({ hasAccommodation, accommodation, accommodationNote } = {}) => {
  if (!stayNeeds(hasAccommodation, accommodation)) {
    return { hasAccommodation: false, accommodation: null, accommodationNote: "" };
  }
  return {
    hasAccommodation: true,
    accommodation: refId(accommodation),
    accommodationNote: String(accommodationNote || "").trim(),
  };
};

const playerName = (player) =>
  [player?.firstName, player?.lastName]
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join(" ");

/**
 * Every player, manager, coach, and named caretaker on a team, with their stay.
 * `playersById` is optional and used when team.players are only ids.
 */
const listTeamPeople = (team, playersById = new Map()) => {
  const people = [];
  const managerName = String(team?.managerName || team?.contactPersonName || "").trim();
  if (managerName) {
    people.push({
      kind: "manager",
      role: "manager",
      name: managerName,
      number: String(team?.managerNumber || team?.contactPersonNumber || "").trim(),
      gender: team?.managerGender || "",
      ...normalizeStay({
        hasAccommodation: team?.managerHasAccommodation,
        accommodation: team?.managerAccommodation,
        accommodationNote: team?.managerAccommodationNote,
      }),
    });
  }
  if (named(team?.coachName)) {
    people.push({
      kind: "coach",
      role: "coach",
      name: String(team.coachName).trim(),
      number: String(team?.coachNumber || "").trim(),
      gender: team?.coachGender || "",
      ...normalizeStay({
        hasAccommodation: team?.coachHasAccommodation,
        accommodation: team?.coachAccommodation,
        accommodationNote: team?.coachAccommodationNote,
      }),
    });
  }
  (Array.isArray(team?.caretakers) ? team.caretakers : []).forEach((caretaker, index) => {
    if (!named(caretaker?.name)) return;
    people.push({
      kind: "caretaker",
      role: "caretaker",
      index,
      name: String(caretaker.name).trim(),
      number: String(caretaker?.number || "").trim(),
      gender: caretaker?.gender || "",
      ...normalizeStay(caretaker),
    });
  });

  const stays = new Map(
    (Array.isArray(team?.playerAccommodations) ? team.playerAccommodations : []).map(
      (entry) => [refId(entry?.player), entry],
    ),
  );
  (Array.isArray(team?.players) ? team.players : []).forEach((player) => {
    const id = refId(player);
    if (!id) return;
    const detail =
      player && typeof player === "object" && (player.firstName || player.lastName)
        ? player
        : playersById.get(id);
    const stay = stays.get(id) || {};
    people.push({
      kind: "player",
      role: "player",
      playerId: id,
      name: playerName(detail) || "Player",
      number: String(detail?.mobile || "").trim(),
      gender: detail?.gender || "",
      ...normalizeStay(stay),
    });
  });
  return people;
};

const teamNeedsAccommodation = (team) =>
  listTeamPeople(team).some((person) => person.hasAccommodation);

const accommodationMatch = (accommodationId) => ({
  $or: [
    { accommodation: accommodationId },
    { managerAccommodation: accommodationId },
    { coachAccommodation: accommodationId },
    { "caretakers.accommodation": accommodationId },
    { "playerAccommodations.accommodation": accommodationId },
  ],
});

/** Drop a deleted accommodation from every person on the team. */
const clearAccommodationIds = (team, ids) => {
  const banned = new Set((ids || []).map((id) => String(id)));
  const cleared = (stay) => {
    const id = refId(stay?.accommodation);
    if (!id || !banned.has(id)) return normalizeStay(stay);
    return { hasAccommodation: false, accommodation: null, accommodationNote: "" };
  };

  STAFF_ROLES.forEach((role) => {
    const next = cleared({
      hasAccommodation: team[`${role}HasAccommodation`],
      accommodation: team[`${role}Accommodation`],
      accommodationNote: team[`${role}AccommodationNote`],
    });
    team[`${role}HasAccommodation`] = next.hasAccommodation;
    team[`${role}Accommodation`] = next.accommodation;
    team[`${role}AccommodationNote`] = next.accommodationNote;
  });

  team.caretakers = (team.caretakers || []).map((caretaker) => {
    const item =
      typeof caretaker?.toObject === "function" ? caretaker.toObject() : { ...caretaker };
    return { ...item, ...cleared(item) };
  });

  team.playerAccommodations = (team.playerAccommodations || [])
    .map((entry) => {
      const item = typeof entry?.toObject === "function" ? entry.toObject() : { ...entry };
      return {
        player: refId(item.player),
        ...cleared(item),
      };
    })
    .filter((entry) => entry.player && entry.hasAccommodation);

  const legacyId = refId(team.accommodation);
  if (legacyId && banned.has(legacyId)) {
    team.accommodation = null;
    team.accommodationNote = "";
  }
  team.hasAccommodation = teamNeedsAccommodation(team);
};

module.exports = {
  STAFF_ROLES,
  refId,
  named,
  stayNeeds,
  normalizeStay,
  listTeamPeople,
  teamNeedsAccommodation,
  accommodationMatch,
  clearAccommodationIds,
};
