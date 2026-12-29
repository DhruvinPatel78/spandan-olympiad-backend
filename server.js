const path = require("path");
const fs = require("fs");

const appEnv = String(process.env.APP_ENV || process.argv[2] || "").toLowerCase();
const envFile =
  appEnv === "staging"
    ? ".env.staging"
    : appEnv === "production"
      ? ".env.production"
      : ".env";
const envPath = path.join(__dirname, envFile);
const loadedEnv = fs.existsSync(envPath) ? envPath : path.join(__dirname, ".env");
require("dotenv").config({ path: loadedEnv });

console.log("APP_ENV =>", appEnv || "local", "| env file =>", path.basename(loadedEnv));

const express = require("express");
const compression = require("compression");
const mongoose = require("mongoose");
const cors = require("cors");

const userRouter = require("./routes/user");
const olympiadRouter = require("./routes/olympiad");
const registrationRouter = require("./routes/registration");
const playerRouter = require("./routes/player");
const teamRouter = require("./routes/team");
const sportRouter = require("./routes/sport");
const accommodationRouter = require("./routes/accommodation");
const eventRouter = require("./routes/event");
const imageRouter = require("./routes/image");
const activityLogRouter = require("./routes/activityLog");
const dashboardRouter = require("./routes/dashboard");
const visitorRouter = require("./routes/visitor");
const paidVisitorRouter = require("./routes/paidVisitor");
const meetingLocationRouter = require("./routes/meetingLocation");
const sportsConvenorRouter = require("./routes/sportsConvenor");
const travelRouter = require("./routes/travel");
const travelLocationRouter = require("./routes/travelLocation");
const tshirtRouter = require("./routes/tshirt");
const regionMediaRouter = require("./routes/regionMedia");

const app = express();
const PORT = process.env.PORT || 8090;

mongoose.set("strictQuery", false);
mongoose
  .connect(process.env.MONGO_URL)
  .then(async () => {
    console.log("Connected to MongoDB");
    await require("./models/player").migrateYskIndex();
    await require("./models/visitor").migrateBooleanAccommodation();
    await require("./models/team").migrateContactPersonToManager();
    await require("./models/team").migrateRemoveTravelFields();
    await require("./models/team").migrateAccommodationToPeople();
  })
  .catch((err) => console.error("MongoDB connection failed:", err.message));

const logger = (req, res, next) => {
  console.log(`${req.method}: Request received on ${req.url}`);
  next();
};

const normalizeOrigin = (value) => String(value || "").trim().replace(/\/+$/, "");

const whitelist = [
  process.env.FRONTEND_URL,
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5174",
  "http://localhost:3000",
  "http://localhost:4173",
]
  .map(normalizeOrigin)
  .filter(Boolean);

const isLocalDevOrigin = (origin = "") =>
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);

const isRenderOrigin = (origin = "") =>
  /^https:\/\/[\w.-]+\.onrender\.com$/i.test(origin);

app.use(
  cors({
    origin(origin, callback) {
      const normalized = normalizeOrigin(origin);
      // Render health checks and non-browser calls omit the Origin header.
      if (
        !normalized ||
        whitelist.includes(normalized) ||
        isLocalDevOrigin(normalized) ||
        isRenderOrigin(normalized)
      ) {
        callback(null, true);
        return;
      }
      callback(new Error("Not allowed by CORS"));
    },
  }),
);
app.use(logger);
app.use(compression());
app.use(express.json({ limit: "2mb" }));
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

app.get("/health", (_req, res) => {
  res.status(200).send("Hello..");
});

app.use("/user", userRouter);
app.use("/olympiad", olympiadRouter);
app.use("/registration", registrationRouter);
app.use("/player", playerRouter);
app.use("/team", teamRouter);
app.use("/sport", sportRouter);
app.use("/accommodation", accommodationRouter);
app.use("/event", eventRouter);
app.use("/image", imageRouter);
app.use("/logs", activityLogRouter);
app.use("/dashboard", dashboardRouter);
app.use("/visitor", visitorRouter);
app.use("/paid-visitor", paidVisitorRouter);
app.use("/meeting-location", meetingLocationRouter);
app.use("/sports-convenor", sportsConvenorRouter);
app.use("/travel", travelRouter);
app.use("/travel-location", travelLocationRouter);
app.use("/tshirt", tshirtRouter);
app.use("/region-media", regionMediaRouter);

app.use((err, _req, res, _next) => {
  console.error("unhandled error", err);
  if (err?.message === "Not allowed by CORS") {
    return res.status(403).json({ message: "CORS blocked." });
  }
  return res.status(500).json({ message: "Something went wrong." });
});

app.listen(PORT, () => {
  console.log(`Spandan Olympiad API running on ${PORT}`);
});
