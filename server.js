// Web server for Railway: serves the app and its API.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { handleApi } = require("./api");

// Only these files are public
const FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/celebration30.js": ["celebration30.js", "text/javascript; charset=utf-8"],
  "/catalog.js": ["catalog.js", "text/javascript; charset=utf-8"],
  "/pictures.js": ["pictures.js", "text/javascript; charset=utf-8"],
  "/account.js": ["account.js", "text/javascript; charset=utf-8"],
  "/admin.js": ["admin.js", "text/javascript; charset=utf-8"],
  "/apple-touch-icon.png": ["apple-touch-icon.png", "image/png"],
  "/icon-512.png": ["icon-512.png", "image/png"],
  "/logo.png": ["logo.png", "image/png"],
  "/privacy": ["privacy.html", "text/html; charset=utf-8"],
  "/support": ["support.html", "text/html; charset=utf-8"],
};

// The address shown on the privacy and support pages, from CONTACT_EMAIL
function contact() {
  const email = String(process.env.CONTACT_EMAIL || "").trim();
  if (!/^[^\s<>"'@]+@[^\s<>"'@]+$/.test(email)) return "";
  return `<h2>Contact</h2><p>Questions, problems or requests about your data: <a href="mailto:${email}">${email}</a></p>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");

    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url.pathname);

    const file = Object.hasOwn(FILES, url.pathname) && FILES[url.pathname];
    if (!file) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Not found");
    }
    let body = await fs.promises.readFile(path.join(__dirname, file[0]));
    if (file[0] === "privacy.html" || file[0] === "support.html") body = body.toString().replace("<!--contact-->", contact());
    res.writeHead(200, { "Content-Type": file[1], "Cache-Control": "no-cache" });
    res.end(body);
  } catch (e) {
    console.error(e);
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("Server error");
  }
});

const port = process.env.PORT || 3000;
server.listen(port, "0.0.0.0", () => console.log(`Listening on ${port}`));
