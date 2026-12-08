const mongoose = require("mongoose");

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
eventSchema.index({ sport: 1, eventStartDateTime: 1 });
eventSchema.index({ eventGround: 1 });
eventSchema.index({ eventEnd: 1, eventStarted: 1 });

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
