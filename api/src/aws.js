// AWS access from Cloud Run without any stored keys:
// the Cloud Run service account gets a Google-signed ID token from the metadata
// server and exchanges it for temporary AWS credentials (AssumeRoleWithWebIdentity).
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { fromWebToken } from "@aws-sdk/credential-providers";

const region = process.env.AWS_REGION;
const roleArn = process.env.AWS_ROLE_ARN;
const bucket = process.env.PHOTOS_BUCKET;

const METADATA_TOKEN_URL =
  "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity" +
  "?audience=sts.amazonaws.com&format=full";

async function googleIdToken() {
  const res = await fetch(METADATA_TOKEN_URL, { headers: { "Metadata-Flavor": "Google" } });
  if (!res.ok) throw new Error(`metadata server returned ${res.status}`);
  return res.text();
}

// On Cloud Run use the federated role; locally fall back to the default AWS chain.
const credentials = process.env.K_SERVICE
  ? async () =>
      fromWebToken({
        roleArn,
        webIdentityToken: await googleIdToken(),
        roleSessionName: "photo-vault-cloudrun",
        clientConfig: { region },
      })()
  : undefined;

const s3 = new S3Client({ region, credentials });
const secrets = new SecretsManagerClient({ region, credentials });

export function presignUpload(key, contentType) {
  return getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType }), {
    expiresIn: 300,
  });
}

export function presignDownload(key) {
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
}

export async function deleteObjects(keys) {
  const objects = keys.filter(Boolean).map((Key) => ({ Key }));
  if (objects.length === 0) return;
  await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects } }));
}

let cachedSecret;
export async function callbackSecret() {
  if (!cachedSecret) {
    const out = await secrets.send(new GetSecretValueCommand({ SecretId: process.env.CALLBACK_SECRET_NAME }));
    cachedSecret = out.SecretString;
  }
  return cachedSecret;
}
