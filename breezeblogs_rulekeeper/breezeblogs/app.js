/**
 * @fileOverview This file contains the implementation of a server using Express.js and MongoDB.
 * It includes routes for user registration, login, logout, and updating user interests.
 * The server connects to MongoDB using Mongoose and uses cookies for authentication.
 * @module app
 */

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const bodyParser = require("body-parser");
const cookieParser = require("cookie-parser");
const rulekeeper = require("../RuleKeeperMiddleware");
const rulekeeperAPI = require("../RuleKeeperMiddleware/api");
const app = express();
const unless = require("express-unless");
rulekeeper.init(mongoose);

verifyAuth.unless = unless;
app.use(verifyAuth.unless({ path: ["/register", "/login", "/logout"] }));

function verifyAuth(req, res, next) {
  const cookies = req.headers["cookie"].split("; ");
  // rulekeeper cookie starts with r
  let username = "";
  if (cookies[0][0] == "r") {
    username = cookies[1].split("=")[1];
  } else {
    username = cookies[0].split("=")[1];
  }

  if (!username) {
    res.status(401).send("Unauthorized");
    return;
  }
  rulekeeperAPI.sessionManagement.initSession(res, username);
  next();
}
rulekeeper.addContext(app);

const router = express.Router();
// Connect to MongoDB using Mongoose
/**
 * Connects to MongoDB.
 * @returns {Promise<void>} A promise that resolves when the connection is successful.
 */
const connectToMongoDB = () => {
  return new Promise((resolve, reject) => {
    mongoose.connect("mongodb://localhost:27017/auth_demo", {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });
    const db = mongoose.connection;

    db.on("error", (error) => {
      console.error("MongoDB connection error:", error);
      reject(error);
    });

    db.once("open", () => {
      console.log("Connected to MongoDB");
      resolve();
    });
  });
};

// Call the function to connect to MongoDB and wait for the connection to be open
/**
 * Starts the server and connects to MongoDB.
 * @returns {Promise<void>} A promise that resolves when the server is started.
 */
async function startServer() {
  try {
    await connectToMongoDB();

    // Start the server
    const PORT = 3000;
    app.listen(PORT, () => {
      console.log("Server is running on http://localhost:3000");
    });
  } catch (error) {
    console.error(error);
  }
}

// Create a user schema
/**
 * Represents the user schema.
 * @typedef {Object} UserSchema
 * @property {string} username - The username of the user.
 * @property {string} password - The password of the user.
 * @property {string[]} interests - The interests of the user.
 * @property {string} email - The email of the user.
 */

const usersSchema = new mongoose.Schema({
  username: String,
  password: String,
  interests: [String],
  email: String,
});

const blogpostsSchema = new mongoose.Schema({
  interest: String,
  content: String,
  author: String,
});

const advertiserSchema = new mongoose.Schema({
  username: String,
  password: String,
});

const users = mongoose.model("users", usersSchema);
const blogposts = mongoose.model("blogposts", blogpostsSchema);
const advertisers = mongoose.model("advertisers", advertiserSchema);

// Middleware
router.use(cors({ credentials: true, origin: true })); // Enable CORS for cookies
router.use(bodyParser.json());
router.use(cookieParser());

// Routes
router.post("/register", async (req, res) => {
  const { username, password, interests, email, request_consents } = req.body;
  const existingUser = await users.findOne({ username });
  if (existingUser) {
    return res.status(409).send("User already exists");
  }

  const newUser = {
    username: username,
    password: password,
    interests: interests,
    email: email,
    role: "User",
    entity: username,
  };
  var user = new users(newUser);
  rulekeeperAPI.sessionManagement.initSession(res, username);

  user.save(function (err) {
    if (err) {
      res.sendStatus(400);
    } else {
      res.sendStatus(200);
    }
  });
  rulekeeperAPI.userManagement.new_user(username, "User", username);
});

router.post("/login", async (req, res) => {
  const { username, password, uuid } = req.body;

  let user = await users.findOne(
    { username, password },
    { password: 1, username: 1 }
  );

  if (!user) {
    user = await advertisers.findOne(
      { username, password },
      { password: 1, username: 1 }
    );
    if (!user) {
      return res.status(401).send("Invalid credentials");
    }
  }
  let purposes = ["view blog", "marketing", "view interests"];
  const encodedCookie = Buffer.from(
    JSON.stringify({ purpose: purposes, uuid: uuid })
  ).toString("base64");
  res.cookie("rulekeeper", encodedCookie, {
    maxAge: 24 * 60 * 60 * 60,
    secure: false,
    sameSite: "none",
  });
  // Set a cookie for the authenticated user
  res.cookie("user", user.username, { sameSite: "none", secure: false });

  res.status(200).send("Login successful");
});

router.get("/logout", (req, res) => {
  // Clear the user cookie to log out
  res.clearCookie("user");
  res.status(200).send("Logout successful");
});

// Protected route - check if user is authenticated
router.get("/protected", (req, res) => {
  res.status(200).send("Hello, user! This is a protected route.");
});

router.put("/interests/:username", async (req, res) => {
  const requestedUsername = req.params.username;

  const newInterests = req.body.interests; // Assuming the interests are sent in the request body

  // Find the user by username and update interests
  const updatedUser = await users.findOneAndUpdate(
    { username: requestedUsername },
    { interests: newInterests },
    { new: true } // Return the updated user
  );

  if (!updatedUser) {
    return res.status(404).send("User not found");
  }

  res.status(200).send("User interests updated successfully");
});

router.get("/interests", async (req, res) => {
  const requestedUsername = req.body.username;
  // Find the user by username and retrieve their interests
  const user = await users.findOne(
    { username: requestedUsername },
    { interests: 1 }
  );

  if (!user) {
    return res.status(404).send("User not found");
  }

  const interests = user.interests || []; // Ensure interests is an array, default to an empty array if not set

  res.status(200).send(JSON.stringify(interests));
});

// Send marketing emails to users based on their interests
// Does not require authorization for testing purposes
router.post("/send-news-mails", async (req, res) => {
  let filter = {}; // Default filter to send to all users
  const foundUsers = await users.find(filter, { email: 1, username: 1 });

  // Simulate sending news emails (replace this with actual email sending logic)
  //foundUsers.forEach((user) => {
  //});
  const users_and_mails = [];
  foundUsers.forEach((user) => {
    const user_and_mail_string = user.username + "," + user.email;
    users_and_mails.push(user_and_mail_string);
  });

  const users_and_mails_return_string = users_and_mails.join(";");
  res.status(200).send(users_and_mails_return_string);
});

// Send marketing emails to users based on their interests
// Does not require authorization for testing purposes
router.post("/send-news-mails/:username", async (req, res) => {
  const requestedUsername = req.params.username;

  const foundUsers = await users.find(
    { username: requestedUsername },
    { email: 1 }
  );

  // Simulate sending news emails (replace this with actual email sending logic)
  //foundUsers.forEach((user) => {
  //    console.log('Sending news mail to', user.email);
  //});

  res.status(200).send("news emails sent successfully");
});

router.get("/blog-posts", async (req, res) => {
  const requestedUsername = req.body.username;

  // Find the user by username and retrieve their interests
  const user = await users.findOne(
    { username: requestedUsername },
    { interests: 1 }
  );

  if (!user) {
    return res.status(404).send("User not found");
  }

  const interests = user.interests;

  if (interests.length == 0) {
    res.status(404).send("User has no interests");
  }
  let posts_by_interests = {};
  posts_by_interests["posts_by_interests"] = {};
  for (let i = 0; i < interests.length; i++) {
    let user_interest = interests[i];
    let posts = await blogposts.find({ interest: user_interest });
    posts_by_interests["posts_by_interests"][user_interest] = posts;
  }
  res.status(200).send(JSON.stringify(posts_by_interests));
});

router.get("/test-maximum-data", async (req, res) => {
  const requestedUsername = req.body.username;
  // Find the user by username and retrieve their interests
  const user = await users.findOne(
    { username: requestedUsername },
    { interests: 1, email: 1 }
  );

  if (!user) {
    return res.status(404).send("User not found");
  }

  const interests = user.interests || []; // Ensure interests is an array, default to an empty array if not set

  res.status(200).send(JSON.stringify(interests));
});

router.get("/test-purpose-limitation", async (req, res) => {
  const requestedUsername = req.body.username;
  // Find the user by username and retrieve their interests
  const user = await users.findOne(
    { username: requestedUsername },
    { interests: 1 }
  );

  if (!user) {
    return res.status(404).send("User not found");
  }

  const interests = user.interests || []; // Ensure interests is an array, default to an empty array if not set

  res.status(200).send(JSON.stringify(interests));
});

app.use(router);
startServer();
