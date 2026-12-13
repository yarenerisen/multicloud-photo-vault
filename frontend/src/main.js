import { PublicClientApplication, InteractionRequiredAuthError } from "@azure/msal-browser";
import * as exifr from "exifr/dist/lite.esm.mjs";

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
const longDate = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", year: "numeric" });
const monthYear = new Intl.DateTimeFormat("tr-TR", { month: "long", year: "numeric" });

// "YYYY-MM-DD" in local time (no UTC shift)
const isoDay = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fromIsoDay = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};

function toast(message, kind = "info") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = message;
  $("toasts").append(el);
  setTimeout(() => {
    el.classList.add("leaving");
    el.addEventListener("animationend", () => el.remove(), { once: true });
  }, 3600);
}

// floating pollen
(function pollen() {
  const field = document.querySelector(".pollen-field");
  for (let i = 0; i < 26; i++) {
    const p = document.createElement("span");
    p.style.left = `${Math.random() * 100}%`;
    p.style.top = `${30 + Math.random() * 70}%`;
    p.style.setProperty("--dx", `${Math.round(Math.random() * 120 - 60)}px`);
    p.style.animationDuration = `${8 + Math.random() * 10}s`;
    p.style.animationDelay = `${-Math.random() * 18}s`;
    field.append(p);
  }
})();

const signIn = () => msal.loginRedirect({ scopes });
$("sign-in").onclick = signIn;
$("hero-sign-in").onclick = signIn;
$("sign-out").onclick = () => msal.logoutRedirect();

// ---------- Timeline ----------
const trashIcon =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';

function memoryDay(p) {
  return p.takenAt ? fromIsoDay(p.takenAt) : p.createdAt ? new Date(p.createdAt) : null;
}

function memoryCard(p, index) {
  const ready = p.status === "ready";
  const day = memoryDay(p);
  const card = document.createElement("figure");
  card.className = "memory";
  card.style.setProperty("--tilt", `${[-2, 1.5, -1, 2.2, -1.6, 0.8][index % 6]}deg`);

  const photo = document.createElement("button");
  photo.type = "button";
  photo.className = "photo" + (ready ? "" : " processing");
  photo.title = "Anıyı aç";
  const img = document.createElement("img");
  img.alt = p.title;
  img.loading = "lazy";
  img.src = p.thumbnailUrl || p.url;
  photo.append(img);
  photo.onclick = () => openLightbox(p);

  const cap = document.createElement("figcaption");
  const date = document.createElement("p");
  date.className = "memory-date";
  date.textContent = day ? longDate.format(day) : "";
  const title = document.createElement("h3");
  title.className = "memory-title";
  title.textContent = p.title;
  cap.append(date, title);
  if (p.description) {
    const desc = document.createElement("p");
    desc.className = "memory-desc";
    desc.textContent = p.description;
    cap.append(desc);
  }

  const meta = document.createElement("div");
  meta.className = "memory-meta";
  const size = document.createElement("span");
  size.textContent = ready && p.width ? `${p.width} × ${p.height}` : "işleniyor…";
  const del = document.createElement("button");
  del.type = "button";
  del.className = "icon-btn";
  del.title = "Anıyı sil";
  del.setAttribute("aria-label", `${p.title} anısını sil`);
  del.innerHTML = trashIcon;
  del.onclick = async () => {
    if (!confirm(`"${p.title}" defterden silinsin mi?`)) return;
    try {
      await api(`/photos/${p.id}`, { method: "DELETE" });
      track("delete_photo");
      toast("Anı defterden çıkarıldı", "ok");
      loadGallery();
    } catch (err) {
      toast("Silinemedi: " + err.message, "error");
    }
  };
  meta.append(size, del);
  cap.append(meta);

  card.append(photo, cap);
  return card;
}

function renderTimeline(photos) {
  const gallery = $("gallery");
  gallery.replaceChildren();
  let currentKey = null;
  let grid = null;
  photos.forEach((p, i) => {
    const day = memoryDay(p);
    const key = day ? `${day.getFullYear()}-${day.getMonth()}` : "none";
    if (key !== currentKey) {
      currentKey = key;
      const head = document.createElement("h3");
      head.className = "month";
      head.innerHTML = '<svg aria-hidden="true"><use href="#bud" /></svg>';
      head.append(day ? monthYear.format(day) : "Tarihsiz");
      grid = document.createElement("div");
      grid.className = "memories";
      gallery.append(head, grid);
    }
    grid.append(memoryCard(p, i));
  });
}

function openLightbox(p) {
  const day = memoryDay(p);
  $("lightbox-img").src = p.url;
  $("lightbox-img").alt = p.title;
  $("lightbox-date").textContent = day ? longDate.format(day) : "";
  $("lightbox-title").textContent = p.title;
  $("lightbox-desc").textContent = p.description || "";
  $("lightbox").showModal();
}
$("lightbox-close").onclick = () => $("lightbox").close();
$("lightbox").onclick = (e) => {
  if (e.target === $("lightbox")) $("lightbox").close();
};

let pollTimer;
let waitingForThumb = false;

async function loadGallery() {
  const photos = await api("/photos");
  renderTimeline(photos);
  $("empty").hidden = photos.length > 0;
  $("count").textContent = photos.length ? `${photos.length} anı` : "";

  // Thumbnails are made asynchronously by the AWS Lambda; poll while any is pending.
  clearTimeout(pollTimer);
  if (photos.some((p) => p.status !== "ready")) {
    pollTimer = setTimeout(() => loadGallery().catch(console.error), 2500);
  } else if (waitingForThumb) {
    waitingForThumb = false;
    toast("Anın deftere işlendi ✿", "ok");
  }
}

// ---------- New memory form ----------
const fileInput = $("file");
const dropzone = $("dropzone");
const dateInput = $("taken-at");
let selectedFile = null;
dateInput.max = isoDay(new Date());

// Date the photo was taken: EXIF DateTimeOriginal when the file has it,
// otherwise the file's last-modified date. The user can always change it.
async function guessDate(file) {
  try {
    // Options object (the lite build cannot take a list of tag names).
    const exif = await exifr.parse(file, { ifd0: false, exif: true, gps: false, interop: false, ifd1: false });
    const d = exif?.DateTimeOriginal || exif?.CreateDate;
    if (d instanceof Date && !Number.isNaN(d.getTime())) return { date: d, source: "exif" };
  } catch {
    /* no EXIF (PNG, screenshot, edited image) */
  }
  return { date: new Date(file.lastModified || Date.now()), source: "file" };
}

async function selectFile(file) {
  if (!file) return;
  if (!["image/jpeg", "image/png"].includes(file.type)) {
    toast("Sadece JPEG veya PNG ekleyebilirsin", "error");
    return;
  }
  selectedFile = file;
  const preview = $("preview");
  if (preview.src) URL.revokeObjectURL(preview.src);
  preview.src = URL.createObjectURL(file);
  preview.hidden = false;
  $("drop-hint").hidden = true;
  $("file-name").textContent = `${file.name} · ${(file.size / 1024 / 1024).toFixed(2)} MB`;
  if (!$("title").value) $("title").value = file.name.replace(/\.[^.]+$/, "");
  $("upload-btn").disabled = false;

  const { date, source } = await guessDate(file);
  if (selectedFile !== file) return; // another file was picked meanwhile
  dateInput.value = isoDay(date);
  $("date-hint").textContent =
    source === "exif" ? "📷 Fotoğrafın çekildiği tarihten alındı" : "Dosya tarihinden alındı, istersen değiştir";
}

dateInput.oninput = () => ($("date-hint").textContent = "");
$("description").oninput = (e) => ($("desc-count").textContent = e.target.value.length);

function resetForm() {
  selectedFile = null;
  $("upload-form").reset();
  $("preview").hidden = true;
  $("drop-hint").hidden = false;
  $("file-name").textContent = "";
  $("date-hint").textContent = "";
  $("desc-count").textContent = "0";
  $("upload-btn").disabled = true;
  $("progress").hidden = true;
  $("progress-bar").style.width = "0";
}

fileInput.onchange = () => selectFile(fileInput.files[0]);
for (const ev of ["dragenter", "dragover"]) {
  dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    dropzone.classList.add("dragging");
  });
}
for (const ev of ["dragleave", "drop"]) {
  dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragging");
  });
}
dropzone.addEventListener("drop", (e) => selectFile(e.dataTransfer.files[0]));

// PUT to the presigned S3 URL with progress (fetch has no upload progress).
function putWithProgress(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", file.type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`S3 upload failed: ${xhr.status}`)));
    xhr.onerror = () => reject(new Error("S3 upload failed (network)"));
    xhr.send(file);
  });
}

$("upload-form").onsubmit = async (e) => {
  e.preventDefault();
  const file = selectedFile;
  if (!file) return;
  const btn = $("upload-btn");
  const description = $("description").value.trim();
  btn.disabled = true;
  btn.textContent = "Sayfaya işleniyor…";
  $("progress").hidden = false;
  try {
    const { uploadUrl } = await api("/photos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: $("title").value.trim() || file.name,
        contentType: file.type,
        takenAt: dateInput.value || null,
        description,
      }),
    });
    await putWithProgress(uploadUrl, file, (f) => ($("progress-bar").style.width = `${Math.round(f * 100)}%`));

    track("upload_photo", {
      file_type: file.type,
      file_size_kb: Math.round(file.size / 1024),
      has_description: description.length > 0,
      has_date: Boolean(dateInput.value),
    });
    toast("Fotoğraf kasaya kondu, küçük resim hazırlanıyor…");
    waitingForThumb = true;
    resetForm();
    await loadGallery();
  } catch (err) {
    console.error(err);
    toast("Hata: " + err.message, "error");
    btn.disabled = false;
  } finally {
    btn.textContent = "Deftere ekle";
  }
};

// ---------- Render ----------
function render() {
  const acc = msal.getActiveAccount();
  $("sign-in").hidden = !!acc;
  $("sign-out").hidden = !acc;
  $("user-chip").hidden = !acc;
  $("signed-out").hidden = !!acc;
  $("app").hidden = !acc;
  if (acc) {
    const name = acc.name || acc.username || "";
    $("user-name").textContent = name;
    $("user-avatar").textContent = name
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    loadGallery().catch((err) => toast("Hata: " + err.message, "error"));
  }
}
render();
