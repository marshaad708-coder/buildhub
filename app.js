// BuildHub - user app
import { firebaseConfig, ADMIN_EMAILS } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtSize = (n) => { if (!n && n !== 0) return "-"; const u = ["B","KB","MB","GB"]; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return n.toFixed(i ? 1 : 0) + " " + u[i]; };
const fmtDate = (t) => { try { return new Date(t).toLocaleString(); } catch { return "-"; } };

// ---------- state ----------
let mode = "demo";            // becomes "live" when Firebase signs a user in
let fb = null;                // firebase handles when live
let me = null;                // {uid,email,name,photo,status}
let projects = [];
let current = null;           // open project
let openSince = null;         // activity timer for the open project
let pendingFile = null, pendingMeta = null;

// ---------- demo data (localStorage, clearly labelled Demo) ----------
const LS = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { localStorage.setItem(k, JSON.stringify(v)); } };
function seedDemo() {
  if (!localStorage.getItem("bh_demo_projects")) {
    LS.set("bh_demo_projects", [
      { id: "demo1", name: "Storage Doctor v1.1", type: "apk", size: 48069, uploaderEmail: "demo@buildhub.local", downloadUrl: "", fileMeta: "Android APK", features: ["Storage overview","Duplicate finder","Big files list","Battery info"], createdAt: Date.now() - 86400000, downloads: {} },
      { id: "demo2", name: "MomentClip AI (PC tool)", type: "zip", size: 5242880, uploaderEmail: "demo@buildhub.local", downloadUrl: "", fileMeta: "ZIP package", features: ["Paste a video link","Auto highlight clips","Download clips"], createdAt: Date.now() - 3600000, downloads: {} }
    ]);
    LS.set("bh_demo_reviews", []); LS.set("bh_demo_messages", []); LS.set("bh_demo_activity", []);
    LS.set("bh_demo_users", [{ uid: "demo-user", email: "demo@buildhub.local", name: "Demo User", status: "approved", whatsapp: "", online: true, lastActive: Date.now(), createdAt: Date.now() }]);
  }
}
function demoProjects() { return LS.get("bh_demo_projects", []); }
function saveDemoProjects(p) { LS.set("bh_demo_projects", p); }

// ---------- IndexedDB for uploaded files (this device only) ----------
// TODO(cloud-files): Firebase Storage needs the Blaze plan, which is not
// enabled on this project. Until a separate cloud file host is connected,
// uploaded files live in IndexedDB on the uploader's device and Firestore
// keeps the full project record. The in-app project link is the share link.
function idb() { return new Promise((res, rej) => { const r = indexedDB.open("buildhub-files", 1); r.onupgradeneeded = () => r.result.createObjectStore("files"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function idbPut(id, blob) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction("files", "readwrite"); t.objectStore("files").put(blob, id); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function idbGet(id) { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction("files").objectStore("files").get(id); q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error); }); }

// ---------- Firebase boot ----------
async function bootFirebase() {
  try {
    const appMod = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js");
    const authMod = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js");
    const fsMod = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js");
    const app = appMod.initializeApp(firebaseConfig);
    fb = { authMod, fsMod, auth: authMod.getAuth(app), db: fsMod.getFirestore(app) };
    try { await authMod.setPersistence(fb.auth, authMod.browserLocalPersistence); } catch {}
    authMod.onAuthStateChanged(fb.auth, onSignedIn);
  } catch (e) {
    $("loginMsg").textContent = "Live sign-in could not start here. Use Demo preview, or open this page from a web server with internet.";
  }
}
async function onSignedIn(user) {
  if (!user) return;
  mode = "live";
  const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = fb.fsMod;
  const ref = doc(fb.db, "users", user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    const isAdmin = ADMIN_EMAILS.includes(user.email);
    await setDoc(ref, { email: user.email, name: user.displayName || "", photo: user.photoURL || "", whatsapp: "", status: isAdmin ? "approved" : "pending", online: false, lastActive: Date.now(), createdAt: Date.now() });
  }
  const data = (await getDoc(ref)).data();
  me = { uid: user.uid, email: user.email, name: user.displayName || data.name || user.email, photo: user.photoURL || "", status: data.status };
  if (me.status !== "approved") {
    $("loginMsg").innerHTML = "Your account is <b>" + esc(me.status) + "</b>. Please wait for admin approval.<br>Status: " + esc(me.status);
    await fb.authMod.signOut(fb.auth).catch(() => {});
    me = null; return;
  }
  await updateDoc(ref, { online: true, lastActive: Date.now() });
  setInterval(() => { updateDoc(ref, { online: true, lastActive: Date.now() }).catch(() => {}); }, 60000);
  window.addEventListener("beforeunload", () => { updateDoc(ref, { online: false, lastActive: Date.now() }).catch(() => {}); logActivity("close"); });
  enterApp();
  subscribeProjects();
  subscribeMessages();
}
function subscribeMessages() {
  const { collection, onSnapshot } = fb.fsMod;
  onSnapshot(collection(fb.db, "messages"), (s) => {
    renderMyMessages(s.docs.map((d) => ({ id: d.id, ...d.data() })));
  });
}
// Discussion thread: my own messages + admin replies addressed to me, in time order.
function renderMyMessages(all) {
  if (!me) return;
  const mine = (all || []).filter((m) => !m.fromAdmin && (m.uid === me.uid || m.email === me.email));
  const replies = (all || []).filter((m) => m.fromAdmin && (m.toUid === me.uid || m.toEmail === me.email));
  const thread = [...mine, ...replies].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  $("myMessages").innerHTML = thread.map((m) => m.fromAdmin
    ? `<div class="msg-admin"><span class="badge">Admin</span> <span class="muted">${fmtDate(m.createdAt)}</span><p dir="auto">${esc(m.text)}</p></div>`
    : `<p class="muted">${fmtDate(m.createdAt)} - ${esc(m.text)}</p>`).join("");
}
function subscribeProjects() {
  const { collection, onSnapshot, query, orderBy } = fb.fsMod;
  onSnapshot(query(collection(fb.db, "projects"), orderBy("createdAt", "desc")), (s) => {
    projects = s.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderProjects();
  });
}

// ---------- data helpers (live + demo) ----------
async function addProject(p) {
  if (mode === "live") { const { collection, addDoc } = fb.fsMod; const r = await addDoc(collection(fb.db, "projects"), p); return r.id; }
  p.id = "p" + Date.now(); const all = demoProjects(); all.unshift(p); saveDemoProjects(all); projects = all; return p.id;
}
async function saveReview(r) {
  if (mode === "live") { const { collection, addDoc } = fb.fsMod; await addDoc(collection(fb.db, "reviews"), r); return; }
  const all = LS.get("bh_demo_reviews", []); all.unshift(r); LS.set("bh_demo_reviews", all);
}
async function sendMessage(m) {
  if (mode === "live") { const { collection, addDoc } = fb.fsMod; await addDoc(collection(fb.db, "messages"), m); return; }
  const all = LS.get("bh_demo_messages", []); all.unshift(m); LS.set("bh_demo_messages", all);
}
async function logActivity(action, project, endedAt) {
  if (!me || !project) return;
  const now = endedAt || Date.now();
  const entry = { uid: me.uid, email: me.email, projectId: project.id, projectName: project.name, action, startedAt: openSince || now, endedAt: now, durationSec: openSince ? Math.round((now - openSince) / 1000) : 0, date: new Date(now).toISOString().slice(0, 10) };
  if (mode === "live") { try { const { collection, addDoc } = fb.fsMod; await addDoc(collection(fb.db, "activity"), entry); } catch {} }
  else { const all = LS.get("bh_demo_activity", []); all.unshift(entry); LS.set("bh_demo_activity", all); }
}
async function markDownloaded(project) {
  project.downloads = project.downloads || {}; project.downloads[me.uid] = true;
  if (mode === "live") { try { const { doc, updateDoc } = fb.fsMod; await updateDoc(doc(fb.db, "projects", project.id), { ["downloads." + me.uid]: true }); } catch {} }
  else { const all = demoProjects(); const i = all.findIndex((x) => x.id === project.id); if (i >= 0) { all[i] = project; saveDemoProjects(all); } }
}

// ---------- UI ----------
function enterApp() {
  $("loginScreen").classList.add("hidden"); $("appShell").classList.remove("hidden");
  $("userName").textContent = me.name; if (me.photo) $("userPhoto").src = me.photo;
  const tag = mode === "demo" ? '<div class="demo-tag">DEMO MODE - sample data stored only in this browser</div>' : "";
  $("demoBanner").innerHTML = tag; renderProjects();
}
function showView(v) {
  ["projects","detail","review","upload","discussion"].forEach((x) => $("view-" + x).classList.toggle("hidden", x !== v));
  $("viewTitle").textContent = { projects: "Projects", detail: "Project detail", review: "Review", upload: "Upload project", discussion: "Discussion" }[v];
  document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === v || (v === "detail" || v === "review") && b.dataset.view === "projects"));
  if (v !== "detail" && current && openSince) { logActivity("close", current); openSince = null; }
  if (v === "discussion" && mode === "demo") renderMyMessages(LS.get("bh_demo_messages", []));
}
function renderProjects() {
  const q = ($("searchBox").value || "").toLowerCase();
  const list = projects.filter((p) => (p.name || "").toLowerCase().includes(q));
  $("projectGrid").innerHTML = list.map((p) => `
    <div class="card">
      <h3 style="margin:0 0 6px">${esc(p.name)}</h3>
      <p class="muted" style="margin:0 0 8px">${esc(p.type || "file")} &middot; ${fmtSize(p.size)} &middot; ${fmtDate(p.createdAt)}</p>
      <p>${(p.features || []).slice(0, 3).map((f) => '<span class="badge grey">' + esc(f) + "</span>").join(" ")}</p>
      <button class="btn small" data-open="${esc(p.id)}">Open</button>
    </div>`).join("");
  $("noProjects").classList.toggle("hidden", list.length > 0);
  document.querySelectorAll("[data-open]").forEach((b) => b.onclick = () => openProject(b.dataset.open));
}
function openProject(id) {
  current = projects.find((p) => p.id === id); if (!current) return;
  openSince = Date.now();
  $("dName").textContent = current.name;
  $("dMeta").textContent = (current.type || "file") + " · " + fmtSize(current.size) + " · uploaded by " + (current.uploaderEmail || "-") + " · " + fmtDate(current.createdAt);
  const link = location.origin + location.pathname + "#project/" + current.id;
  $("dLink").innerHTML = 'Project link: <a href="' + esc(link) + '">' + esc(link) + "</a>";
  $("dFeatures").innerHTML = (current.features || []).map((f) => "<li>" + esc(f) + "</li>").join("") || "<li>No features listed</li>";
  $("dNote").textContent = "Files uploaded in this phase are stored on the uploader's device (browser storage). On this device the Download button gives the real file; on other devices it shows this project record until cloud file hosting is connected.";
  showView("detail");
}

// ---------- analyze uploaded file ----------
function guessType(name) { const e = name.split(".").pop().toLowerCase(); return ["apk","zip","exe","msi"].includes(e) ? e : e || "other"; }
async function analyzeFile(file) {
  const feats = []; const type = guessType(file.name);
  feats.push("File size: " + fmtSize(file.size));
  if (type === "apk") feats.push("Android app (APK)");
  if (type === "exe" || type === "msi") feats.push("Windows PC software");
  if ((type === "zip" || type === "apk") && window.JSZip) {
    try {
      const zip = await JSZip.loadAsync(file);
      const names = Object.keys(zip.files);
      feats.push("Package with " + names.length + " files inside");
      const has = (re) => names.some((n) => re.test(n));
      if (has(/AndroidManifest\.xml$/i)) feats.push("Android app structure");
      if (has(/google-services\.json$|firebase/i)) feats.push("Login system (Firebase)");
      if (has(/\.html?$/i)) feats.push("Web interface");
      if (has(/\.dex$|classes/i)) feats.push("Built Android code");
      if (has(/assets\//i)) feats.push("Bundled assets / resources");
      if (has(/\.dll$/i)) feats.push("Windows libraries included");
      if (has(/\.json$|\.db$|sqlite/i)) feats.push("Local data storage");
      if (has(/\.mp3$|\.mp4$|\.wav$/i)) feats.push("Media files included");
      const key = names.filter((n) => !n.endsWith("/")).slice(0, 12);
      if (key.length) feats.push("Key files: " + key.join(", "));
    } catch { feats.push("Package could not be opened for analysis"); }
  }
  return { type, features: [...new Set(feats)] };
}

// ---------- events ----------
$("btnGoogle").onclick = async () => { if (!fb) { $("loginMsg").textContent = "Still connecting... check internet and try again, or use Demo preview."; return; } try { await fb.authMod.signInWithPopup(fb.auth, new fb.authMod.GoogleAuthProvider()); } catch (e) { $("loginMsg").textContent = "Sign-in failed: " + (e.code || e.message || e); } };

$("btnEmailLogin").onclick = async () => { if (!fb) { $("loginMsg").textContent = "Still connecting... check internet and try again."; return; } const em = $("loginEmail").value.trim(), pw = $("loginPass").value; if (!em || !pw) { $("loginMsg").textContent = "Write your email and password first."; return; } try { await fb.authMod.signInWithEmailAndPassword(fb.auth, em, pw); } catch (e) { $("loginMsg").textContent = "Login failed: " + (e.code || e.message || e); } };
$("btnEmailSignup").onclick = async () => { if (!fb) { $("loginMsg").textContent = "Still connecting... check internet and try again."; return; } const em = $("loginEmail").value.trim(), pw = $("loginPass").value; if (!em || !pw) { $("loginMsg").textContent = "Write an email and a password (6+ characters) first."; return; } try { await fb.authMod.createUserWithEmailAndPassword(fb.auth, em, pw); $("loginMsg").textContent = "Account created. Waiting for admin approval."; } catch (e) { $("loginMsg").textContent = "Sign up failed: " + (e.code || e.message || e); } };
$("btnForgot").onclick = async () => { if (!fb) { $("loginMsg").textContent = "Still connecting... check internet and try again."; return; } const em = $("loginEmail").value.trim(); if (!em) { $("loginMsg").textContent = "Write your email above first, then press Forgot password."; return; } try { await fb.authMod.sendPasswordResetEmail(fb.auth, em); $("loginMsg").textContent = "Password reset email sent. Check your inbox."; } catch (e) { $("loginMsg").textContent = "Reset failed: " + (e.code || e.message || e); } };
$("btnDemo").onclick = () => { seedDemo(); mode = "demo"; me = { uid: "demo-user", email: "demo@buildhub.local", name: "Demo User", photo: "", status: "approved" }; projects = demoProjects(); enterApp(); renderMyMessages(LS.get("bh_demo_messages", [])); };
const logout = async () => { if (mode === "live" && fb) await fb.authMod.signOut(fb.auth).catch(() => {}); location.reload(); };
$("btnLogoutSide").onclick = logout; $("btnLogoutBottom").onclick = logout;
document.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => showView(b.dataset.view));
$("searchBox").oninput = renderProjects;
$("btnBack").onclick = () => showView("projects");
$("btnBackFromReview").onclick = () => showView("detail");
$("btnReview").onclick = () => {
  if (!current) return;
  $("rName").textContent = "Review: " + current.name; $("rMsg").textContent = "";
  $("rFeatures").innerHTML = (current.features || []).map((f, i) => `
    <div class="feat-row"><span>${esc(f)}</span>
      <span class="choice"><button data-f="${i}" data-v="working">Working</button><button data-f="${i}" data-v="error">Error</button></span>
    </div>`).join("");
  $("rFeatures").querySelectorAll("button").forEach((b) => b.onclick = () => {
    $("rFeatures").querySelectorAll(`[data-f="${b.dataset.f}"]`).forEach((x) => x.className = "");
    b.className = b.dataset.v === "working" ? "sel-work" : "sel-err";
  });
  showView("review");
};
$("btnSaveReview").onclick = async () => {
  const answers = {};
  (current.features || []).forEach((f, i) => { const sel = $("rFeatures").querySelector(`[data-f="${i}"].sel-work, [data-f="${i}"].sel-err`); answers[f] = sel ? (sel.classList.contains("sel-work") ? "working" : "error") : "not tested"; });
  await saveReview({ projectId: current.id, projectName: current.name, uid: me.uid, email: me.email, answers, comment: $("rComment").value, lang: "any", createdAt: Date.now() });
  $("rMsg").textContent = "Review saved. Thank you."; await logActivity("review", current);
};
$("btnDownload").onclick = async () => {
  if (!current) return;
  const blob = await idbGet(current.id).catch(() => null);
  await markDownloaded(current); await logActivity("download", current);
  if (blob) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = current.fileName || current.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
  else alert("This project file is not stored on this device. Its full record is shown here; the file itself downloads on the uploader's device until cloud file hosting is connected.");
};
$("btnSendMsg").onclick = async () => {
  const text = $("msgText").value.trim(); if (!text) return;
  await sendMessage({ uid: me.uid, email: me.email, name: me.name, text, to: "admin", createdAt: Date.now() });
  $("msgText").value = ""; $("msgStatus").textContent = "Sent to admin.";
  if (mode === "demo") renderMyMessages(LS.get("bh_demo_messages", []));
  // live mode: the messages snapshot re-renders the thread, including admin replies
};
// upload
const dz = $("dropZone"), fi = $("fileInput");
dz.onclick = () => fi.click();
dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("over"); };
dz.ondragleave = () => dz.classList.remove("over");
dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove("over"); if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]); };
fi.onchange = () => { if (fi.files[0]) handleFile(fi.files[0]); };
async function handleFile(file) {
  pendingFile = file; $("fileInfo").textContent = "Analyzing " + file.name + " ...";
  pendingMeta = await analyzeFile(file);
  $("fileInfo").textContent = file.name + " · " + fmtSize(file.size) + " · type: " + pendingMeta.type;
  $("upName").value = file.name.replace(/\.[^.]+$/, "");
  $("upFeatures").value = pendingMeta.features.join("\n");
  $("analyzeBox").classList.remove("hidden");
}
$("btnSaveProject").onclick = async () => {
  if (!pendingFile) return;
  const p = { name: $("upName").value.trim() || pendingFile.name, type: pendingMeta.type, size: pendingFile.size, fileName: pendingFile.name, fileMeta: pendingMeta.type.toUpperCase() + " file, stored on uploader device in this phase", uploaderEmail: me.email, downloadUrl: "", features: $("upFeatures").value.split("\n").map((s) => s.trim()).filter(Boolean), createdAt: Date.now(), downloads: {} };
  const id = await addProject(p); p.id = id;
  try { await idbPut(id, pendingFile); } catch {}
  $("upMsg").textContent = "Project saved. Its in-app link is on the project page.";
  if (mode === "demo") { projects = demoProjects(); }
  pendingFile = null; $("analyzeBox").classList.add("hidden"); showView("projects"); renderProjects();
};

seedDemo();
bootFirebase();
