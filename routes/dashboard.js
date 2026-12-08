const express = require("express");
const Player = require("../models/player");
const Team = require("../models/team");
const Event = require("../models/event");
const Accommodation = require("../models/accommodation");
const User = require("../models/user");
const ActivityLog = require("../models/activityLog");
const { verifyToken, errorCheck } = require("../utils/auth");

const router = express.Router();

const isAdmin = (role) => String(role || "").toLowerCase() === "admin";
const isStaff = (role) => {
  const r = String(role || "").toLowerCase();
  return r === "admin" || r === "manager";
};

router.use(verifyToken());

// All dashboard counts in one request. Counts the caller is not allowed to see
// are returned as null.
router.get("/summary", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }

  try {
    const admin = isAdmin(req.user.role);
    const [players, teams, events, accommodations, users, logs] = await Promise.all([
      Player.estimatedDocumentCount(),
      Team.estimatedDocumentCount(),
      Event.estimatedDocumentCount(),
      Accommodation.estimatedDocumentCount(),
      User.estimatedDocumentCount(),
      admin ? ActivityLog.estimatedDocumentCount() : Promise.resolve(null),
    ]);
    return res.json({
      data: { players, teams, events, accommodations, users, logs },
    });
  } catch (error) {
    console.error("dashboard summary error", error);
    return res.status(500).json({ message: "Could not load dashboard data." });
  }
});

module.exports = router;
