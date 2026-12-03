// Rasmlar papkasidagi fayllarni shifrlab, "media/" papkasiga yozadi.
// Ishlatish:  node encrypt.js 0899
// Kod hech qayerda saqlanmaydi — faqat shifrlash kaliti shu koddan hosil qilinadi.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");
const { execFileSync } = require("child_process");

const CODE = process.argv[2];
if (!CODE) {
  console.error("Kodni kiriting:  node encrypt.js 0899");
  process.exit(1);
}

const SRC = path.join(__dirname, "rasmlar");
const OUT = path.join(__dirname, "media");
const ITERATIONS = 400000;

const IMG = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".heic": "image/heic" };
const VID = { ".mp4": "video/mp4", ".mov": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm" };

function hasFfmpeg() {
  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; }
}

// Katta .mov videolarni brauzerga mos, yengilroq mp4 ga aylantiradi
function transcode(file) {
  const tmp = path.join(os.tmpdir(), "enc_" + crypto.randomBytes(6).toString("hex") + ".mp4");
  execFileSync("ffmpeg", [
    "-y", "-v", "error", "-i", file,
    "-vf", "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'",
    "-c:v", "libx264", "-preset", "medium", "-crf", "26",
    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", tmp,
  ]);
  const buf = fs.readFileSync(tmp);
  fs.unlinkSync(tmp);
  return buf;
}

function encrypt(key, data) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, body, c.getAuthTag()]); // WebCrypto formati: iv | ciphertext | tag
}

const files = fs.readdirSync(SRC)
  .filter((f) => IMG[path.extname(f).toLowerCase()] || VID[path.extname(f).toLowerCase()])
  .sort((a, b) => fs.statSync(path.join(SRC, a)).mtimeMs - fs.statSync(path.join(SRC, b)).mtimeMs);

const ffmpeg = hasFfmpeg();
const salt = crypto.randomBytes(16);
const key = crypto.pbkdf2Sync(CODE, salt, ITERATIONS, 32, "sha256");

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const manifest = [];
files.forEach((f, i) => {
  const ext = path.extname(f).toLowerCase();
  const full = path.join(SRC, f);
  let data;
  if (ext === ".mov" && ffmpeg) {
    process.stdout.write(`  video siqilmoqda: ${f} ... `);
    data = transcode(full);
    console.log("ok");
  } else {
    data = fs.readFileSync(full);
  }
  const id = crypto.randomBytes(8).toString("hex"); // fayl nomlari ham yashiriladi
  fs.writeFileSync(path.join(OUT, id + ".bin"), encrypt(key, data));
  manifest.push({ id, t: IMG[ext] ? "i" : "v", m: IMG[ext] || VID[ext] });
  process.stdout.write(`\r${i + 1}/${files.length}`);
});
console.log();

fs.writeFileSync(path.join(OUT, "manifest.bin"), encrypt(key, Buffer.from(JSON.stringify(manifest))));
fs.writeFileSync(path.join(OUT, "config.json"), JSON.stringify({ salt: salt.toString("base64"), iterations: ITERATIONS }));

console.log(`Tayyor: ${manifest.length} ta fayl shifrlandi -> media/`);
