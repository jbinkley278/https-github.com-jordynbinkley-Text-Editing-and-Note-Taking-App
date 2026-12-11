// One-command demo for graders and new teammates:   npm install && npm run demo
//
// Starts a temporary MongoDB inside this process (nothing to install), runs the real
// GroupFlow server against it, loads a demo group, and prints the logins. Everything
// lives in memory and is gone when you press Ctrl+C. It never touches MONGODB_URI.
//
// Options (environment variables):  PORT=3000 (default)   DEMO_EMPTY=1 (no demo data)
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { MongoClient } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT) || 3000;
const BASE = `http://localhost:${PORT}`;
const PASSWORD = "GroupFlow2026!";
const PEOPLE = [
  ["Brandon Clair", "brandon@groupflow.demo"],
  ["Tobi Akere", "tobi@groupflow.demo"],
  ["Sandesh Pariyar", "sandesh@groupflow.demo"],
  ["Jordyn Binkley", "jordyn@groupflow.demo"],
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log("Starting a temporary database (the first run downloads MongoDB, about 600 MB, so it can take a few minutes)…");
const mongo = await MongoMemoryServer.create();
const uri = mongo.getUri("groupflow_demo");

const server = spawn(process.execPath, [path.join(root, "server", "index.js")], {
  cwd: root,
  stdio: ["ignore", "pipe", "pipe"],
  env: {
    ...process.env,
    PORT: String(PORT),
    MONGODB_URI: uri,
    NODE_ENV: "development",
    // Sign-up with the built-in slider puzzle: no email service or captcha account needed.
    SIGNUP_MODE: "puzzle",
    CAPTCHA_SECRET_KEY: crypto.randomBytes(32).toString("hex"),
    EMAIL_ADAPTER: "memory",
    REGISTRATION_CODE_PEPPER: crypto.randomBytes(32).toString("hex"),
    PROXY_SHARED_SECRET: "",
    ALLOWED_ORIGINS: "",
    TRUST_PROXY_HOPS: "0",
  },
});
let serverLog = "";
server.stdout.on("data", (d) => { serverLog += d; });
server.stderr.on("data", (d) => { serverLog += d; });

let stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  server.kill();
  await mongo.stop().catch(() => {});
  process.exit(code);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
server.on("exit", (code) => {
  if (stopping) return;
  console.error(`\nThe GroupFlow server stopped (exit code ${code}).`);
  if (/EADDRINUSE/.test(serverLog)) console.error(`Port ${PORT} is already in use. Try:  PORT=3010 npm run demo`);
  else console.error(serverLog.trim().split("\n").slice(-15).join("\n"));
  stop(1);
});

// Wait until the server answers and its database is ready.
for (let i = 0; ; i++) {
  try {
    const health = await (await fetch(`${BASE}/api/health`)).json();
    if (health.databaseReady) break;
  } catch { /* not listening yet */ }
  if (i > 120) {
    console.error("The server did not start within 60 seconds.\n" + serverLog);
    await stop(1);
  }
  await sleep(500);
}

async function seed() {
  const client = await MongoClient.connect(uri);
  const db = client.db();
  const hash = await bcrypt.hash(PASSWORD, 10);
  for (const [name, email] of PEOPLE) {
    await db.collection("users").insertOne({
      name, email, emailNormalized: email, passwordHash: hash, emailVerified: true, createdAt: new Date(),
    });
  }
  await client.close();

  async function call(cookie, method, route, body, { form } = {}) {
    const res = await fetch(`${BASE}/api${route}`, {
      method,
      headers: { ...(form ? {} : { "content-type": "application/json" }), origin: BASE, ...(cookie ? { cookie } : {}) },
      body: form ?? (body ? JSON.stringify(body) : undefined),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${route} -> ${res.status} ${JSON.stringify(data)}`);
    return { data, setCookie: res.headers.get("set-cookie") };
  }

  const by = {};
  for (const [name, email] of PEOPLE) {
    const r = await call(null, "POST", "/auth/login", { email, password: PASSWORD });
    by[name.split(" ")[0]] = { cookie: r.setCookie.split(";")[0], id: r.data.user.id };
  }
  const { group } = (await call(by.Brandon.cookie, "POST", "/groups", {
    name: "CSCE 3444 – Group 6",
    description: "Final sprint: polish, test, and present GroupFlow.",
  })).data;
  const gid = group.id;
  for (const who of ["Tobi", "Sandesh", "Jordyn"]) {
    const { invitation } = (await call(by.Brandon.cookie, "POST", `/groups/${gid}/invitations`)).data;
    await call(by[who].cookie, "POST", "/groups/join", { code: invitation.code });
  }

  const day = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  // [title, owner, created by, due in days, status, priority]
  const tasks = [
    ["Run five usability sessions", "Jordyn", "Tobi", -8, "done", "high"],
    ["Write usability testing report", "Jordyn", "Tobi", -2, "done", "high"],
    ["Fix meeting form and time zones", "Brandon", "Tobi", -1, "done", "high"],
    ["Add notifications page (FR-11)", "Brandon", "Tobi", 0, "done", "high"],
    ["Files and shared notes (FR-15)", "Sandesh", "Tobi", 0, "done", "medium"],
    ["Peer feedback (FR-16)", "Sandesh", "Tobi", 1, "progress", "medium"],
    ["Update requirements matrix", "Jordyn", "Brandon", 2, "progress", "medium"],
    ["Final presentation slides", "Tobi", "Brandon", 3, "todo", "high"],
    ["Record final demo video", "Brandon", "Tobi", 4, "todo", "high"],
  ];
  const ids = {};
  for (const [title, owner, creator, offset, status, priority] of tasks) {
    const { task } = (await call(by[creator].cookie, "POST", `/groups/${gid}/tasks`, {
      title, dueDate: day(offset), status: status === "done" ? "progress" : status, priority, assignee: by[owner].id,
    })).data;
    ids[title] = task.id;
    if (status === "done") await call(by[owner].cookie, "PATCH", `/groups/${gid}/tasks/${task.id}`, { status: "done" });
  }
  await call(by.Tobi.cookie, "POST", `/groups/${gid}/events`, {
    title: "Final presentation rehearsal", date: day(2), startTime: "15:00", timeZone: "America/Chicago",
    description: "Run the whole video once, then trim.",
  });
  await call(by.Jordyn.cookie, "POST", `/groups/${gid}/events`, {
    title: "Submit final presentation", date: day(5), description: "PDF of slides plus the video link.",
  });
  for (const [who, text] of [
    ["Jordyn", "Usability report is done. The meeting form and the invite path were the two big problems."],
    ["Sandesh", "Files page is merged. Everything shared in chat now shows up in one list."],
    ["Tobi", "Rehearsal is on the calendar. Please have your slide notes ready."],
  ]) await call(by[who].cookie, "POST", `/groups/${gid}/messages`, { text });
  const form = new FormData();
  form.append("file", new Blob([
    "GroupFlow usability findings\n\n1. Meeting date field confused 2 of 5 participants.\n2. Members could not find how to invite.\n3. Developer wording on several pages.\n",
  ], { type: "text/plain" }), "usability-findings.txt");
  const staged = (await call(by.Jordyn.cookie, "POST", `/groups/${gid}/messages/attachments`, null, { form })).data;
  await call(by.Jordyn.cookie, "POST", `/groups/${gid}/messages`, { text: "Here are the findings in one file.", attachmentId: staged.attachment.id });
  await call(by.Tobi.cookie, "POST", `/groups/${gid}/notes`, {
    title: "Final presentation outline",
    body: "1. Executive summary (Brandon)\n2. Implementation journey (Tobi)\n3. System design (Tobi)\n4. Usability and accessibility (Sandesh)\n5. Team and sprints (Sandesh)\n6. Testing and release (Jordyn)\n7. Next steps (Jordyn)\n8. Demo (Brandon)",
  });
  const fb = (from, to, t, c, r, comment) => call(by[from].cookie, "PUT", `/groups/${gid}/feedback/${by[to].id}`, {
    teamwork: t, communication: c, reliability: r, comment,
  });
  await fb("Tobi", "Brandon", 5, 4, 5, "Turned the usability findings into fixes fast.");
  await fb("Jordyn", "Brandon", 5, 5, 4, "");
  await fb("Sandesh", "Tobi", 5, 5, 5, "Kept the sprint on track.");
  await call(by.Brandon.cookie, "POST", `/groups/${gid}/notifications/seen`);
  await sleep(1100);
  await call(by.Tobi.cookie, "PATCH", `/groups/${gid}/tasks/${ids["Record final demo video"]}`, {
    description: "Two minutes max. Show notifications, notes, and feedback.",
  });
  await call(by.Jordyn.cookie, "POST", `/groups/${gid}/tasks`, {
    title: "Proofread slide notes", dueDate: day(1), status: "todo", priority: "medium", assignee: by.Brandon.id,
  });
}

if (process.env.DEMO_EMPTY !== "1") {
  try {
    await seed();
  } catch (error) {
    console.error("Loading the demo data failed:", error.message);
    await stop(1);
  }
}

console.log(`
  GroupFlow demo is running:  ${BASE}

  ${process.env.DEMO_EMPTY === "1" ? "No demo data was loaded." : `Demo logins (password for all: ${PASSWORD})
    brandon@groupflow.demo   Team Coordinator (can create invite links)
    tobi@groupflow.demo      Student Member
    sandesh@groupflow.demo   Student Member
    jordyn@groupflow.demo    Student Member`}

  Tip: sign in as two people at once with a normal and a private browser window.
  "Create an account" also works (it uses a slider puzzle; no email is sent).

  All data is in memory and is deleted when you press Ctrl+C.
`);
