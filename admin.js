// BuildHub - admin dashboard (separate page, admin only)
import { firebaseConfig, ADMIN_EMAILS, WHATSAPP_API } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtSize = (n) => { if (!n && n !== 0) return "-"; const u = ["B","KB","MB","GB"]; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return n.toFixed(i ? 1 : 0) + " " + u[i]; };
const fmtDate = (t) => { if (!t) return "-"; try { return new Date(t).toLocaleString(); } catch { return "-"; } };
const LS = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { localStorage.setItem(k, JSON.stringify(v)); } };

let mode = "demo", fb = null, adminEmail = "";
let users = [], projects = [], reviews = [], inbox = [], activity = [];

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
function userRow(u, withActions) {
  return `<tr><td>${esc(u.name || "")}<br><span class="muted">${esc(u.email)}</span></td>
    <td><span class="badge ${u.status === "approved" ? "good" : u.status === "rejected" ? "bad" : "grey"}">${esc(u.status)}</span></td>
    <td>${u.online ? '<span class="badge good">Online / Active now</span>' : '<span class="badge grey">Inactive</span>'}<br><span class="muted">Last active: ${fmtDate(u.lastActive)}</span></td>
    <td>${withActions ? `<input data-wa="${esc(u.uid)}" placeholder="WhatsApp number" value="${esc(u.whatsapp || "")}" style="max-width:170px"> <button class="btn small ghost" data-savewa="${esc(u.uid)}">Save</button>` : esc(u.whatsapp || "-")}</td>
    ${withActions ? `<td><div class="row-actions">
      <button class="btn small" data-act="approved" data-uid="${esc(u.uid)}">Approve</button>
      <button class="btn small ghost" data-act="waiting" data-uid="${esc(u.uid)}">Waiting</button>
      <button class="btn small ghost" data-act="rejected" data-uid="${esc(u.uid)}">Reject</button>
      <button class="btn small danger" data-del="${esc(u.uid)}">Remove</button></div></td>` : ""}</tr>`;
}
function wireUserActions(root) {
  root.querySelectorAll("[data-act]").forEach((b) => b.onclick = () => setUserStatus(b.dataset.uid, b.dataset.act));
  root.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => removeUser(b.dataset.del));
  root.querySelectorAll("[data-savewa]").forEach((b) => b.onclick = () => { const inp = root.querySelector(`[data-wa="${b.dataset.savewa}"]`); setUserWhatsapp(b.dataset.savewa, inp.value.trim()); });
}
function renderAll() {
  // Requests: pending + waiting on top, all users manageable here
  $("requestsList").innerHTML = users.length ? `<table><tr><th>User</th><th>Status</th><th>Activity</th><th>WhatsApp</th><th>Action</th></tr>${users.map((u) => userRow(u, true)).join("")}</table>` : '<p class="muted">No users yet.</p>';
  wireUserActions($("requestsList"));
  $("usersList").innerHTML = users.length ? `<table><tr><th>User</th><th>Status</th><th>Activity</th><th>WhatsApp</th></tr>${users.map((u) => userRow(u, false)).join("")}</table>` : '<p class="muted">No users yet.</p>';
  const online = users.filter((u) => u.online);
  $("onlineList").innerHTML = online.length ? online.map((u) => `<p>${esc(u.name || u.email)} <span class="badge good">Active now</span></p>`).join("") : '<p class="muted">Nobody is online right now.</p>';
  const approved = users.filter((u) => u.status === "approved");
  $("adminProjects").innerHTML = projects.length ? projects.map((p) => {
    const dl = p.downloads || {};
    const did = approved.filter((u) => dl[u.uid]);
    const didNot = approved.filter((u) => !dl[u.uid]);
    const msg = encodeURIComponent("New project is uploaded, please check it - " + p.name + " on BuildHub");
    const waLinks = approved.filter((u) => u.whatsapp).map((u) => `<a target="_blank" href="https://wa.me/${esc(String(u.whatsapp).replace(/[^0-9]/g, ""))}?text=${msg}">${esc(u.name || u.email)}</a>`).join(" · ") || '<span class="muted">Add WhatsApp numbers in Requests tab first.</span>';
    return `<div style="border-bottom:1px solid var(--line);padding:14px 0">
      <h4 style="margin:0">${esc(p.name)} <span class="muted" style="font-weight:400">${esc(p.type || "")} · ${fmtSize(p.size)} · ${fmtDate(p.createdAt)}</span></h4>
      <p class="muted">Downloaded by: ${did.map((u) => esc(u.email)).join(", ") || "nobody yet"}<br>Not downloaded: ${didNot.map((u) => esc(u.email)).join(", ") || "-"}</p>
      <p>Notify on WhatsApp: ${waLinks}</p>
      <p class="muted" style="font-size:12px">${WHATSAPP_API.phoneNumberId ? "WhatsApp API configured." : "Automatic WhatsApp sending is not connected yet (official Business API). Use the wa.me links above - the ready message is: \"New project is uploaded, please check it\""}</p>
      <button class="btn small danger" data-delproj="${esc(p.id)}">Delete project (manual)</button>
    </div>`; }).join("") : '<p class="muted">No projects yet.</p>';
  $("adminProjects").querySelectorAll("[data-delproj]").forEach((b) => b.onclick = () => removeProject(b.dataset.delproj));
  $("adminReviews").innerHTML = reviews.length ? reviews.map((r) => `<div style="border-bottom:1px solid var(--line);padding:10px 0"><b>${esc(r.projectName || r.projectId)}</b> <span class="muted">by ${esc(r.email)} · ${fmtDate(r.createdAt)}</span><br>${Object.entries(r.answers || {}).map(([f, v]) => esc(f) + ": " + (v === "working" ? '<span class="badge good">Working</span>' : v === "error" ? '<span class="badge bad">Error</span>' : '<span class="badge grey">Not tested</span>')).join(" · ")}${r.comment ? `<p dir="auto">${esc(r.comment)}</p>` : ""}</div>`).join("") : '<p class="muted">No reviews yet.</p>';
  $("adminInbox").innerHTML = inbox.length ? inbox.map((m) => `<div style="border-bottom:1px solid var(--line);padding:10px 0"><b>${esc(m.email)}</b> <span class="muted">${fmtDate(m.createdAt)}</span><p dir="auto">${esc(m.text)}</p></div>`).join("") : '<p class="muted">No messages yet.</p>';
  renderCalendar();
}
function renderCalendar() {
  const d = $("calDate").value; if (!d) { $("calResults").innerHTML = '<p class="muted">Pick a date to see activity.</p>'; return; }
  const rows = activity.filter((a) => a.date === d);
  const byUser = {};
  rows.forEach((a) => { (byUser[a.email] = byUser[a.email] || []).push(a); });
  $("calResults").innerHTML = Object.keys(byUser).length ? Object.entries(byUser).map(([email, list]) => `<h4>${esc(email)}</h4>` + list.map((a) => `<p class="muted">${esc(a.projectName || a.projectId)} - ${esc(a.action)} - ${fmtDate(a.startedAt)} - duration ${a.durationSec || 0}s</p>`).join("")).join("") : '<p class="muted">No activity on this date.</p>';
}

// ---------- events ----------
document.querySelectorAll("#adminTabs button").forEach((b) => b.onclick = () => {
  document.querySelectorAll("#adminTabs button").forEach((x) => x.classList.toggle("active", x === b));
  ["requests","users","online","projects","reviews","inbox","calendar"].forEach((t) => $("tab-" + t).classList.toggle("hidden", t !== b.dataset.tab));
});
$("calDate").onchange = renderCalendar;
$("btnAdminGoogle").onclick = async () => { if (!fb) { $("adminLoginMsg").textContent = "Still connecting... try again or use Demo preview."; return; } try { await fb.authMod.signInWithPopup(fb.auth, new fb.authMod.GoogleAuthProvider()); } catch (e) { $("adminLoginMsg").textContent = "Sign-in failed: " + (e.code || e.message || e); } };

$("btnAdminEmailLogin").onclick = async () => { if (!fb) { $("adminLoginMsg").textContent = "Still connecting... try again."; return; } const em = $("adminEmailInput").value.trim(), pw = $("adminPassInput").value; if (!em || !pw) { $("adminLoginMsg").textContent = "Write your email and password first."; return; } try { await fb.authMod.signInWithEmailAndPassword(fb.auth, em, pw); } catch (e) { $("adminLoginMsg").textContent = "Login failed: " + (e.code || e.message || e); } };
$("btnAdminEmailSignup").onclick = async () => { if (!fb) { $("adminLoginMsg").textContent = "Still connecting... try again."; return; } const em = $("adminEmailInput").value.trim(), pw = $("adminPassInput").value; if (!em || !pw) { $("adminLoginMsg").textContent = "Write an email and a password (6+ characters) first."; return; } try { await fb.authMod.createUserWithEmailAndPassword(fb.auth, em, pw); } catch (e) { $("adminLoginMsg").textContent = "Sign up failed: " + (e.code || e.message || e); } };
$("btnAdminForgot").onclick = async () => { if (!fb) { $("adminLoginMsg").textContent = "Still connecting... try again."; return; } const em = $("adminEmailInput").value.trim(); if (!em) { $("adminLoginMsg").textContent = "Write your email above first, then press Forgot password."; return; } try { await fb.authMod.sendPasswordResetEmail(fb.auth, em); $("adminLoginMsg").textContent = "Password reset email sent. Check your inbox."; } catch (e) { $("adminLoginMsg").textContent = "Reset failed: " + (e.code || e.message || e); } };
$("btnAdminDemo").onclick = () => { seedDemo(); mode = "demo"; adminEmail = "demo-admin@buildhub.local"; enterAdmin(); loadDemo(); };
$("btnAdminLogout").onclick = async () => { if (fb) await fb.authMod.signOut(fb.auth).catch(() => {}); location.reload(); };

seedDemo();
boot();
