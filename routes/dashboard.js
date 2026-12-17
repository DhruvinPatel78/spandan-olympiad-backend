const express = require("express");
const Player = require("../models/player");
const Team = require("../models/team");
const Event = require("../models/event");
const Accommodation = require("../models/accommodation");
const User = require("../models/user");
const ActivityLog = require("../models/activityLog");
const Visitor = require("../models/visitor");
const SportsConvenor = require("../models/sportsConvenor");
const Travel = require("../models/travel");
const Tshirt = require("../models/tshirt");
const { verifyToken, errorCheck } = require("../utils/auth");
const {
  isAdmin,
  isStaff,
  canManageAccommodation,
  canAccessDashboard,
} = require("../utils/roles");

const router = express.Router();

router.use(verifyToken());

// All dashboard counts in one request. Counts the caller is not allowed to see
// are returned as null.
router.get("/summary", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!canAccessDashboard(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }

  try {
    const admin = isAdmin(req.user.role);
    const staff = isStaff(req.user.role);
    const lodging = canManageAccommodation(req.user.role);
    const [
      players,
      teams,
      events,
      accommodations,
      visitors,
      visitorTypeRows,
      users,
      logs,
      sportsConvenors,
      travel,
      tshirts,
    ] = await Promise.all([
      staff ? Player.estimatedDocumentCount() : Promise.resolve(null),
      lodging ? Team.estimatedDocumentCount() : Promise.resolve(null),
      staff ? Event.estimatedDocumentCount() : Promise.resolve(null),
      lodging
        ? Accommodation.estimatedDocumentCount()
        : Promise.resolve(null),
      lodging ? Visitor.estimatedDocumentCount() : Promise.resolve(null),
      lodging
        ? Visitor.aggregate([
            {
              $group: {
                _id: { $toUpper: { $ifNull: ["$memberType", ""] } },
                count: { $sum: 1 },
              },
            },
          ])
        : Promise.resolve(null),
      staff ? User.estimatedDocumentCount() : Promise.resolve(null),
      admin ? ActivityLog.estimatedDocumentCount() : Promise.resolve(null),
      staff ? SportsConvenor.estimatedDocumentCount() : Promise.resolve(null),
      lodging ? Travel.estimatedDocumentCount() : Promise.resolve(null),
      staff ? Tshirt.estimatedDocumentCount() : Promise.resolve(null),
    ]);
    const visitorTypes = lodging
      ? {
          SAMAJ: 0,
          MAHILASANGH: 0,
          YUVASANGH: 0,
          ...(visitorTypeRows || []).reduce((counts, row) => {
            const key = String(row?._id || "").replace(/[\s_-]+/g, "");
            if (key === "SAMAJ" || key === "MAHILASANGH" || key === "YUVASANGH") {
              counts[key] = Number(row.count) || 0;
            }
            return counts;
          }, {}),
        }
      : null;
    return res.json({
      data: {
        players,
        teams,
        events,
        accommodations,
        visitors,
        visitorTypes,
        users,
        logs,
        sportsConvenors,
        travel,
        tshirts,
      },
    });
  } catch (error) {
    console.error("dashboard summary error", error);
    return res.status(500).json({ message: "Could not load dashboard data." });
  }
});

module.exports = router;
