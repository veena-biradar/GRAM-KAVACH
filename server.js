// ============================================================
//  BANK ACCESS ALERT SYSTEM — Backend Server
//  Stack: Node.js + Express + Socket.io + SQLite + Twilio SMS
//  Run:  node server.js
// ============================================================

const express    = require("express");
const http       = require("http");
const socketIo   = require("socket.io");
const cors       = require("cors");
const sqlite3    = require("sqlite3").verbose();
const bcrypt     = require("bcryptjs");
const jwt        = require("jsonwebtoken");
const twilio     = require("twilio");
const nodemailer = require("nodemailer");
require("dotenv").config();

const app    = express();
const server = http.createServer(app);
const io     = socketIo(server, { cors: { origin: "*" } });

app.use(cors());
app.use(express.json());
app.use(express.static("../frontend"));

// ─── Database Setup ───────────────────────────────────────
const db = new sqlite3.Database("./bank_alert.db", () => {
  console.log("Database ready");
});

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    name           TEXT NOT NULL,
    email          TEXT UNIQUE NOT NULL,
    password       TEXT NOT NULL,
    phone          TEXT NOT NULL,
    account_number TEXT NOT NULL,
    created_at     DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS access_logs (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER,
    event_type TEXT NOT NULL,
    ip_address TEXT,
    device     TEXT,
    location   TEXT,
    status     TEXT DEFAULT 'pending',
    sms_sent   INTEGER DEFAULT 0,
    timestamp  DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS alert_settings (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id            INTEGER UNIQUE,
    alert_login        INTEGER DEFAULT 1,
    alert_new_ip       INTEGER DEFAULT 1,
    alert_unauthorized INTEGER DEFAULT 1,
    alert_linking      INTEGER DEFAULT 1,
    alert_overseas     INTEGER DEFAULT 1,
    sms_enabled        INTEGER DEFAULT 1,
    popup_enabled      INTEGER DEFAULT 1,
    email_enabled      INTEGER DEFAULT 1,
    FOREIGN KEY(user_id) REFERENCES users(id)
  )`);

  // Add new settings fields for older local databases without recreating tables.
  db.run("ALTER TABLE alert_settings ADD COLUMN popup_enabled INTEGER DEFAULT 1", () => {});
});

// ─── Twilio SMS Client ────────────────────────────────────
const twilioClient = twilio(
  process.env.TWILIO_ACCOUNT_SID,
  process.env.TWILIO_AUTH_TOKEN
);

// ─── Email Transporter ────────────────────────────────────
const mailer = nodemailer.createTransport({
  service: "gmail",
  auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
});

// ─── JWT Auth Middleware ──────────────────────────────────
function auth(req, res, next) {
  const token = req.headers["authorization"]?.split(" ")[1];
  if (!token) return res.status(401).json({ error: "No token provided" });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET || "secret123");
    next();
  } catch {
    res.status(401).json({ error: "Invalid token" });
  }
}

function shouldNotify(eventType, prefs = {}) {
  const rules = {
    authorized: "alert_login",
    new_device: "alert_new_ip",
    unauthorized: "alert_unauthorized",
    brute_force: "alert_unauthorized",
    linking: "alert_linking",
    overseas: "alert_overseas"
  };

  const settingKey = rules[eventType];
  if (!settingKey) return true;
  return Number(prefs[settingKey] ?? 1) === 1;
}

function buildAlertMessage(eventType, event, time) {
  const smsMessages = {
    unauthorized: `GRAMKAVACH: Unauthorized login!\nTime: ${time}\nIP: ${event.ip}\nDevice: ${event.device}\nReply BLOCK to freeze account.`,
    authorized:   `GRAMKAVACH: Login successful.\nTime: ${time}\nIP: ${event.ip}\nIf not you, reply BLOCK now.`,
    new_device:   `GRAMKAVACH: New device login.\nTime: ${time}\nDevice: ${event.device}\nNot you? Reply BLOCK.`,
    linking:      `GRAMKAVACH: Account link attempt!\nTime: ${time}\nIP: ${event.ip}\nReply BLOCK to cancel.`,
    overseas:     `GRAMKAVACH: Overseas access!\nTime: ${time}\nLocation: ${event.location}\nReply BLOCK now.`,
    brute_force:  `GRAMKAVACH: Brute force detected!\nTime: ${time}\nIP: ${event.ip}\nAccount locked for safety.`
  };

  return smsMessages[eventType] || `GRAMKAVACH: Account accessed at ${time}. IP: ${event.ip}`;
}

// ─── Core Alert Sender ────────────────────────────────────
async function sendAlert(userId, event) {
  db.get("SELECT * FROM users WHERE id = ?", [userId], async (err, user) => {
    if (!user) return;

    db.get("SELECT * FROM alert_settings WHERE user_id = ?", [userId], async (err, s) => {
      const prefs = s || { sms_enabled: 1, email_enabled: 1, popup_enabled: 1 };
      if (!shouldNotify(event.event_type, prefs)) return;

      const time  = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
      const popupEnabled = Number(prefs.popup_enabled ?? 1) === 1;
      const smsEnabled = Number(prefs.sms_enabled ?? 1) === 1;
      const emailEnabled = Number(prefs.email_enabled ?? 1) === 1;
      let smsSent = 0;
      let smsError = null;

      // 1. Save to DB
      db.run(
        "INSERT INTO access_logs (user_id,event_type,ip_address,device,location,sms_sent) VALUES (?,?,?,?,?,?)",
        [userId, event.event_type, event.ip, event.device, event.location, 0],
        async function() {
          const logId = this.lastID;

          // 2. Send SMS to the registered mobile number
          if (smsEnabled) {
            try {
              await twilioClient.messages.create({
                body: buildAlertMessage(event.event_type, event, time),
                from: process.env.TWILIO_PHONE,
                to:   user.phone
              });
              smsSent = 1;
              console.log("SMS sent to", user.phone);
            } catch (e) {
              smsError = e.message;
              console.error("SMS failed:", e.message);
            }
          }

          if (smsSent) {
            db.run("UPDATE access_logs SET sms_sent = 1 WHERE id = ?", [logId]);
          }

          // 3. Real-time popup to dashboard via WebSocket
          if (popupEnabled) {
            io.to(`user_${userId}`).emit("access_alert", {
              ...event,
              time,
              log_id: logId,
              name: user.name,
              account: user.account_number,
              phone: user.phone,
              sms_enabled: smsEnabled,
              sms_sent: smsSent,
              sms_error: smsError
            });
          }

          // 4. Send Email
          if (emailEnabled) {
            const alertColor = ["unauthorized","brute_force","linking"].includes(event.event_type)
              ? "#E24B4A" : "#BA7517";
            try {
              await mailer.sendMail({
                from:    `"GRAMKAVACH" <${process.env.EMAIL_USER}>`,
                to:      user.email,
                subject: `GRAMKAVACH: ${event.event_type.replace(/_/g," ").toUpperCase()} Detected`,
                html: `
<div style="font-family:sans-serif;max-width:480px;margin:auto;border:1px solid #eee;border-radius:8px;overflow:hidden">
  <div style="background:${alertColor};padding:20px;text-align:center">
    <h2 style="color:white;margin:0">GRAMKAVACH</h2>
  </div>
  <div style="padding:24px">
    <p>Hi <b>${user.name}</b>,</p>
    <p>Activity detected on your account <b>${user.account_number}</b>:</p>
    <table style="width:100%;border-collapse:collapse;margin:16px 0">
      <tr style="background:#f5f5f5"><td style="padding:8px;font-weight:600">Event</td><td style="padding:8px">${event.event_type.replace(/_/g," ").toUpperCase()}</td></tr>
      <tr><td style="padding:8px;font-weight:600">Time</td><td style="padding:8px">${time}</td></tr>
      <tr style="background:#f5f5f5"><td style="padding:8px;font-weight:600">IP Address</td><td style="padding:8px;font-family:monospace">${event.ip}</td></tr>
      <tr><td style="padding:8px;font-weight:600">Device</td><td style="padding:8px">${event.device}</td></tr>
      <tr style="background:#f5f5f5"><td style="padding:8px;font-weight:600">Location</td><td style="padding:8px">${event.location}</td></tr>
    </table>
    <p style="font-size:12px;color:#999;margin-top:20px">
      If this was you, no action needed. Otherwise, log in and freeze your account.
    </p>
  </div>
</div>`
              });
            } catch (e) {
              console.error("Email failed:", e.message);
            }
          }
        }
      );
    });
  });
}

// ═══════════════════════════════════════════════════════════
//  API ROUTES
// ═══════════════════════════════════════════════════════════

// Register
app.post("/api/register", async (req, res) => {
  const { name, email, password, phone, account_number } = req.body;
  if (!name || !email || !password || !phone || !account_number)
    return res.status(400).json({ error: "All fields are required" });

  const hashed = await bcrypt.hash(password, 10);
  db.run(
    "INSERT INTO users (name,email,password,phone,account_number) VALUES (?,?,?,?,?)",
    [name, email, hashed, phone, account_number],
    function(err) {
      if (err) return res.status(400).json({ error: "Email already exists" });
      db.run("INSERT INTO alert_settings (user_id) VALUES (?)", [this.lastID]);
      res.json({ message: "Registered successfully", userId: this.lastID });
    }
  );
});

// Login
app.post("/api/login", (req, res) => {
  const { email, password } = req.body;
  db.get("SELECT * FROM users WHERE email = ?", [email], async (err, user) => {
    if (!user || !(await bcrypt.compare(password, user.password)))
      return res.status(401).json({ error: "Invalid email or password" });

    const token = jwt.sign(
      { id: user.id, email: user.email },
      process.env.JWT_SECRET || "secret123",
      { expiresIn: "7d" }
    );
    res.json({
      token,
      user: { id: user.id, name: user.name, email: user.email, phone: user.phone, account_number: user.account_number }
    });
  });
});

// Trigger Alert — call this whenever your account is accessed
app.post("/api/trigger-alert", auth, async (req, res) => {
  const { event_type, ip, device, location } = req.body;
  if (!event_type) return res.status(400).json({ error: "event_type is required" });

  await sendAlert(req.user.id, {
    event_type,
    ip:       ip       || req.ip || "Unknown",
    device:   device   || req.headers["user-agent"] || "Unknown",
    location: location || "Unknown"
  });
  res.json({ success: true, message: "Alert triggered" });
});

// Get Access Logs
app.get("/api/logs", auth, (req, res) => {
  db.all(
    "SELECT * FROM access_logs WHERE user_id = ? ORDER BY timestamp DESC LIMIT 50",
    [req.user.id],
    (err, rows) => res.json(rows || [])
  );
});

// Get Dashboard Stats
app.get("/api/stats", auth, (req, res) => {
  db.get(
    `SELECT COUNT(*) as total,
     SUM(CASE WHEN event_type IN ('unauthorized','brute_force','linking') THEN 1 ELSE 0 END) as threats,
     SUM(sms_sent) as sms_sent, MAX(timestamp) as last_access
     FROM access_logs WHERE user_id = ?`,
    [req.user.id],
    (err, row) => res.json(row || {})
  );
});

app.get("/api/settings", auth, (req, res) => {
  db.get("SELECT * FROM alert_settings WHERE user_id = ?", [req.user.id], (err, row) => {
    res.json(row || {
      alert_login: 1,
      alert_new_ip: 1,
      alert_unauthorized: 1,
      alert_linking: 1,
      alert_overseas: 1,
      sms_enabled: 1,
      popup_enabled: 1,
      email_enabled: 1
    });
  });
});

// Update Settings
app.put("/api/settings", auth, (req, res) => {
  const s = req.body;
  db.run(
    `INSERT OR REPLACE INTO alert_settings
     (user_id,alert_login,alert_new_ip,alert_unauthorized,alert_linking,alert_overseas,sms_enabled,popup_enabled,email_enabled)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [req.user.id, s.alert_login, s.alert_new_ip, s.alert_unauthorized, s.alert_linking, s.alert_overseas, s.sms_enabled, s.popup_enabled, s.email_enabled],
    (err) => res.json({ success: !err })
  );
});

// Block an access
app.post("/api/block", auth, (req, res) => {
  db.run(
    "UPDATE access_logs SET status='blocked' WHERE id = ? AND user_id = ?",
    [req.body.log_id, req.user.id],
    (err) => {
      if (!err) io.to(`user_${req.user.id}`).emit("account_blocked", { log_id: req.body.log_id });
      res.json({ success: !err });
    }
  );
});

// ─── WebSocket ────────────────────────────────────────────
io.on("connection", (socket) => {
  socket.on("join", (userId) => {
    socket.join(`user_${userId}`);
    console.log("User", userId, "connected to alert room");
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log("GRAMKAVACH running on http://localhost:" + PORT);
});
