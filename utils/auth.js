const jwt = require("jsonwebtoken");
const User = require("../models/user");

const verifyToken = () => {
  return async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      req.error = { message: "no-token" };
      return next();
    }
    try {
      const decoded = jwt.verify(
        String(authHeader).replace(/^Bearer\s+/i, "").trim(),
        process.env.JWT_SECRET,
      );
      const account = await User.findById(decoded.id);
      if (!account || account.allowed === false || account.active === false) {
        req.error = { message: "TokenExpiredError" };
        return next();
      }
      req.user = {
        userName: account.userName || "",
        email: account.email || "",
        role: account.role,
        id: String(account._id || account.id),
        name: account.name,
      };
    } catch (error) {
      req.error = { message: error.name };
    }
    next();
  };
};

const errorCheck = (req, res) => {
  if (Object.prototype.hasOwnProperty.call(req, "error")) {
    const { message } = req.error;
    res.status(401).send({
      message:
        message === "no-token"
          ? "Please sign in."
          : "Session expired. Sign in again.",
    });
    return true;
  }
  return false;
};

const requireAdmin = (req, res, next) => {
  if (errorCheck(req, res)) {
    return;
  }
  if (String(req.user?.role || "").toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Admin access required." });
  }
  next();
};

module.exports = {
  verifyToken,
  errorCheck,
  requireAdmin,
};
