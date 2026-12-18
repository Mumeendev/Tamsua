"use strict";

require("dotenv").config();

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsPromises = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const { rateLimit } = require("express-rate-limit");
const { Pool } = require("pg");
const { v2: cloudinary } = require("cloudinary");

const app = express();
const port = Number(process.env.PORT) || 3000;
const sessionCookie = "tamsua_gallery_session";
const sessionDurationSeconds = 8 * 60 * 60;
const maxFileSize = 50 * 1024 * 1024;
const allowedMimeTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "video/quicktime"
]);

const requiredEnvironment = [
  "DATABASE_URL",
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
  "UPLOAD_USERNAME",
  "UPLOAD_PASSWORD",
  "SESSION_SECRET"
];

function assertEnvironment() {
  const missing = requiredEnvironment.filter(name => !process.env[name]);
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
}

function matchesSecret(input, expected) {
  const inputDigest = crypto.createHash("sha256").update(input).digest();
  const expectedDigest = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(inputDigest, expectedDigest);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true
});

app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      connectSrc: ["'self'", "https://formspree.io"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      imgSrc: ["'self'", "data:", "https://res.cloudinary.com"],
      mediaSrc: ["'self'", "https://res.cloudinary.com"],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      upgradeInsecureRequests: []
    }
  }
}));
app.use(express.json({ limit: "16kb" }));
app.use(cookieParser());

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please wait and try again." }
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Upload limit reached. Please try again later." }
});

const mediaUpload = multer({
  storage: multer.diskStorage({
    destination: os.tmpdir(),
    filename: (request, file, callback) => callback(null, crypto.randomUUID())
  }),
  limits: { fileSize: maxFileSize, files: 1 },
  fileFilter: (request, file, callback) => {
    if (!allowedMimeTypes.has(file.mimetype)) {
      callback(new Error("Choose a supported image or video file."));
      return;
    }
    callback(null, true);
  }
});

function requireGallerySession(request, response, next) {
  const token = request.cookies[sessionCookie];
  if (!token) {
    response.status(401).json({ error: "Please sign in to upload media." });
    return;
  }

  try {
    jwt.verify(token, process.env.SESSION_SECRET);
    next();
  } catch {
    response.clearCookie(sessionCookie, cookieOptions());
    response.status(401).json({ error: "Please sign in to upload media." });
  }
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: sessionDurationSeconds * 1000
  };
}

function uploadToCloudinary(filePath, resourceType) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      folder: "tamsua/gallery",
      resource_type: resourceType,
      unique_filename: true,
      overwrite: false
    }, (error, result) => {
      if (error) {
        reject(error);
      } else {
        resolve(result);
      }
    });
    const file = fs.createReadStream(filePath);
    file.on("error", reject);
    file.pipe(stream);
  });
}

async function removeTemporaryFile(file) {
  if (!file) return;
  try {
    await fsPromises.unlink(file.path);
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.error("Could not remove a temporary gallery upload.", error.message);
    }
  }
}

async function removeCloudinaryUpload(publicId, resourceType) {
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
  } catch (error) {
    console.error("Could not clean up an unrecorded gallery upload.", error.message);
  }
}

app.get("/api/health", (request, response) => {
  response.json({ status: "ok" });
});

app.get("/api/session", (request, response) => {
  const token = request.cookies[sessionCookie];
  if (!token) {
    response.status(401).json({ error: "Not signed in." });
    return;
  }

  try {
    jwt.verify(token, process.env.SESSION_SECRET);
    response.json({ authenticated: true });
  } catch {
    response.clearCookie(sessionCookie, cookieOptions());
    response.status(401).json({ error: "Not signed in." });
  }
});

app.post("/api/login", loginLimiter, (request, response) => {
  const { username, password } = request.body || {};
  if (
    typeof username !== "string" ||
    typeof password !== "string" ||
    !matchesSecret(username, process.env.UPLOAD_USERNAME) ||
    !matchesSecret(password, process.env.UPLOAD_PASSWORD)
  ) {
    response.status(401).json({ error: "The username or password is incorrect." });
    return;
  }

  const token = jwt.sign({ role: "gallery-uploader" }, process.env.SESSION_SECRET, {
    expiresIn: sessionDurationSeconds
  });
  response.cookie(sessionCookie, token, cookieOptions());
  response.json({ authenticated: true });
});

app.post("/api/logout", requireGallerySession, (request, response) => {
  response.clearCookie(sessionCookie, cookieOptions());
  response.status(204).end();
});

app.get("/api/media", async (request, response) => {
  try {
    const result = await pool.query(
      `SELECT id, category, slot, caption, media_url, resource_type, created_at
       FROM gallery_media
       ORDER BY created_at DESC, id DESC`
    );
    response.set("Cache-Control", "no-store");
    response.json({ media: result.rows });
  } catch (error) {
    console.error("Could not read gallery media.", error.message);
    response.status(503).json({ error: "The gallery is temporarily unavailable." });
  }
});

app.post(
  "/api/media",
  requireGallerySession,
  uploadLimiter,
  mediaUpload.single("file"),
  async (request, response) => {
    let uploaded;
    let resourceType;
    try {
      const body = request.body || {};
      const category = body.category;
      const slot = Number(body.slot);
      const caption = typeof body.caption === "string" ? body.caption.trim() : "";

      if (!["mining", "construction"].includes(category)) {
        response.status(400).json({ error: "Choose mining or construction." });
        return;
      }
      if (!Number.isInteger(slot) || slot < 1 || slot > 5) {
        response.status(400).json({ error: "Choose one of the five gallery spaces." });
        return;
      }
      if (!caption || caption.length > 500) {
        response.status(400).json({ error: "Add a caption of up to 500 characters." });
        return;
      }
      if (!request.file) {
        response.status(400).json({ error: "Choose a photo or video to upload." });
        return;
      }

      resourceType = request.file.mimetype.startsWith("video/") ? "video" : "image";
      uploaded = await uploadToCloudinary(request.file.path, resourceType);
      const result = await pool.query(
        `INSERT INTO gallery_media (category, slot, caption, media_url, public_id, resource_type)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, category, slot, caption, media_url, resource_type, created_at`,
        [category, slot, caption, uploaded.secure_url, uploaded.public_id, resourceType]
      );
      response.status(201).json({ media: result.rows[0] });
    } catch (error) {
      if (uploaded) {
        await removeCloudinaryUpload(uploaded.public_id, resourceType);
      }
      console.error("Could not save gallery media.", error.message);
      response.status(502).json({ error: "The upload could not be saved. Please try again." });
    } finally {
      await removeTemporaryFile(request.file);
    }
  }
);

app.get(["/", "/index.html"], (request, response) => {
  response.sendFile(path.join(__dirname, "index.html"));
});
app.get("/style.css", (request, response) => {
  response.sendFile(path.join(__dirname, "style.css"));
});
app.get("/script.js", (request, response) => {
  response.sendFile(path.join(__dirname, "script.js"));
});
app.use("/img", express.static(path.join(__dirname, "img"), { dotfiles: "deny" }));

app.use((request, response) => {
  if (request.path.startsWith("/api/")) {
    response.status(404).json({ error: "API endpoint not found." });
    return;
  }
  response.status(404).send("Not found");
});

app.use((error, request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  if (error instanceof multer.MulterError) {
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    response.status(status).json({
      error: status === 413 ? "Files must be 50 MB or smaller." : "The upload request is invalid."
    });
    return;
  }
  if (request.path.startsWith("/api/")) {
    response.status(400).json({ error: error.message || "The request could not be completed." });
    return;
  }
  response.status(404).send("Not found");
});

async function start() {
  assertEnvironment();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gallery_media (
      id BIGSERIAL PRIMARY KEY,
      category TEXT NOT NULL CHECK (category IN ('mining', 'construction')),
      slot SMALLINT NOT NULL CHECK (slot BETWEEN 1 AND 5),
      caption VARCHAR(500) NOT NULL,
      media_url TEXT NOT NULL,
      public_id TEXT NOT NULL,
      resource_type TEXT NOT NULL CHECK (resource_type IN ('image', 'video')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(
    "CREATE INDEX IF NOT EXISTS gallery_media_category_slot_created_idx ON gallery_media (category, slot, created_at DESC)"
  );
  app.listen(port, () => {
    console.log(`Tamsua gallery server listening on port ${port}.`);
  });
}

start().catch(error => {
  console.error("The Tamsua gallery server could not start.", error.message);
  process.exitCode = 1;
});
