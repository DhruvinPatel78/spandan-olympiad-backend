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
  const email = String(process.env.ADMIN_EMAIL || "admin@spandan.local").toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || "Admin@12345");
  const name = String(process.env.ADMIN_NAME || "Spandan Admin");

  const nameParts = String(name).trim().split(/\s+/).filter(Boolean);
  const firstName = nameParts[0] || "Spandan";
  const lastName = nameParts.slice(1).join(" ") || "Admin";

  let admin = await User.findOne({ email });
  if (!admin) {
    admin = await User.create({
      name,
      firstName,
      lastName,
      email,
      mobile: "",
      phone: "",
      city: "Ahmedabad",
      password: await bcrypt.hash(password, 10),
      role: "admin",
      active: true,
      allowed: true,
    });
    console.log("Admin created:", email);
  } else {
    admin.role = "admin";
    admin.active = true;
    admin.allowed = true;
    if (!admin.firstName) admin.firstName = firstName;
    if (!admin.lastName) admin.lastName = lastName;
    if (!admin.city) admin.city = "Ahmedabad";
    await admin.save();
    console.log("Admin ensured:", email);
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
