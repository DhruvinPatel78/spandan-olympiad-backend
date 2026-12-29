const mongoose = require("mongoose");
const Player = require("./player");

const fileRefSchema = new mongoose.Schema(
  {
    url: { type: String, default: "" },
    name: { type: String, default: "" },
    awsId: { type: String, default: "" },
  },
  { _id: false },
);

const caretakerSchema = new mongoose.Schema(
  {
    name: { type: String, default: "", trim: true },
    number: { type: String, default: "", trim: true },
    gender: {
      type: String,
      enum: ["male", "female", "other", ""],
      default: "",
    },
    tShirtSize: {
      type: String,
      enum: [...Player.T_SHIRT_SIZES, ""],
      default: "",
    },
    tShirtQuantity: {
      type: Number,
      min: 1,
      default: 1,
    },
    // Only used when the caretaker's gender differs from a male/female team.
    accommodation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Accommodation",
      default: null,
    },
    accommodationNote: { type: String, default: "", trim: true },
  },
  { _id: false },
);

// Separate stay for a player whose gender differs from a male/female team.
const playerAccommodationSchema = new mongoose.Schema(
  {
    player: { type: mongoose.Schema.Types.ObjectId, ref: "Player", required: true },
    accommodation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Accommodation",
      default: null,
    },
    accommodationNote: { type: String, default: "", trim: true },
  },
  { _id: false },
);

const teamSchema = new mongoose.Schema(
  {
    teamName: { type: String, required: true, trim: true },
    teamType: {
      type: String,
      required: true,
      enum: ["male", "female", "mixed"],
      trim: true,
      lowercase: true,
    },
    sport: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Sport",
      default: null,
    },
    hasAccommodation: { type: Boolean, default: false },
    accommodation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Accommodation",
      default: null,
    },
    accommodationNote: { type: String, default: "", trim: true },
    sponsor: { type: String, default: "", trim: true },
    region: { type: String, required: true, trim: true },
    council: { type: String, required: true, trim: true },
    captain: { type: String, required: true, trim: true },
    viceCaptain: { type: String, default: "", trim: true },
    contactPersonName: { type: String, default: "", trim: true },
    contactPersonNumber: { type: String, default: "", trim: true },
    managerName: { type: String, default: "", trim: true },
    managerNumber: { type: String, default: "", trim: true },
    managerGender: {
      type: String,
      enum: ["male", "female", "other", ""],
      default: "",
    },
    managerTShirtSize: {
      type: String,
      enum: [...Player.T_SHIRT_SIZES, ""],
      default: "",
    },
    managerTShirtQuantity: {
      type: Number,
      min: 0,
      default: 1,
    },
    coachName: { type: String, default: "", trim: true },
    coachNumber: { type: String, default: "", trim: true },
    coachGender: {
      type: String,
      enum: ["male", "female", "other", ""],
      default: "",
    },
    coachTShirtSize: {
      type: String,
      enum: [...Player.T_SHIRT_SIZES, ""],
      default: "M",
    },
    coachTShirtQuantity: {
      type: Number,
      min: 0,
      default: 1,
    },
    // Separate stay for a manager/coach whose gender differs from a male/female team.
    managerAccommodation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Accommodation",
      default: null,
    },
    managerAccommodationNote: { type: String, default: "", trim: true },
    coachAccommodation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Accommodation",
      default: null,
    },
    coachAccommodationNote: { type: String, default: "", trim: true },
    caretakers: { type: [caretakerSchema], default: [] },
    playerAccommodations: { type: [playerAccommodationSchema], default: [] },
    players: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Player",
      },
    ],
    photo: { type: fileRefSchema, default: () => ({}) },
    photoHd: { type: fileRefSchema, default: () => ({}) },
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

teamSchema.index({ teamName: 1 });
teamSchema.index({ region: 1, council: 1 });
teamSchema.index({ createdAt: -1 });
teamSchema.index({ sport: 1 });
teamSchema.index({ teamType: 1 });
teamSchema.index({ players: 1 });

teamSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

const Team = mongoose.model("Team", teamSchema);

Team.migrateContactPersonToManager = async () => {
  try {
    const teams = await Team.collection
      .find({
        $or: [
          { managerName: { $exists: false } },
          { managerName: null },
          { managerName: "" },
          { managerNumber: { $exists: false } },
          { managerNumber: null },
          { managerNumber: "" },
        ],
      })
      .project({
        contactPersonName: 1,
        contactPersonNumber: 1,
        managerName: 1,
        managerNumber: 1,
      })
      .toArray();

    if (!teams.length) return;

    await Team.collection.bulkWrite(
      teams.map((team) => ({
        updateOne: {
          filter: { _id: team._id },
          update: {
            $set: {
              managerName: String(team.managerName || team.contactPersonName || "").trim(),
              managerNumber: String(
                team.managerNumber || team.contactPersonNumber || "",
              ).trim(),
            },
          },
        },
      })),
    );
    console.log(`Copied contact person to manager for ${teams.length} team(s)`);
  } catch (error) {
    console.error("Manager migration failed:", error.message);
  }
};

const TEAM_TRAVEL_FIELDS = [
  "dateOfArrival",
  "timeOfArrival",
  "modeOfTravel",
  "arrivalStation",
  "dateOfDeparture",
  "timeOfDeparture",
  "departureTravelMode",
  "departureStation",
];

Team.migrateRemoveTravelFields = async () => {
  try {
    const result = await Team.collection.updateMany(
      {
        $or: TEAM_TRAVEL_FIELDS.map((field) => ({ [field]: { $exists: true } })),
      },
      {
        $unset: Object.fromEntries(TEAM_TRAVEL_FIELDS.map((field) => [field, ""])),
      },
    );
    if (result.modifiedCount) {
      console.log(`Removed travel fields from ${result.modifiedCount} team(s)`);
    }
  } catch (error) {
    console.error("Team travel field removal failed:", error.message);
  }
};

module.exports = Team;
