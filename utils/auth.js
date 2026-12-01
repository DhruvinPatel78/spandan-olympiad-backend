const jwt = require("jsonwebtoken");
const User = require("../models/user");

const WRITE_METHODS = ["POST", "DELETE", "PATCH", "PUT"];

const verifyToken = (options = {}) => {
  const methods = options.methods;
  return async (req, res, next) => {
    if (methods && !methods.includes(req.method)) {
      return next();
    }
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

const requireAuth = (req, res, next) => {
  if (errorCheck(req, res)) {
    return;
  }
  next();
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

const requireStaff = (req, res, next) => {
  if (errorCheck(req, res)) {
    return;
  }
  const role = String(req.user?.role || "").toLowerCase();
  if (role !== "admin" && role !== "manager") {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  next();
};

module.exports = {
  verifyToken,
  errorCheck,
  requireAuth,
  requireAdmin,
  requireStaff,
  WRITE_METHODS,
};
