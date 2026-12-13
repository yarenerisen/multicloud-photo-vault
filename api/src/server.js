import crypto from "node:crypto";
import express from "express";
import cors from "cors";
import { Firestore, FieldValue } from "@google-cloud/firestore";
import { requireUser } from "./auth.js";
import { presignUpload, presignDownload, deleteObjects, callbackSecret } from "./aws.js";

const db = new Firestore();
const photos = db.collection("photos");

const ALLOWED_TYPES = { "image/jpeg": "jpg", "image/png": "png" };

const app = express();
app.use(cors()); // token in Authorization header, no cookies
app.use(express.json({ limit: "16kb" }));

app.get("/health", (_req, res) => res.json({ ok: true }));

// Front-end runtime config (public values only, from Cloud Run env set by Terraform).
app.get("/config.json", (_req, res) => {
  res.set("cache-control", "no-store").json({
    apiUrl: "", // same origin
    clientId: process.env.ENTRA_CLIENT_ID,
    authority: process.env.ENTRA_AUTHORITY,
    apiScope: `api://${process.env.ENTRA_CLIENT_ID}/access_as_user`,
    gaMeasurementId: process.env.GA_MEASUREMENT_ID || "",
  });
});

// Built front end (copied into the image by the Dockerfile).
app.use(express.static(new URL("../public", import.meta.url).pathname, { index: "index.html" }));

// List the signed-in user's photos with short-lived download links.
app.get("/photos", requireUser, async (req, res) => {
  const snap = await photos.where("owner", "==", req.user.id).get();
  const items = await Promise.all(
    snap.docs.map(async (doc) => {
      const p = doc.data();
      return {
        id: doc.id,
        title: p.title,
        description: p.description ?? "",
        takenAt: p.takenAt ?? null,
        status: p.status,
        width: p.width ?? null,
        height: p.height ?? null,
        createdAt: p.createdAt?.toDate?.().toISOString() ?? null,
        url: await presignDownload(p.key),
        thumbnailUrl: p.thumbKey ? await presignDownload(p.thumbKey) : null,
      };
    }),
  );
  // Newest memory first: by the chosen date, then by upload time.
  const key = (p) => `${p.takenAt ?? (p.createdAt ?? "").slice(0, 10)}|${p.createdAt ?? ""}`;
  items.sort((a, b) => key(b).localeCompare(key(a)));
  res.json(items);
});

// "YYYY-MM-DD" (a real calendar date) or null
function parseDate(value) {
  if (value == null || value === "") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value) ? value : undefined;
}

// Create a memory (photo + optional date and note) and return a presigned S3 PUT URL.
app.post("/photos", requireUser, async (req, res) => {
  const { title, contentType, description, takenAt } = req.body || {};
  const ext = ALLOWED_TYPES[contentType];
  if (!ext) return res.status(400).json({ error: "only JPEG and PNG are allowed" });
  const date = parseDate(takenAt);
  if (date === undefined) return res.status(400).json({ error: "takenAt must be YYYY-MM-DD" });

  const id = crypto.randomUUID();
  const key = `uploads/${req.user.id}/${id}.${ext}`;
  await photos.doc(id).set({
    owner: req.user.id,
    title: String(title || "untitled").slice(0, 100),
    description: String(description || "").slice(0, 1000),
    takenAt: date,
    key,
    contentType,
    status: "pending",
    createdAt: FieldValue.serverTimestamp(),
  });
  res.status(201).json({ id, uploadUrl: await presignUpload(key, contentType) });
});

app.delete("/photos/:id", requireUser, async (req, res) => {
  const ref = photos.doc(req.params.id);
  const doc = await ref.get();
  if (!doc.exists || doc.data().owner !== req.user.id) return res.status(404).json({ error: "not found" });
  await deleteObjects([doc.data().key, doc.data().thumbKey]);
  await ref.delete();
  res.status(204).end();
});

// Called by the AWS Lambda after it has written the thumbnail.
app.post("/internal/processed", async (req, res) => {
  const given = Buffer.from(req.get("x-callback-secret") || "");
  const expected = Buffer.from(await callbackSecret());
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return res.status(403).json({ error: "forbidden" });
  }

  const { key, thumbKey, width, height } = req.body || {};
  const match = /^uploads\/[^/]+\/([0-9a-f-]{36})\.\w+$/.exec(key || "");
  if (!match) return res.status(400).json({ error: "bad key" });

  const ref = photos.doc(match[1]);
  if (!(await ref.get()).exists) return res.status(404).json({ error: "unknown photo" });
  await ref.update({ status: "ready", thumbKey, width, height, processedAt: FieldValue.serverTimestamp() });
  res.json({ ok: true });
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "internal error" });
});

const port = process.env.PORT || 8080;
app.listen(port, () => console.log(`photo-vault-api listening on ${port}`));
