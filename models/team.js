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
    contactPersonName: { type: String, required: true, trim: true },
    contactPersonNumber: { type: String, required: true, trim: true },
    managerName: { type: String, default: "", trim: true },
    managerNumber: { type: String, default: "", trim: true },
    managerTShirtSize: {
      type: String,
      enum: [...Player.T_SHIRT_SIZES, ""],
      default: "",
    },
    managerTShirtQuantity: {
      type: Number,
      min: 1,
      default: 1,
    },
    coachName: { type: String, default: "", trim: true },
    coachNumber: { type: String, default: "", trim: true },
    coachTShirtSize: {
      type: String,
      enum: Player.T_SHIRT_SIZES,
      default: "M",
    },
    coachTShirtQuantity: {
      type: Number,
      min: 1,
      default: 1,
    },
    caretakers: { type: [caretakerSchema], default: [] },
    dateOfArrival: { type: String, default: "", trim: true },
    timeOfArrival: { type: String, default: "", trim: true },
    modeOfTravel: { type: String, default: "", trim: true },
    arrivalStation: { type: String, default: "", trim: true },
    dateOfDeparture: { type: String, default: "", trim: true },
    timeOfDeparture: { type: String, default: "", trim: true },
    departureTravelMode: { type: String, default: "", trim: true },
    departureStation: { type: String, default: "", trim: true },
    players: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Player",
      },
    ],
    photo: { type: fileRefSchema, default: () => ({}) },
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

module.exports = Team;
