// BuildHub - admin dashboard (separate page, admin only)
import { firebaseConfig, ADMIN_EMAILS, WHATSAPP_API } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtSize = (n) => { if (!n && n !== 0) return "-"; const u = ["B","KB","MB","GB"]; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return n.toFixed(i ? 1 : 0) + " " + u[i]; };
const fmtDate = (t) => { if (!t) return "-"; try { return new Date(t).toLocaleString(); } catch { return "-"; } };
const LS = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { localStorage.setItem(k, JSON.stringify(v)); } };

let mode = "demo", fb = null, adminEmail = "";
let users = [], projects = [], reviews = [], inbox = [], activity = [];
let admPendingFile = null, admPendingMeta = null, admLastSaved = null;
let waOpened = new Set(), waCursor = -1; // WhatsApp broadcast: uids already opened + guided-flow position

// ---------- IndexedDB for uploaded files (this device only, same store as user app) ----------
function idb() { return new Promise((res, rej) => { const r = indexedDB.open("buildhub-files", 1); r.onupgradeneeded = () => r.result.createObjectStore("files"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function idbPut(id, blob) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction("files", "readwrite"); t.objectStore("files").put(blob, id); t.oncomplete = res; t.onerror = () => rej(t.error); }); }

// ---------- analyze uploaded file (same logic as the user side) ----------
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

// ---------- WhatsApp notify helpers ----------
// One URL builder for every WhatsApp link: on a desktop browser go straight
// into WhatsApp Web (web.whatsapp.com/send) so the session already logged in
// in that same browser is used - wa.me lands on a login/download page there.
// On a phone keep wa.me so the WhatsApp / WhatsApp Business app opens.
function waUrl(digits, text) {
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  if (isMobile) return "https://wa.me/" + digits + "?text=" + encodeURIComponent(text);
  return "https://web.whatsapp.com/send?phone=" + digits + "&text=" + encodeURIComponent(text);
}
function waTargets(project) {
  const msg = "New project is uploaded, please check it - " + project.name + " on BuildHub";
  return users.filter((u) => u.status === "approved" && u.whatsapp).map((u) => ({ name: u.name || u.email, url: waUrl(String(u.whatsapp).replace(/[^0-9]/g, ""), msg) }));
}
// ---------- WhatsApp broadcast (message every saved number, one chat at a time) ----------
function waContactsList() {
  // Same source + filter as waTargets: approved users with a saved WhatsApp number.
  // Works for live data and demo data alike, because both fill the shared users array.
  return users.filter((u) => u.status === "approved" && u.whatsapp)
    .map((u) => ({ uid: u.uid, name: u.name || u.email, number: String(u.whatsapp).replace(/[^0-9]/g, "") }));
}
function waBroadcastUrl(contact) {
  const text = ($("waBroadcastText").value || "").trim() || "New project is uploaded, please check it";
  return waUrl(contact.number, text);
}
function waOpenContact(contact) {
  window.open(waBroadcastUrl(contact), "_blank");
  waOpened.add(contact.uid);
}
function renderWhatsApp() {
  const root = $("waContacts"); if (!root) return;
  const contacts = waContactsList();
  if (waCursor >= contacts.length) waCursor = contacts.length - 1;
  $("waNext").disabled = !(waCursor >= 0 && waCursor < contacts.length - 1);
  $("waProgress").textContent = contacts.length ? waOpened.size + " of " + contacts.length + " opened" : "";
  if (!contacts.length) {
    root.innerHTML = '<p class="muted">No WhatsApp numbers saved yet - save a user\'s number in Requests/Users first.</p>';
    return;
  }
  root.innerHTML = contacts.map((c) => `<div class="adm-wa-contact">
      <div class="adm-wa-info">
        <div class="adm-user-name">${esc(c.name)}</div>
        <div class="muted adm-wa-num">${esc(c.number)}</div>
      </div>
      ${waOpened.has(c.uid) ? '<span class="badge good">Opened</span>' : ""}
      <button class="btn small adm-wa-btn" data-wasend="${esc(c.uid)}">Send</button>
    </div>`).join("");
  root.querySelectorAll("[data-wasend]").forEach((b) => b.onclick = () => {
    const c = waContactsList().find((x) => x.uid === b.dataset.wasend);
    if (!c) return;
    waOpenContact(c);
    renderWhatsApp();
  });
}
async function logAdminActivity(action, project) {
  const now = Date.now();
  const entry = { uid: "admin", email: adminEmail, projectId: project.id, projectName: project.name, action, startedAt: now, endedAt: now, durationSec: 0, date: new Date(now).toISOString().slice(0, 10) };
  if (mode === "live") { try { const { collection, addDoc } = fb.fsMod; await addDoc(collection(fb.db, "activity"), entry); } catch {} }
  else { activity.unshift(entry); LS.set("bh_demo_activity", activity); }
}


// ---------- demo seed ----------
function seedDemo() {
  if (!localStorage.getItem("bh_demo_projects")) {
    LS.set("bh_demo_projects", [{ id: "demo1", name: "Storage Doctor v1.1", type: "apk", size: 48069, uploaderEmail: "demo@buildhub.local", features: ["Storage overview","Duplicate finder"], createdAt: Date.now() - 86400000, downloads: { "demo-user": true } }]);
    LS.set("bh_demo_reviews", []); LS.set("bh_demo_messages", []); LS.set("bh_demo_activity", []);
  }
  if (!localStorage.getItem("bh_demo_users")) {
    LS.set("bh_demo_users", [
      { uid: "demo-user", email: "demo@buildhub.local", name: "Demo User", status: "approved", whatsapp: "", online: true, lastActive: Date.now(), createdAt: Date.now() },
      { uid: "demo-farhan", email: "farhan@example.com", name: "Farhan", status: "pending", whatsapp: "", online: false, lastActive: Date.now() - 7200000, createdAt: Date.now() - 86400000 }
    ]);
  }
}
function loadDemo() {
  users = LS.get("bh_demo_users", []); projects = LS.get("bh_demo_projects", []);
  reviews = LS.get("bh_demo_reviews", []); inbox = LS.get("bh_demo_messages", []); activity = LS.get("bh_demo_activity", []);
  renderAll();
}

// ---------- live data ----------
async function boot() {
  try {
    const appMod = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js");
    const authMod = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js");
    const fsMod = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js");
    const app = appMod.initializeApp(firebaseConfig);
    fb = { authMod, fsMod, auth: authMod.getAuth(app), db: fsMod.getFirestore(app) };
    try { await authMod.setPersistence(fb.auth, authMod.browserLocalPersistence); } catch {}
    authMod.onAuthStateChanged(fb.auth, async (user) => {
      if (!user) return;
      if (!ADMIN_EMAILS.includes(user.email)) { $("adminLoginMsg").textContent = "This account is not an admin account."; await authMod.signOut(fb.auth); return; }
      mode = "live"; adminEmail = user.email; enterAdmin(); subscribeAll();
    });
  } catch { $("adminLoginMsg").textContent = "Live sign-in could not start here. Use Demo preview, or serve this page over http with internet."; }
}
function subscribeAll() {
  const { collection, onSnapshot } = fb.fsMod;
  const wire = (name, set) => onSnapshot(collection(fb.db, name), (s) => { set(s.docs.map((d) => ({ id: d.id, uid: d.id, ...d.data() }))); renderAll(); });
  wire("users", (v) => users = v); wire("projects", (v) => projects = v);
  wire("reviews", (v) => reviews = v); wire("messages", (v) => inbox = v); wire("activity", (v) => activity = v);
}
async function setUserStatus(uid, status) {
  if (mode === "live") { const { doc, updateDoc } = fb.fsMod; await updateDoc(doc(fb.db, "users", uid), { status }); }
  else { const u = users.find((x) => x.uid === uid); if (u) u.status = status; LS.set("bh_demo_users", users); renderAll(); }
}
async function setUserWhatsapp(uid, num) {
  if (mode === "live") { const { doc, updateDoc } = fb.fsMod; await updateDoc(doc(fb.db, "users", uid), { whatsapp: num }); }
  else { const u = users.find((x) => x.uid === uid); if (u) u.whatsapp = num; LS.set("bh_demo_users", users); renderAll(); }
}
async function removeUser(uid) {
  // Manual admin action only. Nothing in BuildHub deletes automatically.
  if (!confirm("Remove this user? This is a manual admin action.")) return;
  if (mode === "live") { const { doc, deleteDoc } = fb.fsMod; await deleteDoc(doc(fb.db, "users", uid)); }
  else { users = users.filter((x) => x.uid !== uid); LS.set("bh_demo_users", users); renderAll(); }
}
async function removeProject(id) {
  if (!confirm("Delete this project record? This is a manual admin action.")) return;
  if (mode === "live") { const { doc, deleteDoc } = fb.fsMod; await deleteDoc(doc(fb.db, "projects", id)); }
  else { projects = projects.filter((x) => x.id !== id); LS.set("bh_demo_projects", projects); renderAll(); }
}

// ---------- rendering ----------
function enterAdmin() {
  $("adminLogin").classList.add("hidden"); $("adminShell").classList.remove("hidden");
  $("adminEmail").textContent = adminEmail || "";
  $("demoBanner").innerHTML = mode === "demo" ? '<div class="demo-tag">DEMO MODE - sample data stored only in this browser</div>' : "";
}
function userCard(u, withActions) {
  const statusCls = u.status === "approved" ? "good" : u.status === "rejected" ? "bad" : "grey";
  const activity = u.online
    ? '<span class="badge good">Online / Active now</span>'
    : '<span class="badge grey">Inactive</span>' + `<div class="muted" style="margin-top:5px">Last active: ${fmtDate(u.lastActive)}</div>`;
  return `<div class="adm-user-card">
    <div class="adm-user-head">
      <div class="adm-user-id"><div class="adm-user-name">${esc(u.name || u.email || "User")}</div><div class="muted adm-user-email">${esc(u.email || "")}</div></div>
      <span class="badge ${statusCls}">${esc(u.status)}</span>
    </div>
    <div class="adm-user-activity">${activity}</div>
    ${withActions ? `<label class="adm-user-wa-label">WhatsApp number</label>
    <div class="adm-wa-row"><input data-wa="${esc(u.uid)}" placeholder="WhatsApp number" value="${esc(u.whatsapp || "")}"><button class="btn small ghost" data-savewa="${esc(u.uid)}">Save</button></div>
    <div class="row-actions adm-user-actions">
      <button class="btn small" data-act="approved" data-uid="${esc(u.uid)}">Approve</button>
      <button class="btn small ghost" data-act="waiting" data-uid="${esc(u.uid)}">Waiting</button>
      <button class="btn small ghost" data-act="rejected" data-uid="${esc(u.uid)}">Reject</button>
      <button class="btn small danger" data-del="${esc(u.uid)}">Remove</button></div>`
    : `<p class="muted adm-user-wa-text">WhatsApp: ${esc(u.whatsapp || "-")}</p>`}
  </div>`;
}
function wireUserActions(root) {
  root.querySelectorAll("[data-act]").forEach((b) => b.onclick = () => setUserStatus(b.dataset.uid, b.dataset.act));
  root.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => removeUser(b.dataset.del));
  root.querySelectorAll("[data-savewa]").forEach((b) => b.onclick = () => { const inp = root.querySelector(`[data-wa="${b.dataset.savewa}"]`); setUserWhatsapp(b.dataset.savewa, inp.value.trim()); });
}
function renderAll() {
  // Requests: pending + waiting on top, all users manageable here (list-wise cards, no wide table)
  $("requestsList").innerHTML = users.length ? `<div class="adm-user-list">${users.map((u) => userCard(u, true)).join("")}</div>` : '<p class="muted">No users yet.</p>';
  wireUserActions($("requestsList"));
  $("usersList").innerHTML = users.length ? `<div class="adm-user-list">${users.map((u) => userCard(u, false)).join("")}</div>` : '<p class="muted">No users yet.</p>';
  const online = users.filter((u) => u.online);
  $("onlineList").innerHTML = online.length ? `<div class="adm-user-list">${online.map((u) => `<div class="adm-user-card adm-user-mini"><div class="adm-user-head"><div class="adm-user-id"><div class="adm-user-name">${esc(u.name || u.email)}</div><div class="muted adm-user-email">${esc(u.email || "")}</div></div><span class="badge good">Active now</span></div></div>`).join("")}</div>` : '<p class="muted">Nobody is online right now.</p>';
  const approved = users.filter((u) => u.status === "approved");
  $("adminProjects").innerHTML = projects.length ? projects.map((p) => {
    const dl = p.downloads || {};
    const did = approved.filter((u) => dl[u.uid]);
    const didNot = approved.filter((u) => !dl[u.uid]);
    const waBtns = waTargets(p).map((t) => `<a class="btn small adm-wa-btn" target="_blank" href="${t.url}">WhatsApp &middot; ${esc(t.name)}</a>`).join("") || '<span class="muted">Add WhatsApp numbers in Requests tab first.</span>';
    return `<div class="adm-proj-card">
      <h4 style="margin:0">${esc(p.name)} <span class="muted" style="font-weight:400">${esc(p.type || "")} · ${fmtSize(p.size)} · ${fmtDate(p.createdAt)}</span></h4>
      <p class="muted">Downloaded by: ${did.map((u) => esc(u.email)).join(", ") || "nobody yet"}<br>Not downloaded: ${didNot.map((u) => esc(u.email)).join(", ") || "-"}</p>
      <div class="row-actions" style="margin:8px 0"><span style="align-self:center">Notify on WhatsApp:</span>${waBtns}</div>
      <p class="muted" style="font-size:12px">${WHATSAPP_API.phoneNumberId ? "WhatsApp API configured." : "Automatic WhatsApp sending is not connected yet (official Business API). Use the wa.me links above - the ready message is: \"New project is uploaded, please check it\""}</p>
      <button class="btn small danger" data-delproj="${esc(p.id)}">Delete project (manual)</button>
    </div>`; }).join("") : '<p class="muted">No projects yet.</p>';
  $("adminProjects").querySelectorAll("[data-delproj]").forEach((b) => b.onclick = () => removeProject(b.dataset.delproj));
  renderWhatsApp();
  $("adminReviews").innerHTML = reviews.length ? reviews.map((r) => `<div style="border-bottom:1px solid var(--line);padding:10px 0"><b>${esc(r.projectName || r.projectId)}</b> <span class="muted">by ${esc(r.email)} · ${fmtDate(r.createdAt)}</span><br>${Object.entries(r.answers || {}).map(([f, v]) => esc(f) + ": " + (v === "working" ? '<span class="badge good">Working</span>' : v === "error" ? '<span class="badge bad">Error</span>' : '<span class="badge grey">Not tested</span>')).join(" · ")}${r.comment ? `<p dir="auto">${esc(r.comment)}</p>` : ""}</div>`).join("") : '<p class="muted">No reviews yet.</p>';
  renderInbox();
  renderCalendar();
}
// ---------- discussion inbox: grouped by user, with sender identity + admin reply ----------
function senderIdentity(m) {
  // Resolve who sent a user message: prefer the loaded users list (by uid, then email),
  // then the identity fields stored on the message doc itself.
  const byUid = m.uid ? users.find((u) => u.uid === m.uid) : null;
  const byEmail = m.email ? users.find((u) => u.email === m.email) : null;
  const rec = byUid || byEmail;
  return {
    uid: (rec && rec.uid) || m.uid || "",
    name: (rec && rec.name) || m.name || "",
    email: (rec && rec.email) || m.email || ""
  };
}
function renderInbox() {
  const root = $("adminInbox");
  if (!inbox.length) { root.innerHTML = '<p class="muted">No messages yet.</p>'; return; }
  // Group every message into a per-user thread. Admin replies (fromAdmin) join the
  // thread of the user they were sent to (toUid / toEmail).
  const threads = {};
  inbox.forEach((m) => {
    let key, ident;
    if (m.fromAdmin) {
      const rec = (m.toUid && users.find((u) => u.uid === m.toUid)) || (m.toEmail && users.find((u) => u.email === m.toEmail)) || null;
      ident = { uid: (rec && rec.uid) || m.toUid || "", name: (rec && rec.name) || "", email: (rec && rec.email) || m.toEmail || "" };
      key = ident.uid || ident.email || "unknown";
    } else {
      ident = senderIdentity(m);
      key = ident.uid || ident.email || "unknown";
    }
    if (!threads[key]) threads[key] = { ident, msgs: [] };
    if (!threads[key].ident.uid && ident.uid) threads[key].ident.uid = ident.uid;
    if (!threads[key].ident.email && ident.email) threads[key].ident.email = ident.email;
    if (!threads[key].ident.name && ident.name) threads[key].ident.name = ident.name;
    threads[key].msgs.push(m);
  });
  const list = Object.values(threads);
  list.forEach((t) => t.msgs.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)));
  list.sort((a, b) => ((b.msgs[b.msgs.length - 1] || {}).createdAt || 0) - ((a.msgs[a.msgs.length - 1] || {}).createdAt || 0));
  root.innerHTML = list.map((t, i) => {
    const who = t.ident.name || t.ident.email || "Unknown user";
    const mail = t.ident.email && t.ident.email !== who ? `<div class="muted adm-thread-mail">${esc(t.ident.email)}</div>` : "";
    const msgs = t.msgs.map((m) => m.fromAdmin
      ? `<div class="adm-msg adm-msg-admin"><span class="badge">Admin</span> <span class="muted">${fmtDate(m.createdAt)}</span><p dir="auto">${esc(m.text)}</p></div>`
      : `<div class="adm-msg"><b>${esc(who)}</b>${t.ident.email ? ` <span class="muted">${esc(t.ident.email)}</span>` : ""} <span class="muted">${fmtDate(m.createdAt)}</span><p dir="auto">${esc(m.text)}</p></div>`).join("");
    return `<div class="adm-thread">
      <div class="adm-thread-head"><div class="adm-user-name">${esc(who)}</div>${mail}</div>
      ${msgs}
      <div class="adm-reply-row">
        <input data-reply-input="${i}" placeholder="Write a reply to this user..." dir="auto">
        <button class="btn small" data-reply-btn="${i}" data-touid="${esc(t.ident.uid)}" data-toemail="${esc(t.ident.email)}">Reply</button>
      </div>
    </div>`;
  }).join("");
  root.querySelectorAll("[data-reply-btn]").forEach((b) => b.onclick = () => {
    const inp = root.querySelector(`[data-reply-input="${b.dataset.replyBtn}"]`);
    const text = (inp.value || "").trim(); if (!text) return;
    sendAdminReply(b.dataset.touid, b.dataset.toemail, text);
  });
}
async function sendAdminReply(toUid, toEmail, text) {
  const doc = { fromAdmin: true, toUid: toUid || "", toEmail: toEmail || "", adminEmail, text, createdAt: Date.now() };
  if (mode === "live") { try { const { collection, addDoc } = fb.fsMod; await addDoc(collection(fb.db, "messages"), doc); } catch (e) { alert("Reply failed: " + (e.code || e.message || e)); } return; }
  inbox.unshift(doc); LS.set("bh_demo_messages", inbox); renderAll();
}
function renderCalendar() {
  const d = $("calDate").value; if (!d) { $("calResults").innerHTML = '<p class="muted">Pick a date to see activity.</p>'; return; }
  const rows = activity.filter((a) => a.date === d);
  const byUser = {};
  rows.forEach((a) => { (byUser[a.email] = byUser[a.email] || []).push(a); });
  $("calResults").innerHTML = Object.keys(byUser).length ? Object.entries(byUser).map(([email, list]) => `<h4>${esc(email)}</h4>` + list.map((a) => `<p class="muted">${esc(a.projectName || a.projectId)} - ${esc(a.action)} - ${fmtDate(a.startedAt)} - duration ${a.durationSec || 0}s</p>`).join("")).join("") : '<p class="muted">No activity on this date.</p>';
}

// ---------- events ----------
const ADM_TABS = ["requests","addproject","users","online","projects","reviews","inbox","whatsapp","calendar"];
function showTab(t) {
  document.querySelectorAll("#adminShell [data-tab]").forEach((x) => x.classList.toggle("active", x.dataset.tab === t));
  ADM_TABS.forEach((x) => $("tab-" + x).classList.toggle("hidden", x !== t));
  $("adminShell").classList.add("adm-section-open");
}
document.querySelectorAll("#adminShell [data-tab]").forEach((b) => b.onclick = () => showTab(b.dataset.tab));
$("admBackBtn").onclick = () => {
  $("adminShell").classList.remove("adm-section-open");
  ADM_TABS.forEach((x) => $("tab-" + x).classList.add("hidden"));
  document.querySelectorAll("#adminShell [data-tab]").forEach((x) => x.classList.remove("active"));
};
$("calDate").onchange = renderCalendar;
$("waSendAll").onclick = () => {
  const contacts = waContactsList();
  if (!contacts.length) return;
  waCursor = 0;
  waOpenContact(contacts[0]);
  renderWhatsApp();
};
$("waNext").onclick = () => {
  const contacts = waContactsList();
  if (waCursor < 0 || waCursor >= contacts.length - 1) return;
  waCursor++;
  waOpenContact(contacts[waCursor]);
  renderWhatsApp();
};
$("waResetMarks").onclick = () => { waOpened.clear(); waCursor = -1; renderWhatsApp(); };
$("btnAdminGoogle").onclick = async () => { if (!fb) { $("adminLoginMsg").textContent = "Still connecting... try again or use Demo preview."; return; } try { await fb.authMod.signInWithPopup(fb.auth, new fb.authMod.GoogleAuthProvider()); } catch (e) { $("adminLoginMsg").textContent = "Sign-in failed: " + (e.code || e.message || e); } };

$("btnAdminEmailLogin").onclick = async () => { if (!fb) { $("adminLoginMsg").textContent = "Still connecting... try again."; return; } const em = $("adminEmailInput").value.trim(), pw = $("adminPassInput").value; if (!em || !pw) { $("adminLoginMsg").textContent = "Write your email and password first."; return; } try { await fb.authMod.signInWithEmailAndPassword(fb.auth, em, pw); } catch (e) { $("adminLoginMsg").textContent = "Login failed: " + (e.code || e.message || e); } };
$("btnAdminEmailSignup").onclick = async () => { if (!fb) { $("adminLoginMsg").textContent = "Still connecting... try again."; return; } const em = $("adminEmailInput").value.trim(), pw = $("adminPassInput").value; if (!em || !pw) { $("adminLoginMsg").textContent = "Write an email and a password (6+ characters) first."; return; } try { await fb.authMod.createUserWithEmailAndPassword(fb.auth, em, pw); } catch (e) { $("adminLoginMsg").textContent = "Sign up failed: " + (e.code || e.message || e); } };
$("btnAdminForgot").onclick = async () => { if (!fb) { $("adminLoginMsg").textContent = "Still connecting... try again."; return; } const em = $("adminEmailInput").value.trim(); if (!em) { $("adminLoginMsg").textContent = "Write your email above first, then press Forgot password."; return; } try { await fb.authMod.sendPasswordResetEmail(fb.auth, em); $("adminLoginMsg").textContent = "Password reset email sent. Check your inbox."; } catch (e) { $("adminLoginMsg").textContent = "Reset failed: " + (e.code || e.message || e); } };
$("btnAdminDemo").onclick = () => { seedDemo(); mode = "demo"; adminEmail = "demo-admin@buildhub.local"; enterAdmin(); loadDemo(); };
$("btnAdminLogout").onclick = async () => { if (fb) await fb.authMod.signOut(fb.auth).catch(() => {}); location.reload(); };
$("btnAdminLogoutMobile").onclick = async () => { if (fb) await fb.authMod.signOut(fb.auth).catch(() => {}); location.reload(); };

// ---------- admin add project ----------
const admDz = $("admDropZone"), admFi = $("admFileInput");
admDz.onclick = () => admFi.click();
admDz.ondragover = (e) => { e.preventDefault(); admDz.classList.add("over"); };
admDz.ondragleave = () => admDz.classList.remove("over");
admDz.ondrop = (e) => { e.preventDefault(); admDz.classList.remove("over"); if (e.dataTransfer.files[0]) admHandleFile(e.dataTransfer.files[0]); };
admFi.onchange = () => { if (admFi.files[0]) admHandleFile(admFi.files[0]); };
async function admHandleFile(file) {
  admPendingFile = file; $("admFileInfo").textContent = "Analyzing " + file.name + " ...";
  admPendingMeta = await analyzeFile(file);
  $("admFileInfo").textContent = file.name + " \u00B7 " + fmtSize(file.size) + " \u00B7 type: " + admPendingMeta.type;
  $("admUpName").value = file.name.replace(/\.[^.]+$/, "");
  $("admUpFeatures").value = admPendingMeta.features.join("\n");
  $("admWaBox").classList.add("hidden"); $("admUpMsg").textContent = "";
  $("admAnalyzeBox").classList.remove("hidden");
}
$("admBtnSaveProject").onclick = async () => {
  if (!admPendingFile) return;
  const p = { name: $("admUpName").value.trim() || admPendingFile.name, type: admPendingMeta.type, size: admPendingFile.size, fileName: admPendingFile.name, fileMeta: admPendingMeta.type.toUpperCase() + " file, stored on uploader device in this phase", uploaderEmail: adminEmail, downloadUrl: "", features: $("admUpFeatures").value.split("\n").map((x) => x.trim()).filter(Boolean), createdAt: Date.now(), downloads: {} };
  try {
    if (mode === "live") { const { collection, addDoc } = fb.fsMod; const r = await addDoc(collection(fb.db, "projects"), p); p.id = r.id; }
    else { p.id = "p" + Date.now(); projects.unshift(p); LS.set("bh_demo_projects", projects); }
  } catch (e) { $("admUpMsg").textContent = "Save failed: " + (e.code || e.message || e); return; }
  try { await idbPut(p.id, admPendingFile); } catch {}
  await logAdminActivity("upload", p);
  admLastSaved = p;
  $("admUpMsg").textContent = "Project saved. It is now in the project list for users.";
  const targets = waTargets(p);
  $("admWaLinks").innerHTML = targets.map((t) => `<a class="btn small ghost" target="_blank" href="${t.url}">${esc(t.name)}</a>`).join("");
  $("admWaNote").textContent = targets.length ? "The main button opens WhatsApp for the first user; the name buttons open each user directly. Message: \"New project is uploaded, please check it\"" : "No approved user has a WhatsApp number yet. Add numbers in the Requests tab first.";
  $("admWaBox").classList.remove("hidden");
  admPendingFile = null;
  renderAll();
};
$("admBtnWhatsApp").onclick = () => {
  if (!admLastSaved) return;
  const targets = waTargets(admLastSaved);
  if (!targets.length) { $("admWaNote").textContent = "No approved user has a WhatsApp number yet. Add numbers in the Requests tab first."; return; }
  window.open(targets[0].url, "_blank");
};

seedDemo();
boot();
