const mongoose = require("mongoose");

const entitySchema = new mongoose.Schema({
  entity: String,
  roles: [String],
});

module.exports = mongoose.model("entities", entitySchema);
