// Copies the web app into www/, which gets packaged inside the iPhone app.
// API_BASE points the app at another server while testing.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const out = path.join(__dirname, "www");
const apiBase = process.env.API_BASE || "https://www.thruthepages.com";
const FILES = ["index.html", "celebration30.js", "catalog.js", "pictures.js", "account.js", "admin.js",
  "apple-touch-icon.png", "icon-512.png", "logo.png"];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const f of FILES) fs.copyFileSync(path.join(root, f), path.join(out, f));
fs.writeFileSync(path.join(out, "native.js"),
  fs.readFileSync(path.join(__dirname, "native.js"), "utf8").replace("__API_BASE__", apiBase));

// native.js has to load before the app's own scripts
const page = path.join(out, "index.html");
const html = fs.readFileSync(page, "utf8");
const first = '<script src="celebration30.js"></script>';
if (!html.includes(first)) throw new Error("Couldn't find where to add native.js");
fs.writeFileSync(page, html.replace(first, `<script src="native.js"></script>\n${first}`));
console.log(`www/ built, using ${apiBase}`);
