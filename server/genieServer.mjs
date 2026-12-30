import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGenieSession } from "./genieSessionService.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, "../dist");
const PORT = Number(process.env.PORT || 8787);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (url.pathname === "/api/genie-status") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        configured: Boolean(process.env.GEMINI_API_KEY),
        model: "models/genie-4",
        apiVersion: "v1beta",
      })
    );
    return;
  }

  if (url.pathname === "/api/genie-session" && req.method === "POST") {
    try {
      const session = await createGenieSession(process.env.GEMINI_API_KEY);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(session));
    } catch (err) {
      res.writeHead(err.statusCode || 500, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: err.message || String(err),
          configured: Boolean(process.env.GEMINI_API_KEY),
        })
      );
    }
    return;
  }

  // Static production dist serving
  let filePath = path.join(DIST_DIR, url.pathname === "/" ? "index.html" : url.pathname);
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, "index.html");
  }
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Build dist/ first with `npm run build`, or run `npm run dev`.");
    return;
  }

  const ext = path.extname(filePath);
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`PSAU-Bike + Genie 4 server listening on http://localhost:${PORT}`);
});
