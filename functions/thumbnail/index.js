// Triggered by S3 ObjectCreated events on uploads/<user>/<id>.<ext>.
// Writes a JPEG thumbnail to thumbnails/<user>/<id>.jpg, then tells the
// Cloud Run API (Google Cloud) that the photo is ready.
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { Jimp } from "jimp";

const s3 = new S3Client({});
const secrets = new SecretsManagerClient({});
const MAX_BYTES = 15 * 1024 * 1024;
const THUMB_SIZE = 400;

let secret;
async function callbackSecret() {
  if (!secret) {
    const out = await secrets.send(new GetSecretValueCommand({ SecretId: process.env.CALLBACK_SECRET_NAME }));
    secret = out.SecretString;
  }
  return secret;
}

async function processRecord(record) {
  const bucket = record.s3.bucket.name;
  const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, " "));
  if (!key.startsWith("uploads/")) return;
  if (record.s3.object.size > MAX_BYTES) {
    console.warn(`skipping ${key}: too large`);
    return;
  }

  const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const input = Buffer.from(await obj.Body.transformToByteArray());

  const image = await Jimp.fromBuffer(input);
  const { width, height } = image.bitmap;
  image.scaleToFit({ w: THUMB_SIZE, h: THUMB_SIZE });
  const thumb = await image.getBuffer("image/jpeg", { quality: 80 });

  const thumbKey = key.replace(/^uploads\//, "thumbnails/").replace(/\.\w+$/, ".jpg");
  await s3.send(
    new PutObjectCommand({ Bucket: bucket, Key: thumbKey, Body: thumb, ContentType: "image/jpeg" }),
  );

  const res = await fetch(`${process.env.API_URL}/internal/processed`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-callback-secret": await callbackSecret() },
    body: JSON.stringify({ key, thumbKey, width, height }),
  });
  if (!res.ok) throw new Error(`callback failed for ${key}: ${res.status} ${await res.text()}`);
  console.log(`thumbnail ready: ${thumbKey} (${width}x${height})`);
}

export async function handler(event) {
  for (const record of event.Records || []) {
    await processRecord(record);
  }
}
