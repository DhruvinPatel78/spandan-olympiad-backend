const ROLE = {
  PARTICIPANT: "participant",
  ADMIN: "admin",
  MANAGER: "manager",
  ACCOMMODATION_MANAGER: "accommodation_manager",
  SAMAJ: "samaj",
  TRAVEL: "travel",
  SPORTS: "sports",
};

/** Roles that can be assigned when creating portal users. */
const PORTAL_USER_ROLES = [
  ROLE.ADMIN,
  ROLE.MANAGER,
  ROLE.ACCOMMODATION_MANAGER,
  ROLE.SAMAJ,
  ROLE.TRAVEL,
  ROLE.SPORTS,
];

/** Full staff (events, users list, broad module access). */
const STAFF_ROLES = [ROLE.ADMIN, ROLE.MANAGER];

/** Can work with accommodations, visitors, and team lodging. */
const ACCOMMODATION_ACCESS_ROLES = [
  ROLE.ADMIN,
  ROLE.MANAGER,
  ROLE.ACCOMMODATION_MANAGER,
];

/** Visitors page access, including Samaj and Travel users. */
const VISITOR_ACCESS_ROLES = [
  ...ACCOMMODATION_ACCESS_ROLES,
  ROLE.SAMAJ,
  ROLE.TRAVEL,
];

/** Travel page access, including Travel-only users. */
const TRAVEL_ACCESS_ROLES = [...ACCOMMODATION_ACCESS_ROLES, ROLE.TRAVEL];

const normalizeRole = (role) => String(role || "").trim().toLowerCase();

const isAdmin = (role) => normalizeRole(role) === ROLE.ADMIN;

const isStaff = (role) => STAFF_ROLES.includes(normalizeRole(role));

const isSamaj = (role) => normalizeRole(role) === ROLE.SAMAJ;

const isTravel = (role) => normalizeRole(role) === ROLE.TRAVEL;

const isSports = (role) => normalizeRole(role) === ROLE.SPORTS;

const canManageAccommodation = (role) =>
  ACCOMMODATION_ACCESS_ROLES.includes(normalizeRole(role));

const canViewAccommodations = (role) =>
  canManageAccommodation(role) || isTravel(role);

/** Teams are read-only for Sports and Travel users. */
const canViewTeams = (role) =>
  canManageAccommodation(role) || isSports(role) || isTravel(role);

const canViewEvents = (role) => isStaff(role) || isSports(role);

/** Add, update, and delete events. */
const canManageEvents = (role) => isAdmin(role) || isSports(role);

/** Check-in, start, and end events. */
const canRunEvents = (role) => isStaff(role) || isSports(role);

const canAccessVisitors = (role) =>
  VISITOR_ACCESS_ROLES.includes(normalizeRole(role));

const canAccessTravel = (role) =>
  TRAVEL_ACCESS_ROLES.includes(normalizeRole(role));

const canAccessDashboard = (role) =>
  canAccessVisitors(role) || isTravel(role) || isSports(role);

const roleLabel = (role) => {
  const value = normalizeRole(role);
  if (value === ROLE.ACCOMMODATION_MANAGER) return "Accommodation Manager";
  if (value === ROLE.ADMIN) return "Admin";
  if (value === ROLE.MANAGER) return "Manager";
  if (value === ROLE.SAMAJ) return "Samaj";
  if (value === ROLE.TRAVEL) return "Travel";
  if (value === ROLE.SPORTS) return "Sports";
  if (value === ROLE.PARTICIPANT) return "Participant";
  return value || "—";
};

module.exports = {
  ROLE,
  PORTAL_USER_ROLES,
  STAFF_ROLES,
  ACCOMMODATION_ACCESS_ROLES,
  VISITOR_ACCESS_ROLES,
  TRAVEL_ACCESS_ROLES,
  normalizeRole,
  isAdmin,
  isStaff,
  isSamaj,
  isTravel,
  isSports,
  canManageAccommodation,
  canViewAccommodations,
  canViewTeams,
  canViewEvents,
  canManageEvents,
  canRunEvents,
  canAccessVisitors,
  canAccessTravel,
  canAccessDashboard,
  roleLabel,
};
