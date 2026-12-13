// Validates Microsoft Entra (External ID) access tokens: signature via the tenant's JWKS,
// issuer, audience and expiry.
import { createRemoteJWKSet, jwtVerify } from "jose";

const tenantId = process.env.ENTRA_TENANT_ID;
const clientId = process.env.ENTRA_CLIENT_ID;
const authority = (process.env.ENTRA_AUTHORITY || "").replace(/\/+$/, "");

let config;
async function oidcConfig() {
  if (!config) {
    const url = `${authority}/${tenantId}/v2.0/.well-known/openid-configuration`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`OIDC discovery failed: ${res.status}`);
    const doc = await res.json();
    config = { issuer: doc.issuer, jwks: createRemoteJWKSet(new URL(doc.jwks_uri)) };
  }
  return config;
}

export async function verifyToken(token) {
  const { issuer, jwks } = await oidcConfig();
  const { payload } = await jwtVerify(token, jwks, {
    issuer,
    audience: [clientId, `api://${clientId}`],
  });
  const scopes = String(payload.scp || "").split(" ");
  if (!scopes.includes("access_as_user")) throw new Error("missing scope access_as_user");
  return payload;
}

export function requireUser(req, res, next) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "missing bearer token" });

  verifyToken(token)
    .then((claims) => {
      req.user = { id: claims.oid || claims.sub, name: claims.name || claims.preferred_username || "" };
      next();
    })
    .catch((err) => {
      console.warn("token rejected:", err.message);
      res.status(401).json({ error: "invalid token" });
    });
}
