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
    hasAccommodation: { type: Boolean, default: false },
    accommodation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Accommodation",
      default: null,
    },
    accommodationNote: { type: String, default: "", trim: true },
  },
  { _id: false },
);

// Per-player stay. Players on the same team can be housed separately.
const playerAccommodationSchema = new mongoose.Schema(
  {
    player: { type: mongoose.Schema.Types.ObjectId, ref: "Player", required: true },
    hasAccommodation: { type: Boolean, default: false },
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
    managerHasAccommodation: { type: Boolean, default: false },
    managerAccommodation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Accommodation",
      default: null,
    },
    managerAccommodationNote: { type: String, default: "", trim: true },
    coachHasAccommodation: { type: Boolean, default: false },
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

/**
 * Team stays used to be one accommodation for the whole team, with separate
 * stays only for gender mismatches. Copy that team stay onto each person who
 * does not already have their own, then clear the team-level location.
 */
Team.migrateAccommodationToPeople = async () => {
  try {
    const teams = await Team.collection
      .find({
        $or: [
          { accommodation: { $ne: null } },
          { accommodationNote: { $gt: "" } },
          {
            hasAccommodation: true,
            managerHasAccommodation: { $ne: true },
            coachHasAccommodation: { $ne: true },
            "caretakers.hasAccommodation": { $ne: true },
            "playerAccommodations.hasAccommodation": { $ne: true },
            "caretakers.accommodation": null,
            "playerAccommodations.accommodation": null,
            managerAccommodation: null,
            coachAccommodation: null,
          },
        ],
      })
      .toArray();

    if (!teams.length) return;

    const stayId = (value) => {
      if (!value) return null;
      return value;
    };
    const personStay = (has, accommodation, note, teamStay, teamNote, teamNeeds) => {
      if (accommodation || has) {
        return {
          hasAccommodation: true,
          accommodation: stayId(accommodation),
          accommodationNote: String(note || "").trim(),
        };
      }
      if (!teamNeeds) {
        return { hasAccommodation: false, accommodation: null, accommodationNote: "" };
      }
      return {
        hasAccommodation: true,
        accommodation: stayId(teamStay),
        accommodationNote: String(teamNote || "").trim(),
      };
    };

    await Team.collection.bulkWrite(
      teams.map((team) => {
        const teamNeeds = Boolean(team.hasAccommodation) || Boolean(team.accommodation);
        const teamStay = team.accommodation || null;
        const teamNote = team.accommodationNote || "";
        const managerNamed = String(team.managerName || team.contactPersonName || "").trim();
        const coachNamed = String(team.coachName || "").trim();
        const manager = managerNamed
          ? personStay(
              team.managerHasAccommodation,
              team.managerAccommodation,
              team.managerAccommodationNote,
              teamStay,
              teamNote,
              teamNeeds,
            )
          : { hasAccommodation: false, accommodation: null, accommodationNote: "" };
        const coach = coachNamed
          ? personStay(
              team.coachHasAccommodation,
              team.coachAccommodation,
              team.coachAccommodationNote,
              teamStay,
              teamNote,
              teamNeeds,
            )
          : { hasAccommodation: false, accommodation: null, accommodationNote: "" };
        const caretakers = (team.caretakers || []).map((caretaker) => ({
          ...caretaker,
          ...(String(caretaker?.name || "").trim()
            ? personStay(
                caretaker.hasAccommodation,
                caretaker.accommodation,
                caretaker.accommodationNote,
                teamStay,
                teamNote,
                teamNeeds,
              )
            : {
                hasAccommodation: false,
                accommodation: null,
                accommodationNote: "",
              }),
        }));
        const existingPlayers = new Map(
          (team.playerAccommodations || []).map((entry) => [String(entry.player), entry]),
        );
        const playerAccommodations = (team.players || [])
          .map((playerId) => {
            const saved = existingPlayers.get(String(playerId)) || {};
            const stay = personStay(
              saved.hasAccommodation,
              saved.accommodation,
              saved.accommodationNote,
              teamStay,
              teamNote,
              teamNeeds,
            );
            return stay.hasAccommodation
              ? { player: playerId, ...stay }
              : null;
          })
          .filter(Boolean);
        const hasAccommodation =
          manager.hasAccommodation ||
          coach.hasAccommodation ||
          caretakers.some((item) => item.hasAccommodation) ||
          playerAccommodations.length > 0;
        return {
          updateOne: {
            filter: { _id: team._id },
            update: {
              $set: {
                managerHasAccommodation: manager.hasAccommodation,
                managerAccommodation: manager.accommodation,
                managerAccommodationNote: manager.accommodationNote,
                coachHasAccommodation: coach.hasAccommodation,
                coachAccommodation: coach.accommodation,
                coachAccommodationNote: coach.accommodationNote,
                caretakers,
                playerAccommodations,
                hasAccommodation,
                accommodation: null,
                accommodationNote: "",
              },
            },
          },
        };
      }),
    );
    console.log(`Moved team accommodation onto people for ${teams.length} team(s)`);
  } catch (error) {
    console.error("Team accommodation migration failed:", error.message);
  }
};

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
