import { PublicClientApplication, InteractionRequiredAuthError } from "@azure/msal-browser";

// config.json is written by the deploy workflow from Terraform outputs (not secret).
const config = await fetch("/config.json").then((r) => r.json());

// ---------- Google Analytics 4 ----------
function initAnalytics(measurementId) {
  if (!measurementId) return;
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
  document.head.appendChild(s);
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    window.dataLayer.push(arguments);
  };
  window.gtag("js", new Date());
  window.gtag("config", measurementId);
}
function track(event, params = {}) {
  window.gtag?.("event", event, params);
}
initAnalytics(config.gaMeasurementId);

// ---------- Entra sign-in (MSAL) ----------
const msal = new PublicClientApplication({
  auth: {
    clientId: config.clientId,
    authority: config.authority,
    knownAuthorities: [new URL(config.authority).host],
    redirectUri: window.location.origin + "/",
  },
  cache: { cacheLocation: "sessionStorage" },
});
await msal.initialize();

const loginResult = await msal.handleRedirectPromise();
if (loginResult) {
  msal.setActiveAccount(loginResult.account);
  track("login", { method: "entra_id" });
}
const account = msal.getActiveAccount() || msal.getAllAccounts()[0];
if (account) msal.setActiveAccount(account);

const scopes = [config.apiScope];

async function getToken() {
  try {
    const r = await msal.acquireTokenSilent({ scopes, account: msal.getActiveAccount() });
    return r.accessToken;
  } catch (err) {
    if (err instanceof InteractionRequiredAuthError) {
      await msal.acquireTokenRedirect({ scopes });
    }
    throw err;
  }
}

async function api(path, options = {}) {
  const res = await fetch(config.apiUrl + path, {
    ...options,
    headers: { ...(options.headers || {}), authorization: `Bearer ${await getToken()}` },
  });
  if (!res.ok) throw new Error(`${options.method || "GET"} ${path}: ${res.status}`);
  return res.status === 204 ? null : res.json();
}

// ---------- UI ----------
const $ = (id) => document.getElementById(id);
const statusEl = $("status");

$("sign-in").onclick = () => msal.loginRedirect({ scopes });
$("sign-out").onclick = () => msal.logoutRedirect();

async function loadGallery() {
  const photos = await api("/photos");
  const gallery = $("gallery");
  gallery.replaceChildren();
  $("empty").hidden = photos.length > 0;

  for (const p of photos) {
    const card = document.createElement("figure");
    const img = document.createElement("img");
    img.alt = p.title;
    img.src = p.thumbnailUrl || p.url;
    const link = document.createElement("a");
    link.href = p.url;
    link.target = "_blank";
    link.rel = "noopener";
    link.append(img);

    const caption = document.createElement("figcaption");
    caption.textContent = p.title + (p.status === "ready" ? ` · ${p.width}×${p.height}` : " · işleniyor…");

    const del = document.createElement("button");
    del.textContent = "Sil";
    del.className = "secondary";
    del.onclick = async () => {
      await api(`/photos/${p.id}`, { method: "DELETE" });
      track("delete_photo");
      loadGallery();
    };

    caption.append(" ", del);
    card.append(link, caption);
    gallery.append(card);
  }

  // Thumbnails are made asynchronously by the Lambda; poll while any is pending.
  clearTimeout(pollTimer);
  if (photos.some((p) => p.status !== "ready")) pollTimer = setTimeout(loadGallery, 3000);
}
let pollTimer;

$("upload-form").onsubmit = async (e) => {
  e.preventDefault();
  const file = $("file").files[0];
  if (!file) return;
  statusEl.textContent = "Yükleniyor…";
  try {
    const { uploadUrl } = await api("/photos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: $("title").value || file.name, contentType: file.type }),
    });
    const put = await fetch(uploadUrl, { method: "PUT", headers: { "content-type": file.type }, body: file });
    if (!put.ok) throw new Error(`S3 upload failed: ${put.status}`);

    track("upload_photo", { file_type: file.type, file_size_kb: Math.round(file.size / 1024) });
    statusEl.textContent = "Yüklendi, küçük resim hazırlanıyor…";
    e.target.reset();
    loadGallery();
  } catch (err) {
    console.error(err);
    statusEl.textContent = "Hata: " + err.message;
  }
};

function render() {
  const acc = msal.getActiveAccount();
  $("sign-in").hidden = !!acc;
  $("sign-out").hidden = !acc;
  $("signed-out").hidden = !!acc;
  $("app").hidden = !acc;
  $("user-name").textContent = acc ? acc.name || acc.username : "";
  if (acc) loadGallery().catch((err) => (statusEl.textContent = "Hata: " + err.message));
}
render();
