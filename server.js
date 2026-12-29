const express = require("express");
const compression = require("compression");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 8080;

// Angular application builder outputs static files to dist/browser/
const distDir = path.join(__dirname, "dist", "browser");

app.disable("x-powered-by");

// ── Security headers ─────────────────────────────────────────────────────────
// Everything runs in the browser and the app never sends user data anywhere, so the policy
// only allows this origin. If a tool ever needs a
// new origin, add it here deliberately.
const CSP = [
  "default-src 'self'",
  // wasm-unsafe-eval lets the OCR engine (self-hosted WebAssembly) compile; it does not allow eval().
  "script-src 'self' 'wasm-unsafe-eval'",
  // Angular and Material write component styles and style attributes at runtime.
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  // data:/blob: = images, PDFs and recordings the user opened or made in this tab.
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

app.use((req, res, next) => {
  res.setHeader("Content-Security-Policy", CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  // Screen Recorder and Bug Report capture the screen (and optionally the mic); nothing else is needed.
  res.setHeader(
    "Permissions-Policy",
    "camera=(self), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), " +
      "microphone=(self), display-capture=(self), clipboard-read=(self), clipboard-write=(self), fullscreen=(self)"
  );
  // Browsers ignore HSTS on plain http, so this is safe locally and enforces HTTPS on a real site.
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});

// Only reading is supported; anything else (POST, PUT, …) is refused.
app.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD") return next();
  res.setHeader("Allow", "GET, HEAD");
  res.status(405).end();
});

// gzip responses (JS/CSS/HTML/SVG shrink ~70–80%).
app.use(compression());

// Build output names JS/CSS chunks with a content hash (e.g. main-VEP36YH6.js),
// so they can be cached "forever"; a new build gets new file names.
const HASHED = /(?:^|[\\/])(?:main|polyfills|styles|chunk|worker)-[A-Za-z0-9_-]{8}\.(js|css)$/;
// ML model files live in versioned folders (e.g. models/use-lite-1/) — a new model gets a new folder.
const MODELS = /[\\/]models[\\/][^\\/]+-\d[^\\/]*[\\/]/;

app.use(
  express.static(distDir, {
    index: false,
    setHeaders(res, filePath) {
      if (HASHED.test(filePath) || MODELS.test(filePath)) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else {
        // index.html, logos, pdf.worker: always revalidate (cheap 304 via ETag).
        res.setHeader("Cache-Control", "no-cache");
      }
    },
  })
);

// SPA fallback — all unmatched routes serve index.html so Angular Router works
app.get("*", (req, res) => {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(distDir, "index.html"));
});

app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
