const mongoose = require("mongoose");
const ActivityLog = require("../models/activityLog");
const Team = require("../models/team");
const Sport = require("../models/sport");
const Accommodation = require("../models/accommodation");
const Player = require("../models/player");
const Visitor = require("../models/visitor");

const { canAccessVisitors } = require("./roles");
const STAFF_ROLES = new Set([
  "admin",
  "manager",
  "accommodation_manager",
  "samaj",
  "travel",
]);

const SKIP_KEYS = new Set([
  "password",
  "confirmPassword",
  "__v",
  "updatedAt",
  "createdAt",
  "createdBy",
  "id",
  "_id",
]);

const FILE_REF_FIELDS = new Set(["photo", "photoHd", "aadharCard"]);

const LOOKUP_MODELS = {
  team1: Team,
  team2: Team,
  winningTeam: Team,
  sport: Sport,
  accommodation: Accommodation,
  players: Player,
};

const FIELD_LABELS = {
  firstName: "First name",
  middleName: "Middle name",
  lastName: "Last name",
  name: "Name",
  userName: "Username",
  email: "Email",
  mobile: "Mobile",
  city: "City",
  role: "Role",
  userType: "Role",
  active: "Active",
  allowed: "Allowed",
  password: "Password",
  teamName: "Team name",
  teamType: "Team type",
  sponsor: "Sponsor",
  region: "Region",
  council: "Council",
  captain: "Captain",
  viceCaptain: "Vice captain",
  contactPersonName: "Contact person",
  contactPersonNumber: "Contact number",
  contactNumber: "Contact number",
  designation: "Designation",
  players: "Players",
  photo: "Photo",
  sportName: "Sport name",
  locationName: "Location name",
  grounds: "Grounds",
  address: "Address",
  hasAccommodation: "Accommodation needed",
  arrivalPickedUp: "Picked up",
  accommodationNote: "Accommodation note",
  dateOfArrival: "Date of arrival",
  timeOfArrival: "Time of arrival",
  modeOfTravel: "Arrival mode of travel",
  arrivalStation: "Arrival station",
  arrivalDetails: "Arrival details",
  direction: "Travel type",
  date: "Date",
  time: "Time",
  station: "Station",
  memberCount: "No. of Members",
  dateOfDeparture: "Date of departure",
  timeOfDeparture: "Time of departure",
  departureTravelMode: "Departure travel mode",
  departureStation: "Departure station",
  departureDetails: "Departure details",
  eventName: "Event name",
  eventStartDateTime: "Event start",
  eventType: "Event type",
  sport: "Sport",
  accommodation: "Accommodation",
  team1: "Team 1",
  team2: "Team 2",
  eventGround: "Ground",
  isTeam1CheckedIn: "Team 1 checked in",
  isTeam2CheckedIn: "Team 2 checked in",
  eventStarted: "Event started",
  winningTeam: "Winning team",
  eventEnd: "Event ended",
  aadharNumber: "Aadhar number",
  dateOfBirth: "Date of birth",
  familyId: "Family ID",
  yskNo: "YSK no",
  remarks: "Remarks",
  tShirtSize: "T-shirt size",
  tShirtQuantity: "T-shirt Quantity",
  gender: "Gender",
  bloodGroup: "Blood group",
  photoHd: "HD photo",
  aadharCard: "Aadhar card",
};

const isStaffRole = (role) =>
  STAFF_ROLES.has(String(role || "").trim().toLowerCase()) ||
  canAccessVisitors(role);

const isObjectIdLike = (value) => {
  if (!value) return false;
  if (value instanceof mongoose.Types.ObjectId) return true;
  if (typeof value === "object" && value._bsontype === "ObjectId") return true;
  return false;
};

const isPopulatedDoc = (value) =>
  Boolean(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !(value instanceof Date) &&
      !isObjectIdLike(value) &&
      (value._id || value.id),
  );

const isFileRef = (key, value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (FILE_REF_FIELDS.has(key)) return true;
  const keys = Object.keys(value);
  return (
    keys.length > 0 &&
    keys.every((k) => k === "url" || k === "name" || k === "awsId")
  );
};

const stripUrlQuery = (url = "") => String(url || "").split("?")[0].trim();

const fileRefIdentity = (value) => {
  if (!value || typeof value !== "object") return "";
  const awsId = String(value.awsId || "").trim();
  if (awsId) return awsId;
  const baseUrl = stripUrlQuery(value.url);
  if (baseUrl) return baseUrl;
  return String(value.name || "").trim();
};

const toPlain = (doc) => {
  if (!doc) return null;
  if (typeof doc.toObject === "function") return doc.toObject();
  if (typeof doc.toJSON === "function") return doc.toJSON();
  return { ...doc };
};

const getEntityId = (doc) => {
  if (!doc) return "";
  if (doc._id) return String(doc._id);
  if (doc.id) return String(doc.id);
  return "";
};

const TEAM_FIELD_LABELS = {
  contactPersonName: "Manager",
  contactPersonNumber: "Manager number",
  managerName: "Manager",
  managerNumber: "Manager number",
  managerTShirtSize: "Manager T-shirt size",
  managerTShirtQuantity: "Manager T-shirt Quantity",
  coachName: "Coach",
  coachNumber: "Coach number",
  coachTShirtSize: "Coach T-shirt size",
  coachTShirtQuantity: "Coach T-shirt Quantity",
  caretakers: "Caretaker info",
};

const TRAVEL_FIELD_LABELS = {
  contactPersonName: "Contact 1 Name",
  contactPersonNumber: "Contact 1 Number",
  contactPerson2Name: "Contact 2 Name",
  contactPerson2Number: "Contact 2 Number",
  pickedUp: "Picked up",
};

const TSHIRT_FIELD_LABELS = {
  region: "Region",
  sponsorTshirts: "Sponsor T-shirt info",
  extraTshirts: "Extra T-shirt info",
  remarks: "Remarks",
};

const fieldLabel = (field, entityType) =>
  (entityType === "team" && TEAM_FIELD_LABELS[field]) ||
  (entityType === "travel" && TRAVEL_FIELD_LABELS[field]) ||
  (entityType === "tshirt" && TSHIRT_FIELD_LABELS[field]) ||
  FIELD_LABELS[field] ||
  String(field || "")
    .replace(/[_.]/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());

const emptyValue = (value) =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && !value.length);

const refIdOf = (value) => {
  if (emptyValue(value)) return "";
  if (isObjectIdLike(value)) return String(value);
  if (typeof value === "object") {
    if (value._id) return String(value._id);
    if (value.id) return String(value.id);
  }
  return String(value);
};

const normalizeForCompare = (field, value) => {
  if (isFileRef(field, value)) {
    return fileRefIdentity(value);
  }
  if (emptyValue(value)) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return value.toISOString();
  if (isObjectIdLike(value)) return String(value);
  if (Array.isArray(value)) {
    return JSON.stringify(
      value.map((item) => {
        if (isPopulatedDoc(item) || isObjectIdLike(item)) {
          return refIdOf(item);
        }
        return normalizeForCompare("", item);
      }),
    );
  }
  if (typeof value === "object") {
    if (value._id || value.id) return refIdOf(value);
    if (typeof value.toISOString === "function") {
      try {
        return value.toISOString();
      } catch {
        return String(value);
      }
    }
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
};

const flatten = (obj, prefix = "") => {
  const out = {};
  if (
    obj == null ||
    typeof obj !== "object" ||
    obj instanceof Date ||
    isObjectIdLike(obj)
  ) {
    if (prefix) out[prefix] = obj;
    return out;
  }
  if (Array.isArray(obj)) {
    out[prefix] = obj;
    return out;
  }
  Object.keys(obj).forEach((key) => {
    if (SKIP_KEYS.has(key)) return;
    const path = prefix ? `${prefix}.${key}` : key;
    const value = obj[key];
    if (isFileRef(key, value) || isPopulatedDoc(value) || isObjectIdLike(value)) {
      out[path] = value;
      return;
    }
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !(value instanceof Date) &&
      !value._bsontype
    ) {
      Object.assign(out, flatten(value, path));
      return;
    }
    out[path] = value;
  });
  return out;
};

const docReadableName = (doc) => {
  if (!doc || typeof doc !== "object") return "";
  if (doc.teamName) return String(doc.teamName).trim();
  if (doc.sportName) return String(doc.sportName).trim();
  if (doc.locationName) return String(doc.locationName).trim();
  if (doc.eventName) return String(doc.eventName).trim();
  if (doc.firstName || doc.middleName || doc.lastName) {
    return [doc.firstName, doc.middleName, doc.lastName]
      .map((part) => String(part || "").trim())
      .filter(Boolean)
      .join(" ");
  }
  if (doc.name) return String(doc.name).trim();
  if (doc.userName) return String(doc.userName).trim();
  return "";
};

const lookupReadableName = async (Model, value) => {
  if (!Model || emptyValue(value)) return null;
  if (isPopulatedDoc(value)) {
    const label = docReadableName(value);
    if (label) return label;
  }
  const id = refIdOf(value);
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  try {
    const doc = await Model.findById(id).lean();
    return docReadableName(doc) || null;
  } catch {
    return null;
  }
};

const displayValue = async (field, value) => {
  if (isFileRef(field, value)) {
    const identity = fileRefIdentity(value);
    if (!identity) return "—";
    return String(value.name || "").trim() || identity.split("/").pop() || "Uploaded";
  }
  if (emptyValue(value)) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value instanceof Date) return formatDateTime(value) || value.toISOString();
  if (
    field === "time" ||
    field === "timeOfArrival" ||
    field === "timeOfDeparture"
  ) {
    return formatTravelLogTime(value) || "—";
  }

  const Model = LOOKUP_MODELS[field];
  if (Array.isArray(value)) {
    const labels = await Promise.all(
      value.map(async (item) => {
        if (Model) {
          const found = await lookupReadableName(Model, item);
          if (found) return found;
        }
        if (isPopulatedDoc(item)) {
          return docReadableName(item) || refIdOf(item);
        }
        return String(item);
      }),
    );
    return labels.filter(Boolean).join(", ") || "—";
  }

  if (Model) {
    const found = await lookupReadableName(Model, value);
    if (found) return found;
  }

  if (typeof value === "object") {
    const readable = docReadableName(value);
    if (readable) return readable;
    if (value._id || value.id) return refIdOf(value);
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
};

const getEntityLabel = (entityType, doc) => {
  if (!doc) return "";
  if (entityType === "user") {
    return (
      String(doc.name || "").trim() ||
      `${doc.firstName || ""} ${doc.lastName || ""}`.trim() ||
      String(doc.userName || "").trim()
    );
  }
  if (entityType === "player") {
    return (
      [doc.firstName, doc.middleName, doc.lastName]
        .map((part) => String(part || "").trim())
        .filter(Boolean)
        .join(" ") || String(doc.name || "")
    );
  }
  if (entityType === "team") return String(doc.teamName || "").trim();
  if (entityType === "sport") return String(doc.sportName || "").trim();
  if (entityType === "travelLocation") {
    return String(doc.locationName || "").trim();
  }
  if (entityType === "accommodation") return String(doc.name || "").trim();
  if (entityType === "sportsConvenor") return String(doc.name || "").trim();
  if (entityType === "tshirt") return String(doc.region || "").trim();
  if (entityType === "travel") {
    const kind = String(doc.direction || "").trim();
    const when = [doc.date, formatTravelLogTime(doc.time)].filter(Boolean).join(" ");
    return [kind, doc.region, when, doc.station].filter(Boolean).join(" · ");
  }
  if (entityType === "event") return String(doc.eventName || "").trim();
  if (entityType === "visitor" || entityType === "paidVisitor") {
    return (
      String(doc.memberName || "").trim() ||
      String(doc.registerId || "").trim()
    );
  }
  return "";
};

const safeSnapshot = (doc) => {
  const plain = toPlain(doc);
  if (!plain) return {};
  const copy = { ...plain };
  delete copy.password;
  delete copy.confirmPassword;
  delete copy.__v;
  if (copy._id) copy.id = String(copy._id);
  return copy;
};

const formatDateTime = (date) => {
  const parsed = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(parsed.getTime())) return "";
  const pad = (value) => String(value).padStart(2, "0");
  return `${pad(parsed.getDate())}/${pad(parsed.getMonth() + 1)}/${parsed.getFullYear()} ${pad(
    parsed.getHours(),
  )}:${pad(parsed.getMinutes())}`;
};

const formatTravelLogTime = (value) => {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return text;
  const hours24 = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours24 > 23 || minutes > 59) return text;
  const meridiem = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 || 12;
  return `${String(hours12).padStart(2, "0")}:${String(minutes).padStart(2, "0")} ${meridiem}`;
};

const buildSummary = ({
  actorName,
  actorId,
  action,
  entityType,
  entityId,
  entityLabel,
  createdAt,
}) => {
  const actor = actorName ? `${actorName} (${actorId})` : actorId;
  const target = entityLabel || entityId || "record";
  const when = formatDateTime(createdAt);
  const typeLabel =
    entityType === "visitor"
      ? "karykarta"
      : entityType === "paidVisitor"
        ? "paid karykarta"
        : entityType;
  if (action === "create") return `${actor} added new ${target} ${typeLabel}.`;
  if (action === "delete") return `${actor} deleted ${target} at ${when}.`;
  return `${actor} updated ${target} at ${when}.`;
};

const buildChanges = async (
  previous,
  next,
  { trackPassword = false, entityType = "" } = {},
) => {
  const prevPlain = toPlain(previous) || {};
  const nextPlain = toPlain(next) || {};
  const passwordChanged =
    trackPassword &&
    Object.prototype.hasOwnProperty.call(nextPlain, "password") &&
    Boolean(nextPlain.password) &&
    nextPlain.password !== prevPlain.password;
  const prevFlat = flatten(prevPlain);
  const nextFlat = flatten(nextPlain);
  const keys = new Set([...Object.keys(prevFlat), ...Object.keys(nextFlat)]);
  const changes = [];
  for (const field of keys) {
    if (
      entityType === "team" &&
      (field === "contactPersonName" || field === "contactPersonNumber")
    ) {
      continue;
    }
    if (
      normalizeForCompare(field, prevFlat[field]) ===
      normalizeForCompare(field, nextFlat[field])
    ) {
      continue;
    }
    changes.push({
      field,
      label: fieldLabel(field, entityType),
      from: await displayValue(field, prevFlat[field]),
      to: await displayValue(field, nextFlat[field]),
    });
  }
  if (passwordChanged) {
    changes.push({
      field: "password",
      label: "Password",
      from: "••••",
      to: "changed",
    });
  }
  return changes;
};

const getActor = (req) => ({
  actorId: String(req?.user?.id || ""),
  actorName: String(req?.user?.name || req?.user?.userName || req?.user?.email || "").trim(),
  actorRole: String(req?.user?.role || "").trim(),
});

const writeLog = async ({
  req,
  action,
  entityType,
  previous = null,
  next = null,
  entity = null,
}) => {
  if (!isStaffRole(req?.user?.role)) return null;

  const source = next || entity || previous;
  if (!source && action !== "delete") return null;

  const createdAt = new Date();
  const entityDoc = source || previous;
  let changes = [];
  if (action === "update") {
    changes = await buildChanges(previous, next || entity, {
      trackPassword: true,
      entityType,
    });
    if (!changes.length) return null;
  } else if (action === "create") {
    changes = await buildChanges({}, next || entity, { entityType });
  } else if (action === "delete") {
    changes = await buildChanges(previous || entity, {}, { entityType });
  }

  const snapshot = safeSnapshot(action === "delete" ? previous || entity : entityDoc);
  const entityId = getEntityId(entityDoc || previous);
  const entityLabel = getEntityLabel(entityType, entityDoc || previous);
  const actorFields = getActor(req);

  return ActivityLog.create({
    ...actorFields,
    action,
    entityType,
    entityId,
    entityLabel,
    summary: buildSummary({
      ...actorFields,
      action,
      entityType,
      entityId,
      entityLabel,
      createdAt,
    }),
    changes,
    snapshot,
    createdAt,
  });
};

const recordActivity = async (opts) => {
  try {
    return await writeLog(opts);
  } catch (error) {
    console.error("activity-log-failed", error.message);
    return null;
  }
};

const recordActivityMany = async (req, action, entityType, entities = []) => {
  const list = Array.isArray(entities) ? entities.filter(Boolean) : [];
  for (const entity of list) {
    await recordActivity({
      req,
      action,
      entityType,
      entity,
      previous: action === "delete" ? entity : null,
      next: action === "create" ? entity : null,
    });
  }
};

module.exports = {
  isStaffRole,
  recordActivity,
  recordActivityMany,
  safeSnapshot,
};
