const express = require("express");
const Player = require("../models/player");
const Team = require("../models/team");
const Event = require("../models/event");
const Accommodation = require("../models/accommodation");
const User = require("../models/user");
const { verifyToken, errorCheck } = require("../utils/auth");

const router = express.Router();

const isStaff = (role) => {
  const value = String(role || "").toLowerCase();
  return value === "admin" || value === "manager";
};

router.use(verifyToken());

router.get("/summary", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user?.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }

  try {
    const [players, teams, events, accommodations, users] = await Promise.all([
      Player.countDocuments(),
      Team.countDocuments(),
      Event.countDocuments(),
      Accommodation.countDocuments(),
      User.countDocuments(),
    ]);

    return res.status(200).json({
      players,
      teams,
      events,
      accommodations,
      users,
    });
  } catch (error) {
    console.error("dashboard summary failed", error);
    return res.status(500).json({ message: "Could not load dashboard totals." });
  }
});

module.exports = router;
