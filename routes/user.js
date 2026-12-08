const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const User = require("../models/user");
const PasswordReset = require("../models/passwordReset");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const {
  OTP_LENGTH,
  OTP_TTL_MS,
  RESET_TOKEN_TTL_MS,
  RESEND_COOLDOWN_MS,
  MAX_VERIFY_ATTEMPTS,
  hashValue,
  safeEqual,
  generateOtp,
  generateResetToken,
  maskMobile,
  deliverOtp,
} = require("../utils/otp");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");

const router = express.Router();

const {
  PORTAL_USER_ROLES,
  isStaff,
  normalizeRole,
} = require("../utils/roles");

const signToken = (user) =>
  jwt.sign(
    {
      userName: user.userName || "",
      email: user.email || "",
      role: user.role,
      id: String(user._id),
    },
    process.env.JWT_SECRET,
    { expiresIn: "10d" },
  );

const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,}$/;

const phoneVariantsFor = (raw = "") => {
  const trimmed = String(raw || "").trim();
  const digits = trimmed.replace(/\D/g, "");
  const variants = [trimmed];
  if (digits.length >= 10) {
    variants.push(digits, digits.slice(-10));
  }
  return [...new Set(variants.filter(Boolean))];
};

const buildName = (firstName, lastName, fallback = "") => {
  const full = `${String(firstName || "").trim()} ${String(lastName || "").trim()}`.trim();
  return full || String(fallback || "").trim();
};

router.post("/signIn", async (req, res) => {
  try {
    const rawIdentifier = String(
      req.body?.identifier ||
        req.body?.userName ||
        req.body?.username ||
        req.body?.mobile ||
        req.body?.phone ||
        req.body?.email ||
        "",
    ).trim();
    const identifier = rawIdentifier.toLowerCase();
    const password = String(req.body?.password || "");
    if (!identifier || !password) {
      return res.status(400).json({
        message: "Username or mobile number and password are required.",
      });
    }

    const phoneVariants = phoneVariantsFor(rawIdentifier);

    const user = await User.findOne({
      $or: [
        { userName: identifier },
        { mobile: { $in: phoneVariants } },
        { email: identifier },
      ],
    });
    if (!user) {
      return res.status(401).json({
        message: "Invalid username / mobile number or password.",
      });
    }
    if (user.active === false || user.allowed === false) {
      return res.status(403).json({ message: "Account is not active." });
    }

    const ok = await bcrypt.compare(password, user.password);
    if (!ok) {
      return res.status(401).json({
        message: "Invalid username / mobile number or password.",
      });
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

const findUserByIdentifier = async (rawIdentifier) => {
  const raw = String(rawIdentifier || "").trim();
  if (!raw) return null;
  return User.findOne({
    $or: [
      { userName: raw.toLowerCase() },
      { mobile: { $in: phoneVariantsFor(raw) } },
      { email: raw.toLowerCase() },
    ],
  });
};

const canResetPassword = (user) =>
  Boolean(user) && user.active !== false && user.allowed !== false;

router.post("/forgot-password/send-otp", async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || "").trim();
    if (!identifier) {
      return res
        .status(400)
        .json({ message: "Username or mobile number is required." });
    }

    // Same response whether or not the account exists, so this endpoint
    // cannot be used to find out which usernames or numbers are registered.
    const generic = {
      message: "If the account exists, an OTP has been generated.",
    };

    const user = await findUserByIdentifier(identifier);
    if (!canResetPassword(user)) {
      console.log(`[forgot-password] no active account for "${identifier}"`);
      return res.status(200).json(generic);
    }

    const existing = await PasswordReset.findOne({ user: user._id });
    if (
      existing &&
      Date.now() - new Date(existing.lastSentAt).getTime() < RESEND_COOLDOWN_MS
    ) {
      return res.status(429).json({
        message: "Please wait a few seconds before requesting another OTP.",
      });
    }

    const otp = generateOtp();
    await PasswordReset.findOneAndUpdate(
      { user: user._id },
      {
        user: user._id,
        otpHash: hashValue(otp),
        attempts: 0,
        verified: false,
        resetTokenHash: "",
        lastSentAt: new Date(),
        expiresAt: new Date(Date.now() + OTP_TTL_MS),
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    try {
      await deliverOtp(user, otp);
    } catch (deliveryError) {
      // Same response as success so this endpoint still cannot be used to
      // find out which accounts exist. Drop the record so a retry isn't
      // blocked by the resend cooldown.
      console.error("forgot-password OTP delivery failed", deliveryError.message);
      await PasswordReset.deleteOne({ user: user._id });
    }

    return res.status(200).json(generic);
  } catch (error) {
    console.error("forgot-password send-otp failed", error);
    return res.status(500).json({ message: "Could not send OTP." });
  }
});

router.post("/forgot-password/verify-otp", async (req, res) => {
  const invalid = { message: "Invalid or expired OTP. Please try again." };
  try {
    const identifier = String(req.body?.identifier || "").trim();
    const otp = String(req.body?.otp || "").trim();
    if (!identifier || otp.length !== OTP_LENGTH || !/^\d+$/.test(otp)) {
      return res.status(400).json({
        message: `Enter the ${OTP_LENGTH}-digit OTP.`,
      });
    }

    const user = await findUserByIdentifier(identifier);
    if (!canResetPassword(user)) {
      return res.status(400).json(invalid);
    }

    const record = await PasswordReset.findOne({ user: user._id });
    if (
      !record ||
      record.verified ||
      record.expiresAt.getTime() < Date.now() ||
      record.attempts >= MAX_VERIFY_ATTEMPTS
    ) {
      return res.status(400).json(invalid);
    }

    if (!safeEqual(record.otpHash, hashValue(otp))) {
      record.attempts += 1;
      if (record.attempts >= MAX_VERIFY_ATTEMPTS) {
        await record.deleteOne();
        return res.status(400).json({
          message: "Too many incorrect attempts. Request a new OTP.",
        });
      }
      await record.save();
      return res.status(400).json(invalid);
    }

    const resetToken = generateResetToken();
    record.verified = true;
    record.resetTokenHash = hashValue(resetToken);
    record.expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
    await record.save();

    return res.status(200).json({ message: "OTP verified.", resetToken });
  } catch (error) {
    console.error("forgot-password verify-otp failed", error);
    return res.status(500).json({ message: "Could not verify OTP." });
  }
});

router.post("/forgot-password/reset", async (req, res) => {
  const invalid = {
    message: "Your reset session has expired. Please start again.",
  };
  try {
    const identifier = String(req.body?.identifier || "").trim();
    const resetToken = String(req.body?.resetToken || "").trim();
    const password = String(req.body?.password || "");
    const confirmPassword = String(req.body?.confirmPassword ?? password);

    if (!identifier || !resetToken) {
      return res.status(400).json(invalid);
    }
    if (password.length < 6) {
      return res
        .status(400)
        .json({ message: "Password must be at least 6 characters." });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ message: "Passwords do not match." });
    }

    const user = await findUserByIdentifier(identifier);
    if (!canResetPassword(user)) {
      return res.status(400).json(invalid);
    }

    const record = await PasswordReset.findOne({ user: user._id });
    if (
      !record ||
      !record.verified ||
      !record.resetTokenHash ||
      record.expiresAt.getTime() < Date.now() ||
      !safeEqual(record.resetTokenHash, hashValue(resetToken))
    ) {
      return res.status(400).json(invalid);
    }

    user.password = await bcrypt.hash(password, 10);
    await user.save();
    await record.deleteOne();

    return res.status(200).json({
      message:
        "Password updated successfully. Please sign in with your new password.",
    });
  } catch (error) {
    console.error("forgot-password reset failed", error);
    return res.status(500).json({ message: "Could not update password." });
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

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Lets a signed-in user edit their own profile. Fields that affect access
// (mobile, role) can only be changed by an admin; active/allowed/password are
// never editable here.
router.patch("/me", async (req, res) => {
  if (errorCheck(req, res)) return;
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    const isAdmin = String(user.role).toLowerCase() === "admin";
    const previous = user.toObject();
    const body = req.body || {};

    if (body.firstName !== undefined) {
      const firstName = String(body.firstName).trim();
      if (!firstName) {
        return res.status(400).json({ message: "First name is required." });
      }
      user.firstName = firstName;
    }
    if (body.lastName !== undefined) {
      const lastName = String(body.lastName).trim();
      if (!lastName) {
        return res.status(400).json({ message: "Last name is required." });
      }
      user.lastName = lastName;
    }
    if (body.city !== undefined) user.city = String(body.city).trim();

    if (body.userName !== undefined || body.username !== undefined) {
      const nextUserName = String(body.userName ?? body.username ?? "")
        .trim()
        .toLowerCase();
      if (!USERNAME_REGEX.test(nextUserName)) {
        return res.status(400).json({
          message:
            "Username must be at least 3 characters (letters, numbers, ., _, -).",
        });
      }
      if (nextUserName !== user.userName) {
        const dup = await User.exists({
          _id: { $ne: user._id },
          userName: nextUserName,
        });
        if (dup) {
          return res.status(409).json({ message: "Username exists" });
        }
        user.userName = nextUserName;
      }
    }

    if (body.email !== undefined) {
      const nextEmail = String(body.email || "").trim().toLowerCase();
      if (nextEmail && !EMAIL_REGEX.test(nextEmail)) {
        return res.status(400).json({ message: "Enter a valid email address." });
      }
      if (nextEmail && nextEmail !== user.email) {
        const dup = await User.exists({
          _id: { $ne: user._id },
          email: nextEmail,
        });
        if (dup) {
          return res.status(409).json({ message: "Email already in use." });
        }
      }
      user.email = nextEmail || undefined;
    }

    if (isAdmin && (body.mobile !== undefined || body.phone !== undefined)) {
      const mobile = String(body.mobile ?? body.phone ?? "").trim();
      if (!/^(\+\d{1,3}[- ]?)?\d{10}$/.test(mobile)) {
        return res.status(400).json({ message: "Enter a valid mobile number." });
      }
      const dupMobile = await User.exists({
        _id: { $ne: user._id },
        mobile: { $in: phoneVariantsFor(mobile) },
      });
      if (dupMobile) {
        return res.status(409).json({ message: "Mobile number already in use." });
      }
      user.mobile = mobile;
    }

    if (isAdmin && (body.role !== undefined || body.userType !== undefined)) {
      const role = String(body.role ?? body.userType ?? "")
        .trim()
        .toLowerCase();
      if (!["participant", ...PORTAL_USER_ROLES].includes(role)) {
        return res.status(400).json({ message: "Invalid role." });
      }
      if (role !== "admin") {
        const otherAdmins = await User.countDocuments({
          _id: { $ne: user._id },
          role: "admin",
          active: { $ne: false },
          allowed: { $ne: false },
        });
        if (!otherAdmins) {
          return res.status(400).json({
            message: "You are the only admin. Make another admin first.",
          });
        }
      }
      user.role = role;
    }

    user.name = buildName(user.firstName, user.lastName, user.name);
    await user.save();
    await recordActivity({
      req,
      action: "update",
      entityType: "user",
      previous,
      next: user,
      entity: user,
    });

    return res.status(200).json({
      message: "Profile updated.",
      data: user.toJSON(),
    });
  } catch (error) {
    console.error("profile update failed", error);
    return res.status(500).json({ message: "Could not update profile." });
  }
});

// Change password for the signed-in user. The OTP always goes to the mobile
// number saved on the account; the client never supplies a number.
const loadSelfForPassword = async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) {
    res.status(404).json({ message: "User not found." });
    return null;
  }
  return user;
};

router.post("/me/password/send-otp", async (req, res) => {
  if (errorCheck(req, res)) return;
  try {
    const user = await loadSelfForPassword(req, res);
    if (!user) return;

    const maskedMobile = maskMobile(user.mobile);
    if (!maskedMobile) {
      return res.status(400).json({
        message:
          "No mobile number is saved on your account. Ask an admin to add one.",
      });
    }

    const existing = await PasswordReset.findOne({ user: user._id });
    if (
      existing &&
      Date.now() - new Date(existing.lastSentAt).getTime() < RESEND_COOLDOWN_MS
    ) {
      return res.status(429).json({
        message: "Please wait a few seconds before requesting another OTP.",
      });
    }

    const otp = generateOtp();
    await PasswordReset.findOneAndUpdate(
      { user: user._id },
      {
        user: user._id,
        otpHash: hashValue(otp),
        attempts: 0,
        verified: false,
        resetTokenHash: "",
        lastSentAt: new Date(),
        expiresAt: new Date(Date.now() + OTP_TTL_MS),
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    let delivery;
    try {
      delivery = await deliverOtp(user, otp);
    } catch (deliveryError) {
      console.error("change-password OTP delivery failed", deliveryError.message);
      await PasswordReset.deleteOne({ user: user._id });
      return res.status(502).json({
        message: "Could not send the OTP right now. Please try again.",
      });
    }

    return res.status(200).json({
      message: `OTP sent to ${maskedMobile}.`,
      maskedMobile,
      delivery,
    });
  } catch (error) {
    console.error("change-password send-otp failed", error);
    return res.status(500).json({ message: "Could not send OTP." });
  }
});

router.post("/me/password/verify-otp", async (req, res) => {
  if (errorCheck(req, res)) return;
  const invalid = { message: "Invalid or expired OTP. Please try again." };
  try {
    const otp = String(req.body?.otp || "").trim();
    if (otp.length !== OTP_LENGTH || !/^\d+$/.test(otp)) {
      return res.status(400).json({
        message: `Enter the ${OTP_LENGTH}-digit OTP.`,
      });
    }

    const user = await loadSelfForPassword(req, res);
    if (!user) return;

    const record = await PasswordReset.findOne({ user: user._id });
    if (
      !record ||
      record.verified ||
      record.expiresAt.getTime() < Date.now() ||
      record.attempts >= MAX_VERIFY_ATTEMPTS
    ) {
      return res.status(400).json(invalid);
    }

    if (!safeEqual(record.otpHash, hashValue(otp))) {
      record.attempts += 1;
      if (record.attempts >= MAX_VERIFY_ATTEMPTS) {
        await record.deleteOne();
        return res.status(400).json({
          message: "Too many incorrect attempts. Request a new OTP.",
        });
      }
      await record.save();
      return res.status(400).json(invalid);
    }

    const resetToken = generateResetToken();
    record.verified = true;
    record.resetTokenHash = hashValue(resetToken);
    record.expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
    await record.save();

    return res.status(200).json({ message: "OTP verified.", resetToken });
  } catch (error) {
    console.error("change-password verify-otp failed", error);
    return res.status(500).json({ message: "Could not verify OTP." });
  }
});

router.post("/me/password/reset", async (req, res) => {
  if (errorCheck(req, res)) return;
  const invalid = {
    message: "Your verification has expired. Please start again.",
  };
  try {
    const resetToken = String(req.body?.resetToken || "").trim();
    const password = String(req.body?.password || "");
    const confirmPassword = String(req.body?.confirmPassword ?? password);

    if (!resetToken) return res.status(400).json(invalid);
    if (password.length < 6) {
      return res
        .status(400)
        .json({ message: "Password must be at least 6 characters." });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ message: "Passwords do not match." });
    }

    const user = await loadSelfForPassword(req, res);
    if (!user) return;

    const record = await PasswordReset.findOne({ user: user._id });
    if (
      !record ||
      !record.verified ||
      !record.resetTokenHash ||
      record.expiresAt.getTime() < Date.now() ||
      !safeEqual(record.resetTokenHash, hashValue(resetToken))
    ) {
      return res.status(400).json(invalid);
    }

    user.password = await bcrypt.hash(password, 10);
    await user.save();
    await record.deleteOne();

    return res.status(200).json({
      message:
        "Password updated successfully. Please sign in with your new password.",
    });
  } catch (error) {
    console.error("change-password reset failed", error);
    return res.status(500).json({ message: "Could not update password." });
  }
});

router.get("/check-username", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const userName = String(req.query.userName || req.query.username || "")
      .trim()
      .toLowerCase();
    const excludeId = String(req.query.excludeId || "").trim();
    if (!userName || !USERNAME_REGEX.test(userName)) {
      return res.status(400).json({
        exists: false,
        message:
          "Username must be at least 3 characters (letters, numbers, ., _, -).",
      });
    }
    const query = { userName };
    if (excludeId) {
      query._id = { $ne: excludeId };
    }
    const exists = Boolean(await User.exists(query));
    return res.status(200).json({
      exists,
      message: exists ? "Username exists" : "Username success",
    });
  } catch (error) {
    console.error("check-username failed", error);
    return res.status(500).json({ message: "Could not verify username." });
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
    applyIdsFilter(filter, req.query.ids);
    if (req.query.role || req.query.userType) {
      filter.role = String(req.query.role || req.query.userType).toLowerCase();
    } else if (String(req.query.staffOnly || "") === "true") {
      filter.role = { $in: PORTAL_USER_ROLES };
    }
    if (req.query.q) {
      const q = String(req.query.q)
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [
        { name: new RegExp(q, "i") },
        { firstName: new RegExp(q, "i") },
        { lastName: new RegExp(q, "i") },
        { userName: new RegExp(q, "i") },
        { email: new RegExp(q, "i") },
        { mobile: new RegExp(q, "i") },
        { city: new RegExp(q, "i") },
      ];
    }
    const [total, data] = await Promise.all([
      Object.keys(filter).length
        ? User.countDocuments(filter)
        : User.estimatedDocumentCount(),
      User.find(filter)
        .select("-password")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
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
    const userName = String(req.body?.userName || req.body?.username || "")
      .trim()
      .toLowerCase();
    const email = String(req.body?.email || "").trim().toLowerCase();

    if (!firstName || !lastName || !userName || !mobile || !city || !password) {
      return res.status(400).json({
        message:
          "firstName, lastName, userName, mobile, city and password are required.",
      });
    }
    if (!USERNAME_REGEX.test(userName)) {
      return res.status(400).json({
        message:
          "Username must be at least 3 characters (letters, numbers, ., _, -).",
      });
    }
    if (!PORTAL_USER_ROLES.includes(userType)) {
      return res.status(400).json({
        message:
          "userType must be admin, manager, or accommodation_manager.",
      });
    }
    if (password.length < 6) {
      return res.status(400).json({ message: "Password must be at least 6 characters." });
    }
    if (!/^(\+\d{1,3}[- ]?)?\d{10}$/.test(mobile)) {
      return res.status(400).json({ message: "Enter a valid mobile number." });
    }

    if (await User.exists({ userName })) {
      return res.status(409).json({ message: "Username exists" });
    }

    const phoneVariants = phoneVariantsFor(mobile);
    const conflictOr = [{ mobile: { $in: phoneVariants } }];
    if (email) conflictOr.push({ email });

    const existing = await User.findOne({ $or: conflictOr });
    if (existing) {
      return res.status(409).json({
        message: "User with this mobile or email already exists.",
      });
    }

    const name = buildName(firstName, lastName);
    const doc = {
      name,
      firstName,
      lastName,
      userName,
      mobile,
      city,
      password: await bcrypt.hash(password, 10),
      role: userType,
      active: true,
      allowed: true,
    };
    if (email) {
      doc.email = email;
    }

    const user = await User.create(doc);
    await recordActivity({
      req,
      action: "create",
      entityType: "user",
      entity: user,
      next: user,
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

    const previous = user.toObject();
    if (req.body.firstName !== undefined) user.firstName = String(req.body.firstName).trim();
    if (req.body.lastName !== undefined) user.lastName = String(req.body.lastName).trim();
    if (req.body.city !== undefined) user.city = String(req.body.city).trim();
    if (req.body.userName !== undefined || req.body.username !== undefined) {
      const nextUserName = String(
        req.body.userName ?? req.body.username ?? "",
      )
        .trim()
        .toLowerCase();
      if (!nextUserName) {
        return res.status(400).json({ message: "Username is required." });
      }
      if (!USERNAME_REGEX.test(nextUserName)) {
        return res.status(400).json({
          message:
            "Username must be at least 3 characters (letters, numbers, ., _, -).",
        });
      }
      const dupUserName = await User.findOne({
        _id: { $ne: user._id },
        userName: nextUserName,
      });
      if (dupUserName) {
        return res.status(409).json({ message: "Username exists" });
      }
      user.userName = nextUserName;
    }
    if (req.body.mobile !== undefined || req.body.phone !== undefined) {
      const mobile = String(req.body.mobile || req.body.phone || "").trim();
      if (mobile && !/^(\+\d{1,3}[- ]?)?\d{10}$/.test(mobile)) {
        return res.status(400).json({ message: "Enter a valid mobile number." });
      }
      if (mobile) {
        const phoneVariants = phoneVariantsFor(mobile);
        const dupMobile = await User.findOne({
          _id: { $ne: user._id },
          mobile: { $in: phoneVariants },
        });
        if (dupMobile) {
          return res.status(409).json({ message: "Mobile number already in use." });
        }
      }
      user.mobile = mobile;
    }
    if (req.body.email !== undefined) {
      const nextEmail = String(req.body.email || "").trim().toLowerCase();
      user.email = nextEmail || undefined;
    }
    if (req.body.userType !== undefined || req.body.role !== undefined) {
      const role = normalizeRole(req.body.userType || req.body.role);
      if (!["participant", ...PORTAL_USER_ROLES].includes(role)) {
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
    await recordActivity({
      req,
      action: "update",
      entityType: "user",
      previous,
      next: user,
      entity: user,
    });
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
    const rows = await User.find({ _id: { $in: ids } });
    const result = await User.deleteMany({ _id: { $in: ids } });
    await recordActivityMany(req, "delete", "user", rows);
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
