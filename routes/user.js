const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const User = require("../models/user");
const { verifyToken, errorCheck } = require("../utils/auth");

const router = express.Router();

const signToken = (user) =>
  jwt.sign(
    {
      email: user.email,
      role: user.role,
      id: String(user._id),
    },
    process.env.JWT_SECRET,
    { expiresIn: "10d" },
  );

router.post("/signup", async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const phone = String(req.body?.phone || "").trim();
    const password = String(req.body?.password || "");

    if (!name || !email || !password) {
      return res.status(400).json({ message: "Name, email and password are required." });
    }
    if (password.length < 6) {
      return res.status(400).json({ message: "Password must be at least 6 characters." });
    }

    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(409).json({ message: "Email already registered." });
    }

    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({
      name,
      email,
      phone,
      password: hashed,
      role: "participant",
    });

    const token = signToken(user);
    return res.status(201).json({
      message: "Account created.",
      token,
      user: user.toJSON(),
    });
  } catch (error) {
    console.error("signup failed", error);
    return res.status(500).json({ message: "Could not create account." });
  }
});

router.post("/signIn", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (!email || !password) {
      return res.status(400).json({ message: "Email and password are required." });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(401).json({ message: "Invalid email or password." });
    }
    if (user.active === false || user.allowed === false) {
      return res.status(403).json({ message: "Account is not active." });
    }

    const ok = await bcrypt.compare(password, user.password);
    if (!ok) {
      return res.status(401).json({ message: "Invalid email or password." });
    }

    const token = signToken(user);
    return res.status(200).json({
      message: "Signed in.",
      token,
      user: user.toJSON(),
    });
  } catch (error) {
    console.error("signIn failed", error);
    return res.status(500).json({ message: "Could not sign in." });
  }
});

router.use(verifyToken());

router.get("/me", async (req, res) => {
  if (errorCheck(req, res)) return;
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }
    return res.status(200).json(user.toJSON());
  } catch (error) {
    console.error("me failed", error);
    return res.status(500).json({ message: "Could not load profile." });
  }
});

router.get("/getInfo/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  try {
    if (String(req.user.role).toLowerCase() !== "admin" && req.user.id !== req.params.id) {
      return res.status(403).json({ message: "Not allowed." });
    }
    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }
    return res.status(200).json(user.toJSON());
  } catch (error) {
    console.error("getInfo failed", error);
    return res.status(500).json({ message: "Could not load user." });
  }
});

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (String(req.user.role).toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;
    const filter = {};
    if (req.query.role) filter.role = String(req.query.role);
    if (req.query.q) {
      const q = String(req.query.q).trim();
      filter.$or = [
        { name: new RegExp(q, "i") },
        { email: new RegExp(q, "i") },
        { phone: new RegExp(q, "i") },
      ];
    }
    const [total, data] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map((row) => row.toJSON()),
    });
  } catch (error) {
    console.error("user list failed", error);
    return res.status(500).json({ message: "Could not load users." });
  }
});

module.exports = router;
