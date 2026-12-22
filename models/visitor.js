const mongoose = require("mongoose");

const visitorSchema = new mongoose.Schema(
  {
    registerId: { type: String, required: true, trim: true },
    memberType: { type: String, default: "", trim: true },
    familyId: { type: String, default: "", trim: true },
    memberName: { type: String, required: true, trim: true },
    regionName: { type: String, default: "", trim: true },
    city: { type: String, default: "", trim: true },
    mobileNo: { type: String, default: "", trim: true },
    membersDesignation: { type: String, default: "", trim: true },
    otherMember: { type: String, default: "", trim: true },
    dateOfArrival: { type: String, default: "", trim: true },
    timeOfArrival: { type: String, default: "", trim: true },
    modeOfTravel: { type: String, default: "", trim: true },
    arrivalStation: { type: String, default: "", trim: true },
    arrivalDetails: { type: String, default: "", trim: true },
    dateOfDeparture: { type: String, default: "", trim: true },
    timeOfDeparture: { type: String, default: "", trim: true },
    departureTravelMode: { type: String, default: "", trim: true },
    departureStation: { type: String, default: "", trim: true },
    departureDetails: { type: String, default: "", trim: true },
    remarks: { type: String, default: "", trim: true },
    arrivalPickedUp: { type: Boolean, default: false },
    hasAccommodation: { type: Boolean, default: false },
    checkedIn: { type: Boolean, default: false },
    meetingLocation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "MeetingLocation",
      default: null,
    },
    accommodation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Accommodation",
      default: null,
    },
    accommodationNote: { type: String, default: "", trim: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

visitorSchema.index({ registerId: 1 }, { unique: true });
visitorSchema.index({ memberName: 1 });
visitorSchema.index({ familyId: 1 });
visitorSchema.index({ mobileNo: 1 });
visitorSchema.index({ createdAt: -1 });
visitorSchema.index({ accommodation: 1 });
visitorSchema.index({ meetingLocation: 1 });
visitorSchema.index({ checkedIn: 1 });

visitorSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

/**
 * Older imports stored `accommodation` as a boolean Yes/No flag.
 * Move that into `hasAccommodation` and clear the invalid ObjectId value.
 */
visitorSchema.statics.migrateBooleanAccommodation = async function migrateBooleanAccommodation() {
  const result = await this.updateMany(
    { accommodation: { $type: "bool" } },
    [
      {
        $set: {
          hasAccommodation: "$accommodation",
          accommodation: null,
          accommodationNote: "",
        },
      },
    ],
  );
  if (result?.modifiedCount) {
    console.log(
      `Migrated ${result.modifiedCount} visitor accommodation boolean fields.`,
    );
  }
};

module.exports = mongoose.model("Visitor", visitorSchema);
