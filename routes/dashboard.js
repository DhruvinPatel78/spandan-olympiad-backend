const express = require("express");
const Player = require("../models/player");
const Team = require("../models/team");
const Event = require("../models/event");
const Accommodation = require("../models/accommodation");
const User = require("../models/user");
const ActivityLog = require("../models/activityLog");
const Visitor = require("../models/visitor");
const PaidVisitor = require("../models/paidVisitor");
const SportsConvenor = require("../models/sportsConvenor");
const Travel = require("../models/travel");
const Tshirt = require("../models/tshirt");
const { verifyToken, errorCheck } = require("../utils/auth");
const {
  isAdmin,
  isStaff,
  isSamaj,
  isTravel,
  canManageAccommodation,
  canViewAccommodations,
  canAccessTravel,
  canAccessVisitors,
  canAccessDashboard,
  canViewTeams,
  canViewEvents,
} = require("../utils/roles");

const router = express.Router();

router.use(verifyToken());

const NON_YUVASANGH_TYPES = ["SAMAJ", "MAHILASANGH"];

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
    const lodging = canViewAccommodations(req.user.role);
    const samajOnly = isSamaj(req.user.role);
    const travelOnly = isTravel(req.user.role);
    const visitorAccess = canAccessVisitors(req.user.role);
    const travelAccess = canAccessTravel(req.user.role);
    const [
      players,
      playerOtherRows,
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
      paidVisitors,
    ] = await Promise.all([
      staff ? Player.estimatedDocumentCount() : Promise.resolve(null),
      staff
        ? Team.aggregate([
            {
              $project: {
                managerCount: {
                  $cond: [
                    {
                      $gt: [
                        {
                          $strLenCP: {
                            $trim: {
                              input: {
                                $ifNull: [
                                  "$managerName",
                                  { $ifNull: ["$contactPersonName", ""] },
                                ],
                              },
                            },
                          },
                        },
                        0,
                      ],
                    },
                    1,
                    0,
                  ],
                },
                coachCount: {
                  $cond: [
                    {
                      $gt: [
                        {
                          $strLenCP: {
                            $trim: { input: { $ifNull: ["$coachName", ""] } },
                          },
                        },
                        0,
                      ],
                    },
                    1,
                    0,
                  ],
                },
                caretakerCount: {
                  $size: {
                    $filter: {
                      input: { $ifNull: ["$caretakers", []] },
                      as: "c",
                      cond: {
                        $gt: [
                          {
                            $strLenCP: {
                              $trim: { input: { $ifNull: ["$$c.name", ""] } },
                            },
                          },
                          0,
                        ],
                      },
                    },
                  },
                },
              },
            },
            {
              $group: {
                _id: null,
                total: {
                  $sum: {
                    $add: ["$managerCount", "$coachCount", "$caretakerCount"],
                  },
                },
              },
            },
          ])
        : Promise.resolve(null),
      canViewTeams(req.user.role) ? Team.estimatedDocumentCount() : Promise.resolve(null),
      canViewEvents(req.user.role) ? Event.estimatedDocumentCount() : Promise.resolve(null),
      lodging
        ? Accommodation.estimatedDocumentCount()
        : Promise.resolve(null),
      visitorAccess
        ? samajOnly
          ? Visitor.countDocuments({
              memberType: { $in: NON_YUVASANGH_TYPES },
            })
          : Visitor.estimatedDocumentCount()
        : Promise.resolve(null),
      visitorAccess && !travelOnly
        ? Visitor.aggregate([
            ...(samajOnly
              ? [
                  {
                    $match: {
                      memberType: { $in: NON_YUVASANGH_TYPES },
                    },
                  },
                ]
              : []),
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
      travelAccess ? Travel.estimatedDocumentCount() : Promise.resolve(null),
      staff ? Tshirt.estimatedDocumentCount() : Promise.resolve(null),
      visitorAccess
        ? PaidVisitor.estimatedDocumentCount()
        : Promise.resolve(null),
    ]);
    const visitorTypes = visitorAccess && !travelOnly
      ? {
          SAMAJ: 0,
          MAHILASANGH: 0,
          ...(samajOnly ? {} : { YUVASANGH: 0 }),
          ...(visitorTypeRows || []).reduce((counts, row) => {
            const key = String(row?._id || "").replace(/[\s_-]+/g, "");
            if (key === "SAMAJ" || key === "MAHILASANGH") {
              counts[key] = Number(row.count) || 0;
            }
            if (!samajOnly && key === "YUVASANGH") {
              counts[key] = Number(row.count) || 0;
            }
            return counts;
          }, {}),
        }
      : null;
    const playerOthers = staff ? Number(playerOtherRows?.[0]?.total) || 0 : null;
    return res.json({
      data: {
        players,
        playerOthers,
        teams,
        events,
        accommodations,
        visitors,
        visitorTypes,
        paidVisitors,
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
