const express = require("express");
const Player = require("../models/player");
const Team = require("../models/team");
const User = require("../models/user");
const Olympiad = require("../models/olympiad");
const { verifyToken, errorCheck } = require("../utils/auth");

const router = express.Router();

const isStaff = (role) => {
  const r = String(role || "").toLowerCase();
  return r === "admin" || r === "manager";
};

router.use(verifyToken());

router.get("/summary", async (req, res) => {
  if (errorCheck(req, res)) return;
  try {
    if (!isStaff(req.user.role)) {
      const events = await Olympiad.countDocuments({
        isPublished: true,
        isActive: true,
      });
      return res.status(200).json({
        players: null,
        teams: null,
        events,
        users: null,
      });
    }

    const [players, teams, events, users] = await Promise.all([
      Player.countDocuments({}),
      Team.countDocuments({}),
      Olympiad.countDocuments({}),
      User.countDocuments({ role: { $in: ["admin", "manager"] } }),
    ]);

    return res.status(200).json({
      players,
      teams,
      events,
      users,
    });
  } catch (error) {
    console.error("dashboard summary failed", error);
    return res.status(500).json({ message: "Could not load dashboard counts." });
  }
});

module.exports = router;
