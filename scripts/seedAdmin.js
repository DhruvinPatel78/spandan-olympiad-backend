const path = require("path");
const fs = require("fs");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const dotenv = require("dotenv");

const appEnv = String(process.env.APP_ENV || process.argv[2] || "").toLowerCase();
const envFile =
  appEnv === "staging"
    ? ".env.staging"
    : appEnv === "production"
      ? ".env.production"
      : ".env";
const envPath = path.join(__dirname, "..", envFile);
dotenv.config({ path: fs.existsSync(envPath) ? envPath : path.join(__dirname, "..", ".env") });

const User = require("../models/user");
const Olympiad = require("../models/olympiad");

async function run() {
  await mongoose.connect(process.env.MONGO_URL);

  // Migrate legacy userId/phone fields to userName/mobile before syncing unique index.
  const allUsers = await User.collection.find({}).toArray();
  for (const doc of allUsers) {
    const update = {};
    if (Object.prototype.hasOwnProperty.call(doc, "userId")) {
      update.$unset = { ...(update.$unset || {}), userId: 1 };
    }
    if (Object.prototype.hasOwnProperty.call(doc, "phone")) {
      update.$unset = { ...(update.$unset || {}), phone: 1 };
      if (!doc.mobile && doc.phone) {
        update.$set = { ...(update.$set || {}), mobile: doc.phone };
      }
    }
    if (!doc.userName) {
      const legacy = String(doc.userId || "").trim().toLowerCase();
      const fromName = `${doc.firstName || ""}${doc.lastName || ""}`
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, "");
      const fallback =
        legacy ||
        (doc.role === "admin" ? "admin" : fromName) ||
        `user_${String(doc._id).slice(-4)}`;
      update.$set = { ...(update.$set || {}), userName: fallback };
    }
    if (Object.keys(update).length) {
      await User.collection.updateOne({ _id: doc._id }, update);
    }
  }

  await User.syncIndexes();
  const email = String(process.env.ADMIN_EMAIL || "admin@spandan.local").toLowerCase();
  const userName = String(process.env.ADMIN_USERNAME || "admin").trim().toLowerCase();
  const mobile = String(process.env.ADMIN_MOBILE || "9999999990").trim();
  const password = String(process.env.ADMIN_PASSWORD || "Admin@12345");
  const name = String(process.env.ADMIN_NAME || "Spandan Admin");

  const nameParts = String(name).trim().split(/\s+/).filter(Boolean);
  const firstName = nameParts[0] || "Spandan";
  const lastName = nameParts.slice(1).join(" ") || "Admin";

  let admin = await User.findOne({ $or: [{ userName }, { email }, { mobile }] });
  if (!admin) {
    admin = await User.create({
      name,
      firstName,
      lastName,
      userName,
      email,
      mobile,
      city: "Ahmedabad",
      password: await bcrypt.hash(password, 10),
      role: "admin",
      active: true,
      allowed: true,
    });
    console.log("Admin created:", userName, email, mobile);
  } else {
    admin.role = "admin";
    admin.active = true;
    admin.allowed = true;
    if (!admin.userName) admin.userName = userName;
    if (!admin.firstName) admin.firstName = firstName;
    if (!admin.lastName) admin.lastName = lastName;
    if (!admin.city) admin.city = "Ahmedabad";
    if (mobile && !admin.mobile) {
      admin.mobile = mobile;
    }
    await admin.save();
    console.log("Admin ensured:", admin.userName, admin.email);
  }

  const existingOlympiad = await Olympiad.findOne({ slug: "spandan-math-olympiad-2026" });
  if (!existingOlympiad) {
    await Olympiad.create({
      title: "Spandan Math Olympiad 2026",
      slug: "spandan-math-olympiad-2026",
      description:
        "A school-level mathematics olympiad for grades 5–12. Register online and receive your hall ticket after confirmation.",
      category: "math",
      gradeFrom: 5,
      gradeTo: 12,
      registrationFee: 0,
      examDate: new Date("2026-08-15T09:00:00.000Z"),
      registrationOpensAt: new Date("2026-01-01T00:00:00.000Z"),
      registrationClosesAt: new Date("2026-07-31T23:59:59.000Z"),
      venue: "Participating schools / designated centers",
      maxSeats: 0,
      isPublished: true,
      isActive: true,
    });
    console.log("Sample olympiad created.");
  } else {
    console.log("Sample olympiad already exists.");
  }

  await mongoose.disconnect();
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
