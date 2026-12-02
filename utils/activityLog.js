const ActivityLog = require("../models/activityLog");

const STAFF_ROLES = new Set(["admin", "manager"]);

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

const FIELD_LABELS = {
  firstName: "First name",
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
  players: "Players",
  photo: "Photo",
  sportName: "Sport name",
  grounds: "Grounds",
  eventName: "Event name",
  eventStartDateTime: "Event start",
  eventType: "Event type",
  sport: "Sport",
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
  gender: "Gender",
  bloodGroup: "Blood group",
  aadharCard: "Aadhar card",
};

const isStaffRole = (role) =>
  STAFF_ROLES.has(String(role || "").trim().toLowerCase());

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

const fieldLabel = (field) =>
  FIELD_LABELS[field] ||
  String(field || "")
    .replace(/[_.]/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());

const emptyValue = (value) =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && !value.length);

const normalizeForCompare = (value) => {
  if (emptyValue(value)) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if (value._id) return String(value._id);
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
  if (obj == null || typeof obj !== "object" || obj instanceof Date) {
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

const displayValue = (value) => {
  if (emptyValue(value)) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if (value._id) {
      return String(
        value.name || value.teamName || value.sportName || value._id,
      );
    }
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
    return `${doc.firstName || ""} ${doc.lastName || ""}`.trim() || String(doc.name || "");
  }
  if (entityType === "team") return String(doc.teamName || "").trim();
  if (entityType === "sport") return String(doc.sportName || "").trim();
  if (entityType === "event") return String(doc.eventName || "").trim();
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
  if (action === "create") return `${actor} added new ${target} ${entityType}.`;
  if (action === "delete") return `${actor} deleted ${target} at ${when}.`;
  return `${actor} updated ${target} at ${when}.`;
};

const buildChanges = (previous, next) => {
  const prevPlain = toPlain(previous) || {};
  const nextPlain = toPlain(next) || {};
  const passwordChanged =
    Object.prototype.hasOwnProperty.call(nextPlain, "password") &&
    Boolean(nextPlain.password) &&
    nextPlain.password !== prevPlain.password;
  const prevFlat = flatten(prevPlain);
  const nextFlat = flatten(nextPlain);
  const keys = new Set([...Object.keys(prevFlat), ...Object.keys(nextFlat)]);
  const changes = [];
  for (const field of keys) {
    if (normalizeForCompare(prevFlat[field]) === normalizeForCompare(nextFlat[field])) {
      continue;
    }
    changes.push({
      field,
      label: fieldLabel(field),
      from: displayValue(prevFlat[field]),
      to: displayValue(nextFlat[field]),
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
  const changes =
    action === "update" ? buildChanges(previous, next || entity) : [];
  if (action === "update" && !changes.length) return null;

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
