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
const mongoose = require("mongoose");
const cors = require("cors");

const userRouter = require("./routes/user");
const olympiadRouter = require("./routes/olympiad");
const registrationRouter = require("./routes/registration");
const playerRouter = require("./routes/player");
const teamRouter = require("./routes/team");
const sportRouter = require("./routes/sport");
const eventRouter = require("./routes/event");
const imageRouter = require("./routes/image");
const activityLogRouter = require("./routes/activityLog");

const app = express();
const PORT = process.env.PORT || 8090;

mongoose.set("strictQuery", false);
mongoose
  .connect(process.env.MONGO_URL)
  .then(() => console.log("Connected to MongoDB"))
  .catch((err) => console.error("MongoDB connection failed:", err.message));

const logger = (req, res, next) => {
  console.log(`${req.method}: Request received on ${req.url}`);
  next();
};

const whitelist = [
  process.env.FRONTEND_URL,
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5174",
  "http://localhost:3000",
  "http://localhost:4173",
];

const isLocalDevOrigin = (origin = "") =>
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);

app.use(
  cors({
    origin(origin, callback) {
      console.log("========ORIGIN======", origin, "=======");
      console.log("========WHITELIST======");
      console.log(whitelist);
      if (!origin || whitelist.includes(origin) || isLocalDevOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
  }),
);
app.use(logger);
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
app.use("/event", eventRouter);
app.use("/image", imageRouter);
app.use("/logs", activityLogRouter);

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
