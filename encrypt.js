// Rasmlar papkasidagi fayllarni shifrlab, "media/" papkasiga yozadi.
// Ishlatish:  node encrypt.js <KOD>
//
// Faqat YANGI fayllar shifrlanadi va ro'yxatning TEPASIGA qo'shiladi.
// Avval shifrlanganlari o'zgarmaydi (GitHub'ga qayta yuklanmaydi).
// "rasmlar/" dan o'chirilgan fayl saytdan ham olib tashlanadi.
// Hammasini noldan qilish:  node encrypt.js <KOD> --reset

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");
const { execFileSync } = require("child_process");

const CODE = process.argv[2];
const RESET = process.argv.includes("--reset");
// Statistika kodi:  node encrypt.js <KOD> --admin <STAT_KOD>
const ADMIN = process.argv.includes("--admin") ? process.argv[process.argv.indexOf("--admin") + 1] : null;
if (!CODE || CODE.startsWith("--")) {
  console.error("Kodni kiriting:  node encrypt.js <KOD>");
  process.exit(1);
}

const SRC = path.join(__dirname, "rasmlar");
const OUT = path.join(__dirname, "media");
const CFG = path.join(OUT, "config.js");
const MAN = path.join(OUT, "manifest.js");

// Fayllar <script> orqali yuklanadi (index.html ni ikki marta bosib ochganda ham ishlaydi)
const wrap = (id, buf) => `__m("${id}","${buf.toString("base64")}")`;
const unwrap = (file) => Buffer.from(/"([A-Za-z0-9+/=]*)"\)\s*$/.exec(fs.readFileSync(file, "utf8"))[1], "base64");

const IMG = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif" };
const VID = { ".mp4": "video/mp4", ".mov": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm" };
const typeOf = (f) => { const e = path.extname(f).toLowerCase(); return IMG[e] ? ["i", IMG[e]] : VID[e] ? ["v", VID[e]] : null; };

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
function decrypt(key, buf) {
  const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]);
}

// --- mavjud holatni o'qish ---
let salt, iterations = 400000, manifest = [], admin = null;
if (!RESET && fs.existsSync(CFG) && fs.existsSync(MAN)) {
  const cfg = JSON.parse(/__cfg\((.*)\)/s.exec(fs.readFileSync(CFG, "utf8"))[1]);
  salt = Buffer.from(cfg.salt, "base64");
  iterations = cfg.iterations;
  admin = cfg.admin || null;
  const key = crypto.pbkdf2Sync(CODE, salt, iterations, 32, "sha256");
  try {
    manifest = JSON.parse(decrypt(key, unwrap(MAN)).toString());
  } catch {
    console.error("Kod avvalgisiga mos emas. Kodni o'zgartirmoqchi bo'lsangiz:  node encrypt.js <YANGI_KOD> --reset");
    process.exit(1);
  }
  if (manifest.some((m) => !m.src)) {
    console.error("Eski formatdagi manifest. Bir marta --reset bilan ishga tushiring.");
    process.exit(1);
  }
} else {
  salt = crypto.randomBytes(16);
  fs.rmSync(OUT, { recursive: true, force: true });
}
fs.mkdirSync(OUT, { recursive: true });
const key = crypto.pbkdf2Sync(CODE, salt, iterations, 32, "sha256");

// --- rasmlar/ bilan solishtirish ---
const collator = new Intl.Collator(undefined, { numeric: true });
const onDisk = fs.readdirSync(SRC).filter(typeOf);
const known = new Set(manifest.map((m) => m.src));

// o'chirilganlar
const removed = manifest.filter((m) => !onDisk.includes(m.src));
removed.forEach((m) => fs.rmSync(path.join(OUT, m.id + ".js"), { force: true }));
manifest = manifest.filter((m) => onDisk.includes(m.src));

// yangilar: vaqt bo'yicha, keyin nom bo'yicha (photo_2 < photo_10)
const mtime = (f) => fs.statSync(path.join(SRC, f)).mtimeMs;
const fresh = onDisk.filter((f) => !known.has(f))
  .sort((a, b) => mtime(a) - mtime(b) || collator.compare(a, b));

const ffmpeg = hasFfmpeg();
const added = [];
fresh.forEach((f, i) => {
  const [t, m] = typeOf(f);
  const full = path.join(SRC, f);
  let data;
  if (path.extname(f).toLowerCase() === ".mov" && ffmpeg) {
    process.stdout.write(`\n  video siqilmoqda: ${f} ... `);
    data = transcode(full);
    process.stdout.write("ok\n");
  } else {
    data = fs.readFileSync(full);
  }
  const id = crypto.randomBytes(8).toString("hex"); // fayl nomlari yashiriladi
  fs.writeFileSync(path.join(OUT, id + ".js"), wrap(id, encrypt(key, data)));
  added.push({ id, t, m, src: f }); // asl nom faqat shifrlangan manifest ichida
  process.stdout.write(`\r  ${i + 1}/${fresh.length}`);
});
if (fresh.length) console.log();

manifest = [...added, ...manifest]; // yangilar tepada
fs.writeFileSync(MAN, wrap("manifest", encrypt(key, Buffer.from(JSON.stringify(manifest)))));
// statistika kodi tekshiruvi: shu kod bilan ochiladigan belgi (kodning o'zi saqlanmaydi)
if (ADMIN) admin = encrypt(crypto.pbkdf2Sync(ADMIN, salt, iterations, 32, "sha256"), Buffer.from("admin")).toString("base64");
const cfgOut = { salt: salt.toString("base64"), iterations };
if (admin) cfgOut.admin = admin;
fs.writeFileSync(CFG, `__cfg(${JSON.stringify(cfgOut)})`);

console.log(`Tayyor: +${added.length} yangi, -${removed.length} o'chirildi, jami ${manifest.length} ta.`);
