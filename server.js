// Web server for Railway: serves the app and runs the price function.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { handler } = require("./netlify/functions/card-prices");
const { handleApi, trackPriceCalls } = require("./api");

// Only these files are public
const FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/celebration30.js": ["celebration30.js", "text/javascript; charset=utf-8"],
  "/catalog.js": ["catalog.js", "text/javascript; charset=utf-8"],
  "/account.js": ["account.js", "text/javascript; charset=utf-8"],
  "/admin.js": ["admin.js", "text/javascript; charset=utf-8"],
  "/apple-touch-icon.png": ["apple-touch-icon.png", "image/png"],
  "/icon-512.png": ["icon-512.png", "image/png"],
  "/logo.png": ["logo.png", "image/png"],
  "/prices.json": ["prices.json", "application/json"],
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");

    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url.pathname);

    // Same path as on Netlify, so the app needs no changes
    if (url.pathname === "/.netlify/functions/card-prices") {
      const r = await handler({ queryStringParameters: Object.fromEntries(url.searchParams) });
      await trackPriceCalls(req, r.calls);
      res.writeHead(r.statusCode, { "Content-Type": "application/json", ...r.headers });
      return res.end(r.body);
    }

    const file = Object.hasOwn(FILES, url.pathname) && FILES[url.pathname];
    if (!file) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Not found");
    }
    const body = await fs.promises.readFile(path.join(__dirname, file[0]));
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
