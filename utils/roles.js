const ROLE = {
  PARTICIPANT: "participant",
  ADMIN: "admin",
  MANAGER: "manager",
  ACCOMMODATION_MANAGER: "accommodation_manager",
  SAMAJ: "samaj",
  TRAVEL: "travel",
};

/** Roles that can be assigned when creating portal users. */
const PORTAL_USER_ROLES = [
  ROLE.ADMIN,
  ROLE.MANAGER,
  ROLE.ACCOMMODATION_MANAGER,
  ROLE.SAMAJ,
  ROLE.TRAVEL,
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

const canManageAccommodation = (role) =>
  ACCOMMODATION_ACCESS_ROLES.includes(normalizeRole(role));

const canAccessVisitors = (role) =>
  VISITOR_ACCESS_ROLES.includes(normalizeRole(role));

const canAccessTravel = (role) =>
  TRAVEL_ACCESS_ROLES.includes(normalizeRole(role));

const canAccessDashboard = (role) =>
  canAccessVisitors(role) || isTravel(role);

const roleLabel = (role) => {
  const value = normalizeRole(role);
  if (value === ROLE.ACCOMMODATION_MANAGER) return "Accommodation Manager";
  if (value === ROLE.ADMIN) return "Admin";
  if (value === ROLE.MANAGER) return "Manager";
  if (value === ROLE.SAMAJ) return "Samaj";
  if (value === ROLE.TRAVEL) return "Travel";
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
  canManageAccommodation,
  canAccessVisitors,
  canAccessTravel,
  canAccessDashboard,
  roleLabel,
};
