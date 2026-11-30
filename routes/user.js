const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const User = require("../models/user");
const { verifyToken, errorCheck } = require("../utils/auth");

const router = express.Router();

const STAFF_ROLES = ["admin", "manager"];

const isStaff = (role) => STAFF_ROLES.includes(String(role || "").toLowerCase());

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

const splitName = (name = "") => {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
};

const buildName = (firstName, lastName, fallback = "") => {
  const full = `${String(firstName || "").trim()} ${String(lastName || "").trim()}`.trim();
  return full || String(fallback || "").trim();
};

router.post("/signup", async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const phone = String(req.body?.phone || req.body?.mobile || "").trim();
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

    const { firstName, lastName } = splitName(name);
    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({
      name,
      firstName,
      lastName,
      email,
      phone,
      mobile: phone,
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
    const identifier = String(req.body?.email || req.body?.mobile || req.body?.phone || "")
      .trim()
      .toLowerCase();
    const password = String(req.body?.password || "");
    if (!identifier || !password) {
      return res.status(400).json({ message: "Email/mobile and password are required." });
    }

    const user = await User.findOne({
      $or: [
        { email: identifier },
        { mobile: identifier },
        { phone: identifier },
        { mobile: String(req.body?.email || "").trim() },
        { phone: String(req.body?.email || "").trim() },
      ],
    });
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
    if (!isStaff(req.user.role) && req.user.id !== req.params.id) {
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
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;
    const filter = {};
    if (req.query.role || req.query.userType) {
      filter.role = String(req.query.role || req.query.userType).toLowerCase();
    } else if (String(req.query.staffOnly || "") === "true") {
      filter.role = { $in: STAFF_ROLES };
    }
    if (req.query.q) {
      const q = String(req.query.q).trim();
      filter.$or = [
        { name: new RegExp(q, "i") },
        { firstName: new RegExp(q, "i") },
        { lastName: new RegExp(q, "i") },
        { email: new RegExp(q, "i") },
        { phone: new RegExp(q, "i") },
        { mobile: new RegExp(q, "i") },
        { city: new RegExp(q, "i") },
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

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (String(req.user.role).toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const firstName = String(req.body?.firstName || "").trim();
    const lastName = String(req.body?.lastName || "").trim();
    const mobile = String(req.body?.mobile || req.body?.phone || "").trim();
    const city = String(req.body?.city || "").trim();
    const password = String(req.body?.password || "");
    const userType = String(req.body?.userType || req.body?.role || "manager")
      .trim()
      .toLowerCase();
    const email = String(req.body?.email || "").trim().toLowerCase() ||
      `${mobile.replace(/\D/g, "")}@users.spandan.local`;

    if (!firstName || !lastName || !mobile || !city || !password) {
      return res.status(400).json({
        message: "firstName, lastName, mobile, city and password are required.",
      });
    }
    if (!STAFF_ROLES.includes(userType)) {
      return res.status(400).json({ message: "userType must be admin or manager." });
    }
    if (password.length < 6) {
      return res.status(400).json({ message: "Password must be at least 6 characters." });
    }
    if (!/^(\+\d{1,3}[- ]?)?\d{10}$/.test(mobile)) {
      return res.status(400).json({ message: "Enter a valid mobile number." });
    }

    const existing = await User.findOne({
      $or: [{ email }, { mobile }, { phone: mobile }],
    });
    if (existing) {
      return res.status(409).json({ message: "User with this mobile/email already exists." });
    }

    const name = buildName(firstName, lastName);
    const user = await User.create({
      name,
      firstName,
      lastName,
      email,
      phone: mobile,
      mobile,
      city,
      password: await bcrypt.hash(password, 10),
      role: userType,
      active: true,
      allowed: true,
    });

    return res.status(201).json({
      message: "User created.",
      data: user.toJSON(),
    });
  } catch (error) {
    console.error("user add failed", error);
    return res.status(500).json({ message: "Could not create user." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (String(req.user.role).toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    if (req.body.firstName !== undefined) user.firstName = String(req.body.firstName).trim();
    if (req.body.lastName !== undefined) user.lastName = String(req.body.lastName).trim();
    if (req.body.city !== undefined) user.city = String(req.body.city).trim();
    if (req.body.mobile !== undefined || req.body.phone !== undefined) {
      const mobile = String(req.body.mobile || req.body.phone || "").trim();
      if (mobile && !/^(\+\d{1,3}[- ]?)?\d{10}$/.test(mobile)) {
        return res.status(400).json({ message: "Enter a valid mobile number." });
      }
      user.mobile = mobile;
      user.phone = mobile;
    }
    if (req.body.email !== undefined) {
      user.email = String(req.body.email).trim().toLowerCase();
    }
    if (req.body.userType !== undefined || req.body.role !== undefined) {
      const role = String(req.body.userType || req.body.role).trim().toLowerCase();
      if (!["participant", "admin", "manager"].includes(role)) {
        return res.status(400).json({ message: "Invalid role." });
      }
      user.role = role;
    }
    if (typeof req.body.active === "boolean") user.active = req.body.active;
    if (typeof req.body.allowed === "boolean") user.allowed = req.body.allowed;
    if (req.body.password) {
      const password = String(req.body.password);
      if (password.length < 6) {
        return res.status(400).json({ message: "Password must be at least 6 characters." });
      }
      user.password = await bcrypt.hash(password, 10);
    }

    user.name = buildName(user.firstName, user.lastName, user.name);
    await user.save();
    return res.status(200).json({
      message: "User updated.",
      data: user.toJSON(),
    });
  } catch (error) {
    console.error("user update failed", error);
    return res.status(500).json({ message: "Could not update user." });
  }
});

router.delete("/delete", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (String(req.user.role).toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids array is required." });
    }
    if (ids.map(String).includes(String(req.user.id))) {
      return res.status(400).json({ message: "You cannot delete your own account." });
    }
    const result = await User.deleteMany({ _id: { $in: ids } });
    return res.status(200).json({
      message: "Users deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("user delete failed", error);
    return res.status(500).json({ message: "Could not delete users." });
  }
});

module.exports = router;
