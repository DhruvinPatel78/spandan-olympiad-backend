const mongoose = require("mongoose");
const Team = require("../models/team");
const Player = require("../models/player");
const Visitor = require("../models/visitor");
const PaidVisitor = require("../models/paidVisitor");
const Accommodation = require("../models/accommodation");
const { listTeamPeople, refId } = require("./teamStay");
const { resolveFileUrl } = require("./r2");

const REGION_LABELS = {
  CENTRAL: "CENTRAL - Yuvasangh",
  TAP: "TAP - TELANGANA AP REGION",
  CGR: "CGR - CHHATTISGRAH REGION",
  NCR: "NCR - NAVCHETAN REGION",
  DKR: "DKR - DAKSHIN KARNATAKA REGION",
  KCR: "KCR - KUTCH REGION",
  MPR: "MPR - MADHYA PRADESH REGION",
  MMR: "MMR - MADHYA MAHARASHTRA REGION",
  KVR: "KVR - KARNAVATI REGION",
  MUR: "MUR - MUMBAI REGION",
  SBR: "SBR - SABAR REGION",
  UBR: "UBR - UTTAR BHARAT REGION",
  ORR: "ORR - ORISSA REGION",
  SVR: "SVR - SWAMI VIVEKANAND REGION",
  SPR: "SPR - SARDAR PATEL REGION",
  DBR: "DBR - DAKSHIN BHARAT REGION",
  VDR: "VDR - VIDARBH REGION",
  UGR: "UGR - UTTAR GUJARAT REGION",
  FRR: "FRR - FOREIGN REGION",
  CSR: "CSR - SHREE CHHATRAPATI SHIVAJI MAHARAJ REGION",
  DMG: "DMG - DAKSHIN MAHARASHTRA GOA REGION",
  DGR: "DGR - DAKSHIN GUJARAT REGION",
  UKR: "UKR - UTTAR KARNATAKA REGION",
  SUR: "SUR - SAURASHTRA REGION",
  KPR: "KPR - KUTCH PURVA REGION",
};

const TYPE_ORDER = {
  player: 1,
  manager: 2,
  coach: 3,
  caretaker: 4,
  karykarta: 5,
  visitor: 6,
};

const TYPE_LABELS = {
  player: "Player",
  manager: "Manager",
  coach: "Coach",
  caretaker: "Caretaker",
  karykarta: "Karykarta",
  visitor: "Visitor",
};

const STAY_POPULATE = "name address contactPersonName contactPersonNumber mapLocation";

const queryList = (value) => {
  const raw = Array.isArray(value) ? value : String(value || "").split(",");
  return [...new Set(raw.map((item) => String(item).trim()).filter(Boolean))];
};

const text = (value) => String(value || "").trim();

const lower = (value) => text(value).toLowerCase();

const playerFullName = (player) =>
  [player?.firstName, player?.middleName, player?.lastName]
    .map((part) => text(part))
    .filter(Boolean)
    .join(" ");

const regionAliases = (codes = []) => {
  const values = [];
  codes.forEach((code) => {
    const key = text(code).toUpperCase();
    if (!key) return;
    values.push(key);
    const label = REGION_LABELS[key];
    if (!label) {
      values.push(text(code));
      return;
    }
    values.push(label);
    const namePart = label.split(" - ").slice(1).join(" - ").trim();
    if (namePart) values.push(namePart);
  });
  return [...new Set(values.map(lower).filter(Boolean))];
};

const regionMatches = (stored, aliases) => {
  if (!aliases.length) return true;
  const value = lower(stored);
  if (!value) return false;
  return aliases.some(
    (alias) => value === alias || value.includes(alias) || alias.includes(value),
  );
};

const stayDetails = (stay) => {
  const accommodation = stay && typeof stay === "object" ? stay : null;
  const id = refId(accommodation) || refId(stay);
  if (!id) {
    return {
      id: "",
      name: "",
      address: "",
      accommodationNote: "",
      mapLocation: "",
      contactPersonName: "",
      contactPersonNumber: "",
    };
  }
  return {
    id,
    name: text(accommodation?.name),
    address: text(accommodation?.address),
    accommodationNote: "",
    mapLocation: text(accommodation?.mapLocation),
    contactPersonName: text(accommodation?.contactPersonName),
    contactPersonNumber: text(accommodation?.contactPersonNumber),
  };
};

const withNote = (details, note) => ({
  ...details,
  accommodationNote: text(note),
});

const rowTypeLabel = (kind, designation) => {
  if (kind === "karykarta") return text(designation) || "Karykarta";
  return TYPE_LABELS[kind] || kind;
};

const digitsOnly = (value) => String(value || "").replace(/\D/g, "");

const matchesSearch = (row, q) => {
  if (!q) return true;
  const haystack = [
    row.name,
    row.familyId,
    row.yskNo,
    row.mobile,
    row.gender,
    row.region,
    row.type,
    row.memberType,
    row.accommodation?.name,
    row.accommodation?.address,
    row.accommodation?.accommodationNote,
  ]
    .map(lower)
    .join(" ");
  if (haystack.includes(q)) return true;
  const queryDigits = digitsOnly(q);
  if (queryDigits.length < 3) return false;
  return [row.familyId, row.yskNo, row.mobile].some((value) =>
    digitsOnly(value).includes(queryDigits),
  );
};

const matchesIdentitySearch = (row, q) => {
  if (!q) return false;
  if (lower(row.name).includes(q) || lower(row.familyId).includes(q)) return true;
  const queryDigits = digitsOnly(q);
  if (queryDigits.length < 3) return false;
  return [row.familyId, row.mobile].some((value) =>
    digitsOnly(value).includes(queryDigits),
  );
};

const teamStayMap = (team) => {
  const players = new Map(
    (Array.isArray(team?.players) ? team.players : [])
      .filter((player) => player && typeof player === "object")
      .map((player) => [String(player._id || player.id), player]),
  );
  return players;
};

const buildTeamRows = (teams = []) => {
  const rows = [];
  const assignedPlayerIds = new Set();

  teams.forEach((team) => {
    const teamId = String(team._id || team.id || "");
    const playersById = teamStayMap(team);
    listTeamPeople(team, playersById).forEach((person) => {
      const player = person.playerId ? playersById.get(person.playerId) : null;
      if (person.kind === "player") {
        if (!player || player.active === false) return;
        assignedPlayerIds.add(person.playerId);
      }
      const name =
        person.kind === "player"
          ? playerFullName(player) || person.name
          : person.name;
      if (!text(name)) return;
      const staySource =
        person.kind === "player"
          ? (team.playerAccommodations || []).find(
              (entry) => refId(entry?.player) === person.playerId,
            )
          : person.kind === "caretaker"
            ? (team.caretakers || [])[person.index]
            : person.kind === "manager"
              ? { accommodation: team.managerAccommodation }
              : { accommodation: team.coachAccommodation };
      rows.push({
        id: `${teamId}:${person.kind}${
          person.kind === "player"
            ? `:${person.playerId}`
            : person.kind === "caretaker"
              ? `:${person.index}`
              : ""
        }`,
        name,
        familyId: person.kind === "player" ? text(player?.familyId) : "",
        yskNo: person.kind === "player" ? text(player?.yskNo) : "",
        mobile: text(person.number),
        gender: text(person.gender),
        region: text(team.region || player?.region),
        memberType: person.kind,
        type: rowTypeLabel(person.kind),
        typeOrder: TYPE_ORDER[person.kind] || 9,
        teamId,
        teamName: text(team.teamName),
        hasAccommodation: Boolean(person.hasAccommodation),
        accommodation: withNote(
          stayDetails(staySource?.accommodation || person.accommodation),
          person.accommodationNote,
        ),
      });
    });
  });

  return { rows, assignedPlayerIds };
};

const buildUnassignedPlayerRows = (players = [], assignedPlayerIds) =>
  players
    .filter((player) => !assignedPlayerIds.has(String(player._id)))
    .map((player) => ({
      id: `player:${String(player._id)}`,
      name: playerFullName(player) || "Player",
      familyId: text(player.familyId),
      yskNo: text(player.yskNo),
      mobile: text(player.mobile),
      gender: text(player.gender),
      region: text(player.region),
      memberType: "player",
      type: "Player",
      typeOrder: TYPE_ORDER.player,
      hasAccommodation: false,
      accommodation: withNote(stayDetails(null), ""),
    }));

const visitorStay = (visitor) => {
  const details = withNote(stayDetails(visitor?.accommodation), visitor?.accommodationNote);
  const hasAccommodation =
    visitor?.hasAccommodation === true || Boolean(details.id);
  return { hasAccommodation, accommodation: details };
};

const buildVisitorRows = (visitors = [], kind) =>
  visitors
    .map((visitor) => {
      const name = text(visitor.memberName);
      if (!name) return null;
      const stay = visitorStay(visitor);
      return {
        id: `${kind}:${String(visitor._id)}`,
        name,
        familyId: text(visitor.familyId),
        yskNo: "",
        mobile: text(visitor.mobileNo),
        gender: "",
        region: text(visitor.regionName),
        memberType: kind,
        orgType: text(visitor.memberType).toUpperCase(),
        type: rowTypeLabel(kind, visitor.membersDesignation),
        typeOrder: TYPE_ORDER[kind],
        hasAccommodation: stay.hasAccommodation,
        accommodation: stay.accommodation,
      };
    })
    .filter(Boolean);

const matchesAny = (value, selected) => {
  if (!selected.length) return true;
  const current = lower(value);
  return selected.some((item) => lower(item) === current);
};

const filterRows = (rows, query = {}) => {
  const regions = regionAliases(queryList(query.region));
  const types = queryList(query.type).map((item) => lower(item));
  const genders = queryList(query.gender).map((item) => lower(item));
  const accommodations = queryList(query.accommodation);
  const q = lower(query.q);

  return rows.filter((row) => {
    if (!regionMatches(row.region, regions)) return false;
    if (types.length && !types.includes(lower(row.memberType))) return false;
    if (genders.length && !matchesAny(row.gender, genders)) return false;
    if (
      accommodations.length &&
      !accommodations.includes(String(row.accommodation?.id || ""))
    ) {
      return false;
    }
    return matchesSearch(row, q);
  });
};

const sortRows = (rows) =>
  [...rows].sort((a, b) => {
    const region = String(a.region || "").localeCompare(String(b.region || ""));
    if (region) return region;
    const name = String(a.name || "").localeCompare(String(b.name || ""), undefined, {
      sensitivity: "base",
    });
    if (name) return name;
    return (a.typeOrder || 9) - (b.typeOrder || 9);
  });

const loadPublicAccommodationRows = async () => {
  const [teams, players, visitors, paidVisitors] = await Promise.all([
    Team.find({ active: { $ne: false } })
      .select(
        "teamName region players managerName contactPersonName managerNumber contactPersonNumber managerGender managerHasAccommodation managerAccommodation managerAccommodationNote coachName coachNumber coachGender coachHasAccommodation coachAccommodation coachAccommodationNote caretakers playerAccommodations",
      )
      .populate({
        path: "players",
        select: "firstName middleName lastName gender region familyId yskNo mobile active",
        match: { active: { $ne: false } },
      })
      .populate({ path: "managerAccommodation", select: STAY_POPULATE })
      .populate({ path: "coachAccommodation", select: STAY_POPULATE })
      .populate({ path: "caretakers.accommodation", select: STAY_POPULATE })
      .populate({
        path: "playerAccommodations.accommodation",
        select: STAY_POPULATE,
      })
      .lean(),
    Player.find({ active: { $ne: false } })
      .select("firstName middleName lastName gender region familyId yskNo mobile")
      .lean(),
    Visitor.find()
      .select("memberName familyId mobileNo regionName memberType membersDesignation hasAccommodation accommodation accommodationNote")
      .populate({ path: "accommodation", select: STAY_POPULATE })
      .lean(),
    PaidVisitor.find()
      .select("memberName familyId mobileNo regionName hasAccommodation accommodation accommodationNote")
      .populate({ path: "accommodation", select: STAY_POPULATE })
      .lean(),
  ]);

  const { rows: teamRows, assignedPlayerIds } = buildTeamRows(teams);
  return [
    ...teamRows,
    ...buildUnassignedPlayerRows(players, assignedPlayerIds),
    ...buildVisitorRows(visitors, "karykarta"),
    ...buildVisitorRows(paidVisitors, "visitor"),
  ];
};

const listPublicAccommodations = async (query = {}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
  const rows = sortRows(filterRows(await loadPublicAccommodationRows(), query));
  const total = rows.length;
  const skip = (page - 1) * limit;
  return {
    total,
    page,
    totalPages: Math.ceil(total / limit) || 1,
    data: rows
      .slice(skip, skip + limit)
      .map(({ typeOrder, mobile, yskNo, orgType, ...row }) => row),
  };
};

const paginateRows = (rows, query = {}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
  const total = rows.length;
  const skip = (page - 1) * limit;
  return {
    total,
    page,
    totalPages: Math.ceil(total / limit) || 1,
    data: rows.slice(skip, skip + limit),
  };
};

const isYuvasangh = (value) => text(value).toUpperCase() === "YUVASANGH";

const loadPublicVisitorRows = async (kind) => {
  if (kind === "visitor") {
    const paidVisitors = await PaidVisitor.find()
      .select(
        "memberName familyId mobileNo regionName hasAccommodation accommodation accommodationNote",
      )
      .populate({ path: "accommodation", select: STAY_POPULATE })
      .lean();
    return buildVisitorRows(paidVisitors, "visitor");
  }

  const visitors = await Visitor.find({ memberType: /^YUVASANGH$/i })
    .select(
      "memberName familyId mobileNo regionName memberType membersDesignation hasAccommodation accommodation accommodationNote",
    )
    .populate({ path: "accommodation", select: STAY_POPULATE })
    .lean();
  return buildVisitorRows(
    visitors.filter((visitor) => isYuvasangh(visitor.memberType)),
    "karykarta",
  );
};

const listPublicPeopleByKind = async (kind, query = {}) => {
  const rows = sortRows(
    filterRows(await loadPublicVisitorRows(kind), { ...query, type: kind }),
  );
  const paged = paginateRows(rows, query);
  return {
    ...paged,
    data: paged.data.map(({ typeOrder, mobile, yskNo, orgType, ...row }) => row),
  };
};

const loadPublicHubPeople = async () => {
  const [teams, visitors, karykartas] = await Promise.all([
    Team.find({ active: { $ne: false } })
      .select(
        "teamName region players managerName contactPersonName managerNumber contactPersonNumber managerGender managerHasAccommodation managerAccommodation managerAccommodationNote coachName coachNumber coachGender coachHasAccommodation coachAccommodation coachAccommodationNote caretakers playerAccommodations",
      )
      .populate({
        path: "players",
        select: "firstName middleName lastName gender region familyId yskNo mobile active",
        match: { active: { $ne: false } },
      })
      .populate({ path: "managerAccommodation", select: STAY_POPULATE })
      .populate({ path: "coachAccommodation", select: STAY_POPULATE })
      .populate({ path: "caretakers.accommodation", select: STAY_POPULATE })
      .populate({
        path: "playerAccommodations.accommodation",
        select: STAY_POPULATE,
      })
      .lean(),
    loadPublicVisitorRows("visitor"),
    loadPublicVisitorRows("karykarta"),
  ]);
  const { rows: teamRows } = buildTeamRows(teams);
  return [...teamRows, ...visitors, ...karykartas];
};

const searchPublicAccommodationPeople = async (query = {}) => {
  const q = lower(query.q);
  if (!q) {
    return { total: 0, page: 1, totalPages: 1, data: [] };
  }
  const rows = sortRows(
    (await loadPublicHubPeople()).filter((row) => matchesIdentitySearch(row, q)),
  );
  const paged = paginateRows(rows, query);
  return {
    ...paged,
    data: paged.data.map(
      ({ typeOrder, mobile, yskNo, orgType, ...row }) => row,
    ),
  };
};

const fileUrl = (file) => {
  const awsId = text(file?.awsId);
  if (awsId) return resolveFileUrl(awsId) || text(file?.url);
  return text(file?.url);
};

const teamPhotoUrl = (team) => fileUrl(team?.photo) || fileUrl(team?.photoHd);

const playerPhotoUrl = (player) => fileUrl(player?.photo) || fileUrl(player?.photoHd);

const teamMemberSearchValues = (team) => {
  const values = [team.teamName, team.region];
  const playersById = teamStayMap(team);
  listTeamPeople(team, playersById).forEach((person) => {
    const player = person.playerId ? playersById.get(person.playerId) : null;
    values.push(
      person.kind === "player" ? playerFullName(player) || person.name : person.name,
      person.number,
      player?.familyId,
      player?.yskNo,
      player?.mobile,
    );
  });
  return values;
};

const matchesTeamSearch = (team, q) => {
  if (!q) return true;
  const values = teamMemberSearchValues(team);
  const haystack = values.map(lower).join(" ");
  if (haystack.includes(q)) return true;
  const queryDigits = digitsOnly(q);
  if (queryDigits.length < 3) return false;
  return values.some((value) => digitsOnly(value).includes(queryDigits));
};

const namedCaretakerCount = (team) =>
  (Array.isArray(team?.caretakers) ? team.caretakers : []).filter((caretaker) =>
    text(caretaker?.name),
  ).length;

const teamMemberCount = (team) => {
  const players = (Array.isArray(team?.players) ? team.players : []).filter(
    (player) => player && player.active !== false,
  ).length;
  const manager = text(team?.managerName || team?.contactPersonName) ? 1 : 0;
  const coach = text(team?.coachName) ? 1 : 0;
  return players + manager + coach + namedCaretakerCount(team);
};

const loadPublicTeams = async () =>
  Team.find({ active: { $ne: false } })
    .select(
      "teamName region photo photoHd players managerName contactPersonName managerNumber contactPersonNumber coachName coachNumber caretakers",
    )
    .populate({
      path: "players",
      select: "firstName middleName lastName familyId yskNo mobile active",
      match: { active: { $ne: false } },
    })
    .lean();

const sortTeams = (teams) =>
  [...teams].sort((a, b) => {
    const region = String(a.region || "").localeCompare(String(b.region || ""));
    if (region) return region;
    return String(a.teamName || "").localeCompare(String(b.teamName || ""), undefined, {
      sensitivity: "base",
    });
  });

const listPublicAccommodationTeams = async (query = {}) => {
  const regions = regionAliases(queryList(query.region));
  const q = lower(query.q);
  const teams = sortTeams(
    (await loadPublicTeams()).filter((team) => {
      if (!regionMatches(team.region, regions)) return false;
      return matchesTeamSearch(team, q);
    }),
  ).map((team) => ({
    id: String(team._id),
    teamName: text(team.teamName) || "Team",
    region: text(team.region),
    logo: teamPhotoUrl(team),
    memberCount: teamMemberCount(team),
  }));
  return paginateRows(teams, query);
};

const stayForPerson = (person, team, playersById) => {
  const staySource =
    person.kind === "player"
      ? (team.playerAccommodations || []).find(
          (entry) => refId(entry?.player) === person.playerId,
        )
      : person.kind === "caretaker"
        ? (team.caretakers || [])[person.index]
        : person.kind === "manager"
          ? { accommodation: team.managerAccommodation }
          : { accommodation: team.coachAccommodation };
  return {
    hasAccommodation: Boolean(person.hasAccommodation),
    accommodation: withNote(
      stayDetails(staySource?.accommodation || person.accommodation),
      person.accommodationNote,
    ),
  };
};

const getPublicAccommodationTeam = async (teamId) => {
  if (!mongoose.Types.ObjectId.isValid(teamId)) return null;
  const team = await Team.findOne({ _id: teamId, active: { $ne: false } })
    .select(
      "teamName region photo photoHd players managerName contactPersonName managerHasAccommodation managerAccommodation managerAccommodationNote coachName coachHasAccommodation coachAccommodation coachAccommodationNote caretakers playerAccommodations",
    )
    .populate({
      path: "players",
      select: "firstName middleName lastName familyId region photo photoHd active",
      match: { active: { $ne: false } },
    })
    .populate({ path: "managerAccommodation", select: STAY_POPULATE })
    .populate({ path: "coachAccommodation", select: STAY_POPULATE })
    .populate({ path: "caretakers.accommodation", select: STAY_POPULATE })
    .populate({
      path: "playerAccommodations.accommodation",
      select: STAY_POPULATE,
    })
    .lean();
  if (!team) return null;

  const playersById = teamStayMap(team);
  const members = listTeamPeople(team, playersById)
    .map((person) => {
      const player = person.playerId ? playersById.get(person.playerId) : null;
      if (person.kind === "player" && (!player || player.active === false)) {
        return null;
      }
      const name =
        person.kind === "player"
          ? playerFullName(player) || person.name
          : person.name;
      if (!text(name)) return null;
      const stay = stayForPerson(person, team, playersById);
      return {
        id: `${String(team._id)}:${person.kind}${
          person.kind === "player"
            ? `:${person.playerId}`
            : person.kind === "caretaker"
              ? `:${person.index}`
              : ""
        }`,
        kind: person.kind,
        name,
        region: text(player?.region || team.region),
        familyId: person.kind === "player" ? text(player?.familyId) : "",
        photo: person.kind === "player" ? playerPhotoUrl(player) : "",
        hasAccommodation: stay.hasAccommodation,
        accommodation: stay.accommodation,
      };
    })
    .filter(Boolean);

  return {
    id: String(team._id),
    teamName: text(team.teamName) || "Team",
    region: text(team.region),
    logo: teamPhotoUrl(team),
    members,
  };
};

const getPublicAccommodationSummary = async () => {
  const [teams, visitors, karykartas] = await Promise.all([
    Team.countDocuments({ active: { $ne: false } }),
    PaidVisitor.countDocuments({ memberName: { $gt: "" } }),
    Visitor.countDocuments({
      memberType: /^YUVASANGH$/i,
      memberName: { $gt: "" },
    }),
  ]);
  return { teams, visitors, karykartas };
};

const listPublicAccommodationLocations = async () => {
  const data = await Accommodation.find({ active: { $ne: false } })
    .select("name")
    .sort({ name: 1 })
    .lean();
  return data
    .filter((row) => mongoose.Types.ObjectId.isValid(row._id) && text(row.name))
    .map((row) => ({
      id: String(row._id),
      name: text(row.name),
    }));
};

module.exports = {
  listPublicAccommodations,
  listPublicAccommodationLocations,
  listPublicPeopleByKind,
  searchPublicAccommodationPeople,
  listPublicAccommodationTeams,
  getPublicAccommodationTeam,
  getPublicAccommodationSummary,
};
