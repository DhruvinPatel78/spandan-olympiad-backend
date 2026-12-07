const mongoose = require("mongoose");

const eventSetSchema = new mongoose.Schema(
  {
    team1Score: { type: Number, default: 0, min: 0 },
    team2Score: { type: Number, default: 0, min: 0 },
    started: { type: Boolean, default: false },
    ended: { type: Boolean, default: false },
    winningTeam: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
    },
  },
  { _id: false },
);

const EXTRA_TYPES = ["wide", "noball", "bye", "legbye", "penalty"];
const WICKET_TYPES = [
  "bowled",
  "caught",
  "lbw",
  "runout",
  "stumped",
  "hitwicket",
  "retired",
  "obstructing",
  "handled",
  "timedout",
];

const cricketBallSchema = new mongoose.Schema(
  {
    over: { type: Number, default: 0, min: 0 },
    ballInOver: { type: Number, default: 0, min: 0 },
    batsman: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Player",
      default: null,
    },
    nonStriker: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Player",
      default: null,
    },
    bowler: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Player",
      default: null,
    },
    runsOffBat: { type: Number, default: 0, min: 0 },
    extraType: { type: String, default: null },
    extraRuns: { type: Number, default: 0, min: 0 },
    isWicket: { type: Boolean, default: false },
    wicketType: { type: String, default: null },
    dismissedPlayer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Player",
      default: null,
    },
    fielder: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Player",
      default: null,
    },
    isLegal: { type: Boolean, default: true },
    totalRuns: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
);

const cricketInningsSchema = new mongoose.Schema(
  {
    battingTeam: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
    },
    bowlingTeam: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
    },
    started: { type: Boolean, default: false },
    ended: { type: Boolean, default: false },
    target: { type: Number, default: null },
    runs: { type: Number, default: 0, min: 0 },
    wickets: { type: Number, default: 0, min: 0 },
    legalBalls: { type: Number, default: 0, min: 0 },
    extras: {
      wides: { type: Number, default: 0, min: 0 },
      noballs: { type: Number, default: 0, min: 0 },
      byes: { type: Number, default: 0, min: 0 },
      legbyes: { type: Number, default: 0, min: 0 },
      penalty: { type: Number, default: 0, min: 0 },
    },
    balls: { type: [cricketBallSchema], default: [] },
  },
  { _id: false },
);

const cricketStateSchema = new mongoose.Schema(
  {
    innings: { type: [cricketInningsSchema], default: [] },
    currentInningsIndex: { type: Number, default: -1 },
    strikerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Player",
      default: null,
    },
    nonStrikerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Player",
      default: null,
    },
    bowlerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Player",
      default: null,
    },
    lastBowlerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Player",
      default: null,
    },
    awaitingNewBatter: { type: Boolean, default: false },
    awaitingNewBowler: { type: Boolean, default: false },
  },
  { _id: false },
);

const eventSchema = new mongoose.Schema(
  {
    eventName: { type: String, required: true, trim: true },
    eventStartDateTime: { type: Date, required: true },
    team1: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: true,
    },
    team2: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      required: true,
    },
    eventType: {
      type: String,
      required: true,
      enum: ["male", "female", "mixed"],
      trim: true,
      lowercase: true,
    },
    sport: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Sport",
      required: true,
    },
    eventGround: { type: String, required: true, trim: true },
    isTeam1CheckedIn: { type: Boolean, default: false },
    isTeam2CheckedIn: { type: Boolean, default: false },
    eventStarted: { type: Boolean, default: false },
    // For set-based sports (volleyball), these are sets won.
    // For cricket, these mirror each team's innings runs.
    team1Score: { type: Number, default: 0, min: 0 },
    team2Score: { type: Number, default: 0, min: 0 },
    // Per-set / per-round point scores (volleyball).
    sets: { type: [eventSetSchema], default: [] },
    // Cricket limited-overs config + live state.
    maxOvers: { type: Number, default: null, min: 1 },
    tossWinner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
    },
    electedTo: { type: String, default: null },
    batFirst: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
    },
    manOfTheMatch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Player",
      default: null,
    },
    cricket: { type: cricketStateSchema, default: () => ({}) },
    winningTeam: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
    },
    eventEnd: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

eventSchema.index({ eventStartDateTime: 1 });
eventSchema.index({ eventType: 1, sport: 1 });

eventSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model("Event", eventSchema);
module.exports.EXTRA_TYPES = EXTRA_TYPES;
module.exports.WICKET_TYPES = WICKET_TYPES;
