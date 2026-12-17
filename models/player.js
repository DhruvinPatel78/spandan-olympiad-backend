const mongoose = require("mongoose");

const T_SHIRT_SIZES = [
  "XS",
  "S",
  "M",
  "L",
  "XL",
  "XXL",
  "3XL",
  "4XL",
  "5XL",
  "6XL",
  "34",
  "36",
  "38",
  "40",
  "42",
  "44",
  "46",
];

const fileRefSchema = new mongoose.Schema(
  {
    url: { type: String, default: "" },
    name: { type: String, default: "" },
    awsId: { type: String, default: "" },
  },
  { _id: false },
);

const playerSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true, trim: true },
    middleName: { type: String, default: "", trim: true },
    lastName: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    dateOfBirth: { type: String, required: true, trim: true },
    familyId: { type: String, required: true, trim: true },
    yskNo: { type: String, default: "", trim: true },
    remarks: { type: String, default: "", trim: true },
    tShirtSize: {
      type: String,
      enum: T_SHIRT_SIZES,
      default: "M",
    },
    tShirtQuantity: {
      type: Number,
      min: 1,
      default: 1,
    },
    gender: {
      type: String,
      enum: ["male", "female", "other"],
      required: true,
    },
    region: { type: String, required: true, trim: true },
    council: { type: String, required: true, trim: true },
    photo: { type: fileRefSchema, default: () => ({}) },
    photoHd: { type: fileRefSchema, default: () => ({}) },
    aadharCard: { type: fileRefSchema, default: () => ({}) },
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

playerSchema.index({ mobile: 1 });
playerSchema.index({ familyId: 1 });
playerSchema.index({ createdAt: -1 });
playerSchema.index({ region: 1, council: 1 });
playerSchema.index({ gender: 1 });
playerSchema.index({ tShirtSize: 1 });

// YSK number is optional, but when provided it must be unique per player.
const YSK_UNIQUE_INDEX = "yskNo_unique_partial";
playerSchema.index(
  { yskNo: 1 },
  {
    name: YSK_UNIQUE_INDEX,
    unique: true,
    partialFilterExpression: { yskNo: { $gt: "" } },
  },
);

playerSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

const Player = mongoose.model("Player", playerSchema);
Player.T_SHIRT_SIZES = T_SHIRT_SIZES;

/**
 * Replaces the legacy full unique index on yskNo (which rejects more than one
 * blank value) with the partial unique index defined above.
 */
Player.migrateYskIndex = async () => {
  try {
    const indexes = await Player.collection.indexes();
    const legacy = indexes.find(
      (index) =>
        index.name !== YSK_UNIQUE_INDEX &&
        index.unique &&
        Object.keys(index.key || {}).length === 1 &&
        index.key.yskNo === 1 &&
        !index.partialFilterExpression,
    );
    if (legacy) {
      await Player.collection.dropIndex(legacy.name);
      console.log(`Dropped legacy YSK index ${legacy.name}`);
    }
    await Player.createIndexes();
  } catch (error) {
    console.error("YSK index migration failed:", error.message);
  }
};

module.exports = Player;
