// Draws every profile card (light + dark) into profile/cards/ and updates README.md.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import * as simpleIcons from "simple-icons";
import subsetFont from "subset-font";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(DIR, "..");
const OUT = path.join(DIR, "cards");
const cfg = JSON.parse(await fs.readFile(path.join(DIR, "config.json"), "utf8"));

let data = null;
try { data = JSON.parse(await fs.readFile(path.join(DIR, "data", "github.json"), "utf8")); } catch {}
const SAMPLE = !data;
if (SAMPLE) data = sampleData();

const FONT_REG = await fs.readFile(path.join(DIR, "fonts", "JetBrainsMono-Regular.ttf"));
const FONT_BOLD = await fs.readFile(path.join(DIR, "fonts", "JetBrainsMono-Bold.ttf"));

// ---------- themes ----------
const THEMES = {
  dark: {
    card: "#140A0B", border: "#2E1A1C", text: "#FBF3EC", sub: "#A98F8B", tile: "#1C0E0F",
    sq: ["#24100F", "#5A0D12", "#9A1218", "#E1141A", "#FF5A5E"],
    face: ["#3A0B0E", "#5A0D12", "#7E1016", "#9A1218", "#C2131A", "#E1141A", "#FF5A5E", "#FF9C9E"],
    accent: "#FF5A5E", glow: "#FFD2D3",
    lang: ["#FF5A5E", "#E1141A", "#9A1218", "#FFC9CA", "#5A0D12", "#4A3A39"],
  },
  light: {
    card: "#FBF3EC", border: "#EAD3CC", text: "#1E0B0C", sub: "#7A5E5A", tile: "#F6E7E1",
    sq: ["#F1E2DD", "#F7C6BF", "#F08A80", "#E1141A", "#9A0B10"],
    face: ["#FBE3DF", "#F7C6BF", "#F3A79E", "#F08A80", "#E8505A", "#E1141A", "#9A0B10", "#5C0609"],
    accent: "#E1141A", glow: "#5C0609",
    lang: ["#E1141A", "#9A0B10", "#F08A80", "#5C0609", "#F7C6BF", "#CDB6B0"],
  },
};

// ---------- helpers ----------
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r1 = (n) => Math.round(n * 10) / 10;
function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hexLum = (hex) => {
  const c = hex.replace("#", "").match(/../g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [x, y] = [hexLum(a), hexLum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const iconBySlug = Object.fromEntries(Object.values(simpleIcons).filter((i) => i && i.slug).map((i) => [i.slug, i]));
const fmt = (n) => (n >= 10000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : n.toLocaleString("en-US"));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fdate = (iso) => { const d = new Date(iso + "T00:00:00Z"); return MONTHS[d.getUTCMonth()] + " " + d.getUTCDate(); };

// Each card: a context that collects delay classes and builds the final SVG.
class Card {
  constructor(name, w, h, theme, T = 12) { Object.assign(this, { name, w, h, th: THEMES[theme], mode: theme, T, delays: new Set(), parts: [] }); }
  d(ms) { const k = Math.max(0, Math.round(ms / 20)); this.delays.add(k); return "q" + k; }
  add(s) { this.parts.push(s); return this; }
  text(x, y, str, { size = 14, weight = 400, fill, anchor = "start", cls = "", extra = "" } = {}) {
    return '<text x="' + r1(x) + '" y="' + r1(y) + '" font-size="' + size + '"' + (weight === 700 ? ' font-weight="700"' : "") + ' fill="' + (fill || this.th.text) + '"' + (anchor !== "start" ? ' text-anchor="' + anchor + '"' : "") + (cls ? ' class="' + cls + '"' : "") + extra + ">" + esc(str) + "</text>";
  }
  title(label, cmd, y = 40) {
    const th = this.th;
    let s = '<rect x="40" y="' + (y - 10) + '" width="10" height="10" rx="2" fill="' + th.accent + '"/>';
    s += this.text(58, y, label, { size: 15, weight: 700 });
    if (cmd) s += this.text(58 + label.length * 9 + 12, y, cmd, { size: 12.5, fill: th.sub });
    if (SAMPLE && this.usesData) s += '<rect x="' + (this.w - 150) + '" y="' + (y - 16) + '" width="110" height="22" rx="11" fill="none" stroke="' + th.accent + '"/>' + this.text(this.w - 95, y - 1, "Sample data", { size: 11, fill: th.accent, anchor: "middle" });
    return s;
  }
  async svg(alt) {
    const th = this.th;
    const body = this.parts.join("");
    const chars = new Set(" ");
    for (const m of body.matchAll(/<text[^>]*>([^<]*)<\/text>|<tspan[^>]*>([^<]*)<\/tspan>/g)) for (const c of (m[1] ?? m[2] ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"')) chars.add(c);
    const txt = [...chars].join("");
    const [reg, bold] = await Promise.all([subsetFont(FONT_REG, txt, { targetFormat: "woff2" }), subsetFont(FONT_BOLD, txt, { targetFormat: "woff2" })]);
    const T = this.T;
    const pct = (s) => r1((s / T) * 100) + "%";
    const delays = [...this.delays].sort((a, b) => a - b).map((k) => ".q" + k + "{animation-delay:" + k * 20 + "ms}").join("");
    const css =
      "@font-face{font-family:J;src:url(data:font/woff2;base64," + Buffer.from(reg).toString("base64") + ") format('woff2');font-weight:400}" +
      "@font-face{font-family:J;src:url(data:font/woff2;base64," + Buffer.from(bold).toString("base64") + ") format('woff2');font-weight:700}" +
      "text{font-family:J,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre}" +
      ".pop,.fade,.drop,.flip,.dim,.noise,.glow,.draw,.sweep,.type,.rise{animation-duration:" + T + "s;animation-iteration-count:infinite;animation-fill-mode:both;transform-box:fill-box;transform-origin:center}" +
      ".pop{animation-name:pop;animation-timing-function:cubic-bezier(.3,1.4,.5,1)}" +
      "@keyframes pop{0%{opacity:0;transform:scale(.2)}" + pct(0.35) + "{opacity:1;transform:scale(1)}88%{opacity:1;transform:scale(1)}" + pct(T * 0.88 + 0.35) + "{opacity:0;transform:scale(.2)}100%{opacity:0;transform:scale(.2)}}" +
      ".fade{animation-name:fade;animation-timing-function:ease-out}" +
      "@keyframes fade{0%{opacity:0;transform:translateX(-10px)}" + pct(0.5) + "{opacity:1;transform:none}88%{opacity:1;transform:none}" + pct(T * 0.88 + 0.4) + "{opacity:0}100%{opacity:0}}" +
      ".rise{animation-name:rise;animation-timing-function:ease-out}" +
      "@keyframes rise{0%{opacity:0;transform:translateY(8px)}" + pct(0.5) + "{opacity:1;transform:none}88%{opacity:1;transform:none}" + pct(T * 0.88 + 0.4) + "{opacity:0}100%{opacity:0}}" +
      ".drop{animation-name:drop;animation-timing-function:cubic-bezier(.3,1.3,.6,1)}" +
      "@keyframes drop{0%{opacity:0;transform:translateY(-70px)}" + pct(0.45) + "{opacity:1;transform:none}88%{opacity:1;transform:none}" + pct(T * 0.88 + 0.35) + "{opacity:0;transform:translateY(20px)}100%{opacity:0}}" +
      ".flip{animation-name:flip;animation-timing-function:cubic-bezier(.3,1.3,.6,1)}" +
      "@keyframes flip{0%{opacity:0;transform:scaleX(0)}" + pct(0.45) + "{opacity:1;transform:scaleX(1)}88%{opacity:1;transform:scaleX(1)}" + pct(T * 0.88 + 0.35) + "{opacity:0;transform:scaleX(0)}100%{opacity:0;transform:scaleX(0)}}" +
      ".dim{opacity:.16;animation-name:dim;animation-timing-function:ease-in-out}" +
      "@keyframes dim{0%{opacity:1}" + pct(1.2) + "{opacity:1}" + pct(1.8) + "{opacity:.16}88%{opacity:.16}" + pct(T * 0.88 + 0.6) + "{opacity:1}100%{opacity:1}}" +
      ".noise{opacity:0;animation-name:noise;animation-timing-function:ease-in-out}" +
      "@keyframes noise{0%{opacity:0}" + pct(0.3) + "{opacity:1}" + pct(1.2) + "{opacity:1}" + pct(1.9) + "{opacity:0}88%{opacity:0}" + pct(T * 0.88 + 0.3) + "{opacity:0}100%{opacity:0}}" +
      ".glow{animation-name:glow;animation-timing-function:ease-out}" +
      "@keyframes glow{0%{opacity:0;transform:scale(.4)}" + pct(0.3) + "{opacity:1;transform:scale(1.25)}" + pct(0.6) + "{opacity:1;transform:scale(1)}88%{opacity:1;transform:scale(1)}" + pct(T * 0.88 + 0.3) + "{opacity:0}100%{opacity:0}}" +
      ".draw{animation-name:draw;animation-timing-function:ease-in-out;stroke-dasharray:1;stroke-dashoffset:0}" +
      "@keyframes draw{0%{stroke-dashoffset:1}" + pct(this.drawDur || 1.6) + "{stroke-dashoffset:0}88%{stroke-dashoffset:0}" + pct(T * 0.88 + 0.5) + "{stroke-dashoffset:1}100%{stroke-dashoffset:1}}" +
      ".sweep{opacity:0;animation-name:sweep;animation-timing-function:ease-in-out}" +
      "@keyframes sweep{0%{opacity:0;transform:translateX(0)}" + pct(0.1) + "{opacity:1}" + pct(1.5) + "{opacity:1;transform:translateX(" + (this.sweepDist || 0) + "px)}" + pct(1.6) + "{opacity:0;transform:translateX(" + (this.sweepDist || 0) + "px)}100%{opacity:0}}" +
      ".type{transform-origin:0 0;animation-name:type;animation-timing-function:steps(" + (this.typeSteps || 20) + ",end)}" +
      "@keyframes type{0%{transform:scaleX(0)}" + pct(this.typeDur || 1) + "{transform:scaleX(1)}88%{transform:scaleX(1)}" + pct(T * 0.88 + 0.3) + "{transform:scaleX(0)}100%{transform:scaleX(0)}}" +
      delays +
      "@media (prefers-reduced-motion:reduce){*{animation:none!important}.dim{opacity:.16}.sweep{opacity:0}}";
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + this.w + '" height="' + this.h + '" viewBox="0 0 ' + this.w + " " + this.h + '" role="img" aria-label="' + esc(alt) + '">' +
      "<title>" + esc(alt) + "</title><style>" + css + "</style>" +
      '<rect x="1" y="1" width="' + (this.w - 2) + '" height="' + (this.h - 2) + '" rx="14" fill="' + th.card + '" stroke="' + th.border + '" stroke-width="1.5"/>' +
      body + "</svg>";
  }
}

// ---------- 5x7 pixel font ----------
const PIX = {
  A: ["01110","10001","10001","11111","10001","10001","10001"], B: ["11110","10001","10001","11110","10001","10001","11110"],
  C: ["01111","10000","10000","10000","10000","10000","01111"], D: ["11110","10001","10001","10001","10001","10001","11110"],
  E: ["11111","10000","10000","11110","10000","10000","11111"], F: ["11111","10000","10000","11110","10000","10000","10000"],
  G: ["01111","10000","10000","10011","10001","10001","01111"], H: ["10001","10001","10001","11111","10001","10001","10001"],
  I: ["11111","00100","00100","00100","00100","00100","11111"], J: ["00111","00010","00010","00010","00010","10010","01100"],
  K: ["10001","10010","10100","11000","10100","10010","10001"], L: ["10000","10000","10000","10000","10000","10000","11111"],
  M: ["10001","11011","10101","10101","10001","10001","10001"], N: ["10001","11001","10101","10011","10001","10001","10001"],
  O: ["01110","10001","10001","10001","10001","10001","01110"], P: ["11110","10001","10001","11110","10000","10000","10000"],
  Q: ["01110","10001","10001","10001","10101","10010","01101"], R: ["11110","10001","10001","11110","10100","10010","10001"],
  S: ["01111","10000","10000","01110","00001","00001","11110"], T: ["11111","00100","00100","00100","00100","00100","00100"],
  U: ["10001","10001","10001","10001","10001","10001","01110"], V: ["10001","10001","10001","10001","10001","01010","00100"],
  W: ["10001","10001","10001","10101","10101","11011","10001"], X: ["10001","10001","01010","00100","01010","10001","10001"],
  Y: ["10001","10001","01010","00100","00100","00100","00100"], Z: ["11111","00001","00010","00100","01000","10000","11111"],
  "-": ["00000","00000","00000","11111","00000","00000","00000"], " ": ["00000","00000","00000","00000","00000","00000","00000"],
};

// bold 9-row pixel font, strokes 2-3 squares thick
const PIXB = {
  A: ["..#####..", ".#######.", "###...###", "###...###", "###...###", "#########", "#########", "###...###", "###...###"],
  B: ["#######..", "########.", "###...###", "###...###", "########.", "########.", "###...###", "########.", "#######.."],
  C: [".#######.", "#########", "###...###", "###......", "###......", "###......", "###...###", "#########", ".#######."],
  D: ["#######..", "########.", "###...###", "###...###", "###...###", "###...###", "###...###", "########.", "#######.."],
  E: ["#########", "#########", "###......", "###......", "########.", "########.", "###......", "#########", "#########"],
  F: ["#########", "#########", "###......", "###......", "########.", "########.", "###......", "###......", "###......"],
  G: [".#######.", "#########", "###...###", "###......", "###..####", "###..####", "###...###", "#########", ".#######."],
  H: ["###...###", "###...###", "###...###", "#########", "#########", "###...###", "###...###", "###...###", "###...###"],
  I: ["#######", "#######", "..###..", "..###..", "..###..", "..###..", "..###..", "#######", "#######"],
  J: ["....#####", "....#####", "......###", "......###", "......###", "......###", "###...###", "#########", ".#######."],
  K: ["###...###", "###..###.", "###.###..", "######...", "#####....", "######...", "###.###..", "###..###.", "###...###"],
  L: ["###......", "###......", "###......", "###......", "###......", "###......", "###......", "#########", "#########"],
  M: ["###...###", "####.####", "#########", "###.#.###", "###.#.###", "###...###", "###...###", "###...###", "###...###"],
  N: ["###...###", "####..###", "####..###", "###.#.###", "###.#.###", "###..####", "###..####", "###...###", "###...###"],
  O: [".#######.", "#########", "###...###", "###...###", "###...###", "###...###", "###...###", "#########", ".#######."],
  P: ["########.", "#########", "###...###", "###...###", "#########", "########.", "###......", "###......", "###......"],
  Q: [".#######.", "#########", "###...###", "###...###", "###...###", "###.#.###", "###..####", "#########", ".#####.##"],
  R: ["########.", "#########", "###...###", "###...###", "#########", "########.", "###.###..", "###..###.", "###...###"],
  S: [".#######.", "#########", "###...###", "####.....", "..#####..", ".....###.", "###...###", "#########", ".#######."],
  T: ["#########", "#########", "...###...", "...###...", "...###...", "...###...", "...###...", "...###...", "...###..."],
  U: ["###...###", "###...###", "###...###", "###...###", "###...###", "###...###", "###...###", "#########", ".#######."],
  V: ["###...###", "###...###", "###...###", "###...###", "###...###", ".###.###.", ".###.###.", "..#####..", "...###..."],
  W: ["###...###", "###...###", "###...###", "###.#.###", "###.#.###", "###.#.###", "#########", ".###.###.", ".##...##."],
  X: ["###...###", "###...###", ".###.###.", "..#####..", "...###...", "..#####..", ".###.###.", "###...###", "###...###"],
  Y: ["###...###", "###...###", ".###.###.", "..#####..", "...###...", "...###...", "...###...", "...###...", "...###..."],
  Z: ["#########", "#########", ".....###.", "....###..", "...###...", "..###....", ".###.....", "#########", "#########"],
  "-": [".........", ".........", ".........", ".........", ".#######.", ".#######.", ".........", ".........", "........."],
  " ": ["....", "....", "....", "....", "....", "....", "....", "....", "...."],
};

// ---------- photo ----------
// Wide cut-out of the person on the bike -> grid. Returns { cols, rows, cells } with
// -1 = background, 0..4 = tone (0 darkest subject ... 4 brightest).
async function photoGrid() {
  const src = path.join(ROOT, cfg.photo);
  const meta = await sharp(src).metadata();
  const cols = cfg.photoCols || 64;
  const rows = Math.max(1, Math.round((cols * meta.height) / meta.width));
  const flat = await sharp(src).flatten({ background: "#808080" }).greyscale().png().toBuffer();
  const sharpLum = await sharp(flat).sharpen({ sigma: 6, m1: 1.2, m2: 2.5 }).png().toBuffer();
  const { data: lum } = await sharp(sharpLum).resize(cols, rows, { fit: "fill", kernel: "mitchell" }).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  const { data: alp } = await sharp(src).ensureAlpha().extractChannel(3).resize(cols, rows, { fit: "fill", kernel: "mitchell" }).raw().toBuffer({ resolveWithObject: true });
  const fg = [];
  for (let i = 0; i < cols * rows; i++) if (alp[i] > 115) fg.push(lum[i]);
  fg.sort((x, y) => x - y);
  const q = (p) => fg.length ? fg[Math.min(fg.length - 1, Math.floor(p * fg.length))] : 0;
  const lo = q(0.02), hi = Math.max(lo + 1, q(0.98));
  const cells = [];
  for (let i = 0; i < cols * rows; i++) {
    if (alp[i] <= 115) { cells.push(-1); continue; }
    const t = Math.max(0, Math.min(1, (lum[i] - lo) / (hi - lo)));
    cells.push(1 + Math.min(3, Math.floor(t * 4))); // lifted: darkest subject still clearly above the background
  }
  return { cols, rows, cells };
}

// ---------- cards ----------
async function header(mode, grid) {
  const c = new Card("header", 1280, 420, mode, 12);
  const th = c.th, rand = rng(7);
  // photo (wide, person on the bike)
  const { cols: pc, rows: pr, cells } = grid;
  const P = Math.min(Math.floor(384 / pr), Math.floor(560 / pc));
  const sz = r1(P * 0.82), rad = r1(P * 0.2);
  const pw = pc * P, ph = pr * P;
  const px0 = 28, py0 = Math.round((420 - ph) / 2);
  const bgCol = mode === "dark" ? "#1B0C0C" : "#F4E6E0";
  const tone = mode === "dark" ? ["#3A0B0E", "#6A0E14", "#A8131A", "#E1141A", "#FF6B6E"] : ["#F9D9D3", "#F3A79E", "#EE6F66", "#D8111A", "#7A0810"];
  let s = "";
  for (let y = 0; y < pr; y++) for (let x = 0; x < pc; x++) {
    const v = cells[y * pc + x];
    const X = r1(px0 + x * P), Y = r1(py0 + y * P);
    if (v < 0) { s += '<rect x="' + X + '" y="' + Y + '" width="' + sz + '" height="' + sz + '" rx="' + rad + '" fill="' + bgCol + '"/>'; continue; }
    s += '<rect x="' + X + '" y="' + Y + '" width="' + sz + '" height="' + sz + '" rx="' + rad + '" fill="' + tone[v] + '" class="pop ' + c.d(150 + (x / pc) * 900 + (y / pr) * 500 + rand() * 120) + '"/>';
  }
  c.add(s);

  // name: bold 9-row pixel letters, 2-square strokes, 1-column gaps, uniform dim background
  const name = cfg.name.toUpperCase().slice(0, 8);
  const glyphs = [...name].map((ch) => PIXB[ch] || PIXB[" "]);
  const gap = 1, pad = 2;
  const gw = glyphs.reduce((t, g) => t + g[0].length, 0) + gap * (glyphs.length - 1);
  const cols = gw + pad * 2, rows = 9 + 2;
  const ax0 = px0 + pw + 36, ax1 = 1244, avail = ax1 - ax0;
  const pitch = Math.min(14, Math.floor(avail / cols)), lsz = r1(pitch * 0.82);
  const nx0 = ax0 + Math.floor((avail - cols * pitch) / 2), ny0 = 40;
  const on = new Set();
  let gx = pad;
  for (const g of glyphs) {
    g.forEach((row, ry) => [...row].forEach((bch, rx) => { if (bch === "#") on.add((1 + ry) + "," + (gx + rx)); }));
    gx += g[0].length + gap;
  }
  const dim = mode === "dark" ? "#24100F" : "#F1E2DD";
  const letter = mode === "dark" ? "#FF5A5E" : "#E1141A";
  let base = "", noise = "", lit = "", clip = "";
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const X = r1(nx0 + x * pitch), Y = r1(ny0 + y * pitch);
    base += '<rect x="' + X + '" y="' + Y + '" width="' + lsz + '" height="' + lsz + '" rx="2.4" fill="' + dim + '"/>';
    const isOn = on.has(y + "," + x);
    const lv = rand() < 0.45 ? 0 : 1 + Math.floor(rand() * 4);
    if (lv && !isOn) noise += '<rect x="' + X + '" y="' + Y + '" width="' + lsz + '" height="' + lsz + '" rx="2.4" fill="' + th.sq[lv] + '" class="noise ' + c.d(x * 14) + '"/>';
    if (isOn) {
      lit += '<rect x="' + X + '" y="' + Y + '" width="' + lsz + '" height="' + lsz + '" rx="2.4" fill="' + letter + '" class="pop ' + c.d(1300 + x * 28 + y * 10) + '"/>';
      clip += '<rect x="' + X + '" y="' + Y + '" width="' + lsz + '" height="' + lsz + '" rx="2.4"/>';
    }
  }
  c.sweepDist = cols * pitch + 200;
  c.add(base + noise + lit);
  c.add('<defs><clipPath id="nm">' + clip + '</clipPath><linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="' + (mode === "dark" ? 0.45 : 0.55) + '"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>');
  c.add('<g clip-path="url(#nm)"><rect x="' + (nx0 - 200) + '" y="' + ny0 + '" width="160" height="' + rows * pitch + '" fill="url(#sw)" class="sweep ' + c.d(3200) + '"/></g>');
  // role + location
  const tx = nx0 + pad * pitch;
  const ty = ny0 + rows * pitch + 58;
  c.add(c.text(tx, ty, cfg.role, { size: 15.5, weight: 700, cls: "fade " + c.d(2600) }));
  c.add('<g class="fade ' + c.d(2800) + '"><rect x="' + tx + '" y="' + (ty + 22) + '" width="9" height="9" rx="2" fill="' + th.accent + '"/>' + c.text(tx + 18, ty + 31, cfg.location + "  ·  github.com/" + cfg.username, { size: 14, fill: th.sub }) + "</g>");
  return c.svg(cfg.name + ": " + cfg.role + ", " + cfg.location);
}

async function about(mode) {
  const items = cfg.about;
  const L = 42, top = 88;
  const c = new Card("about", 1280, top + items.length * L + 8, mode, 12);
  const th = c.th;
  c.add(c.title("about", "git log --graph --oneline"));
  const gx = 56, y0 = top - 5, y1 = top + (items.length - 1) * L - 5;
  c.drawDur = 0.25 + items.length * 0.25;
  c.add('<line x1="' + gx + '" y1="' + y0 + '" x2="' + gx + '" y2="' + y1 + '" stroke="' + th.accent + '" stroke-width="3" stroke-linecap="round" pathLength="1" class="draw ' + c.d(100) + '"/>');
  items.forEach((it, i) => {
    const y = top + i * L, dl = 200 + i * 250;
    const hash = crypto.createHash("sha1").update(it.message).digest("hex").slice(0, 7);
    c.add(i === 0
      ? '<circle cx="' + gx + '" cy="' + (y - 5) + '" r="7" fill="' + th.card + '" stroke="' + th.accent + '" stroke-width="3" class="pop ' + c.d(dl) + '"/>'
      : '<circle cx="' + gx + '" cy="' + (y - 5) + '" r="6" fill="' + th.accent + '" class="pop ' + c.d(dl) + '"/>');
    const head = it.head ? '<tspan fill="' + th.accent + '" font-weight="700">(HEAD -&gt; main) </tspan>' : "";
    c.add('<g class="fade ' + c.d(dl + 80) + '"><text x="84" y="' + y + '" font-size="15"><tspan fill="' + th.sub + '">' + hash + ' </tspan>' + head + '<tspan fill="' + th.text + '">' + esc(it.message) + "</tspan></text>" +
      c.text(1240, y, it.date, { size: 13, fill: th.sub, anchor: "end" }) + "</g>");
  });
  return c.svg("About: " + items.map((i) => i.message).join("; "));
}

async function stack(mode) {
  const items = cfg.stack, perRow = 8, tw = 118, thh = 104, gap = 16;
  const rows = Math.ceil(items.length / perRow);
  const c = new Card("stack", 1280, 76 + rows * (thh + gap) - gap + 34, mode, 12);
  const th = c.th;
  c.add(c.title("stack", "ls ~/stack | wc -l   " + items.length));
  items.forEach((it, i) => {
    const row = Math.floor(i / perRow), col = i % perRow;
    const inRow = Math.min(perRow, items.length - row * perRow);
    const x0 = (1280 - (inRow * tw + (inRow - 1) * gap)) / 2;
    const x = x0 + col * (tw + gap), y = 70 + row * (thh + gap);
    const icon = iconBySlug[it.icon];
    let logo;
    if (icon) {
      let col2 = "#" + icon.hex;
      if (contrast(col2, th.tile) < 1.9) col2 = th.text;
      logo = '<g transform="translate(' + (x + tw / 2 - 17) + " " + (y + 18) + ') scale(1.4167)"><path d="' + icon.path + '" fill="' + col2 + '"/></g>';
    } else {
      logo = '<rect x="' + (x + tw / 2 - 15) + '" y="' + (y + 20) + '" width="30" height="30" rx="7" fill="none" stroke="' + th.accent + '" stroke-width="2.5"/>' + c.text(x + tw / 2, y + 41, it.name.slice(0, 2), { size: 14, weight: 700, fill: th.accent, anchor: "middle" });
    }
    c.add('<g class="flip ' + c.d(150 + i * 110) + '"><rect x="' + x + '" y="' + y + '" width="' + tw + '" height="' + thh + '" rx="12" fill="' + th.tile + '" stroke="' + th.border + '" stroke-width="1.2"/>' + logo +
      c.text(x + tw / 2, y + 84, it.name, { size: 12.5, weight: 700, anchor: "middle" }) + "</g>");
  });
  return c.svg("Stack: " + items.map((i) => i.name).join(", "));
}

async function stats(mode) {
  const c = new Card("stats", 630, 380, mode, 12);
  c.usesData = true;
  const th = c.th, S = data.stats;
  c.add(c.title("stats", "git shortlog --all"));
  const towers = [["commits", S.commits], ["PRs", S.prs], ["issues", S.issues], ["stars", S.stars], ["repos", S.repos]];
  const B = 13, G = 3, W = 4, base = 318, slot = 110, x00 = 40;
  towers.forEach(([label, v], i) => {
    const h = v <= 0 ? 0 : Math.min(12, Math.max(1, Math.round(Math.log10(v + 1) * 4)));
    const tx = x00 + i * slot + (slot - (W * (B + G) - G)) / 2;
    let s = "";
    for (let r = 0; r < Math.max(h, 1); r++) for (let k = 0; k < W; k++) {
      const X = tx + k * (B + G), Y = base - (r + 1) * (B + G) + G;
      if (h === 0) { s += '<rect x="' + X + '" y="' + Y + '" width="' + B + '" height="' + B + '" rx="2.5" fill="' + th.sq[0] + '"/>'; continue; }
      const lvl = r === h - 1 ? 4 : r >= h - 3 ? 3 : r >= h - 6 ? 2 : 1;
      s += '<rect x="' + X + '" y="' + Y + '" width="' + B + '" height="' + B + '" rx="2.5" fill="' + th.sq[lvl] + '" class="drop ' + c.d(200 + i * 160 + r * 70 + k * 18) + '"/>';
    }
    const topY = base - Math.max(h, 1) * (B + G) - 12;
    s += c.text(tx + (W * (B + G) - G) / 2, topY, fmt(v), { size: 22, weight: 700, anchor: "middle", cls: "rise " + c.d(300 + i * 160 + h * 70) });
    s += c.text(tx + (W * (B + G) - G) / 2, base + 26, label, { size: 13, fill: th.sub, anchor: "middle" });
    c.add(s);
  });
  c.add('<line x1="40" y1="' + (base + 4) + '" x2="590" y2="' + (base + 4) + '" stroke="' + th.border + '" stroke-width="1.5"/>');
  return c.svg("GitHub stats: " + towers.map(([l, v]) => v + " " + l).join(", "));
}

async function languages(mode) {
  const c = new Card("languages", 630, 380, mode, 12);
  c.usesData = true;
  const th = c.th;
  // Fixed two segments, whatever the API returns: Python (its real share of public code) and AI (everything else).
  c.add(c.title("languages", "Python & AI"));
  const entries = Object.entries(data.languages);
  const total = entries.reduce((s, e) => s + e[1].size, 0) || 1;
  const py = (data.languages.Python ? data.languages.Python.size : 0) / total;
  const pyCount = Math.max(0, Math.min(100, Math.round(py * 100)));
  const list = [
    { name: "Python", count: pyCount, pct: py * 100, color: th.lang[0] },
    { name: "AI", count: 100 - pyCount, pct: null, color: th.lang[3] },
  ];
  const P = 25, S = 21, gx = 40, gy = 66;
  let idx = 0, s = "";
  list.forEach((seg) => { for (let k = 0; k < seg.count; k++, idx++) {
    const x = idx % 10, y = Math.floor(idx / 10);
    s += '<rect x="' + (gx + x * P) + '" y="' + (gy + y * P) + '" width="' + S + '" height="' + S + '" rx="4" fill="' + seg.color + '" class="pop ' + c.d(150 + idx * 22) + '"/>';
  } });
  c.add(s);
  list.forEach((seg, li) => {
    const y = 150 + li * 84, dl = 400 + li * 400;
    let g = '<rect x="322" y="' + (y - 20) + '" width="22" height="22" rx="5" fill="' + seg.color + '"/>' + c.text(358, y, seg.name, { size: 24, weight: 700 });
    if (seg.pct !== null) g += c.text(358, y + 28, (seg.pct < 0.1 ? "<0.1" : seg.pct.toFixed(1)) + "% of public code", { size: 13, fill: th.sub });
    else g += c.text(358, y + 28, "AI tools & projects", { size: 13, fill: th.sub });
    c.add('<g class="fade ' + c.d(dl) + '">' + g + "</g>");
  });
  return c.svg("Languages: Python" + (py > 0 ? " " + (py * 100).toFixed(1) + "% of public code" : "") + " and AI");
}

function streaks(days) {
  let longest = { len: 0, start: null, end: null }, cur = 0, cs = null;
  for (const d of days) {
    if (d.count > 0) { if (!cur) cs = d.date; cur++; if (cur > longest.len) longest = { len: cur, start: cs, end: d.date }; } else cur = 0;
  }
  // current streak: ending today, or yesterday if today has nothing yet
  let i = days.length - 1, current = { len: 0, start: null, end: null };
  if (i >= 0 && days[i].count === 0) i--;
  if (i >= 0 && days[i].count > 0) { const end = days[i].date; let n = 0; while (i >= 0 && days[i].count > 0) { n++; i--; } current = { len: n, start: days[i + 1].date, end }; }
  return { longest, current };
}

async function streak(mode) {
  const c = new Card("streak", 1280, 290, mode, 13);
  c.usesData = true;
  const th = c.th, weeks = data.calendar.weeks;
  const days = weeks.flat();
  const { longest, current } = streaks(days);
  c.add(c.title("streak", "git log --since=\"1 year ago\""));
  const P = 15, S = 12, gx = 40, gy = 92;
  const inLong = new Set();
  if (longest.len) { let on = false; for (const d of days) { if (d.date === longest.start) on = true; if (on) inLong.add(d.date); if (d.date === longest.end) break; } }
  let s = "", hl = "", lastMonth = -1, j = 0;
  const per = Math.min(70, 1800 / Math.max(1, longest.len));
  weeks.forEach((w, wi) => {
    const m = new Date(w[0].date + "T00:00:00Z").getUTCMonth();
    if (m !== lastMonth && wi < weeks.length - 2) { s += c.text(gx + wi * P, gy - 10, MONTHS[m], { size: 11, fill: th.sub }); lastMonth = m; }
    w.forEach((d) => {
      const X = gx + wi * P, Y = gy + d.weekday * P;
      s += '<rect x="' + X + '" y="' + Y + '" width="' + S + '" height="' + S + '" rx="2.5" fill="' + th.sq[0] + '"/>';
      if (d.level > 0) s += '<rect x="' + X + '" y="' + Y + '" width="' + S + '" height="' + S + '" rx="2.5" fill="' + th.sq[d.level] + '" class="pop ' + c.d(100 + wi * 22 + d.weekday * 8) + '"/>';
      if (inLong.has(d.date)) { hl += '<rect x="' + (X - 1) + '" y="' + (Y - 1) + '" width="' + (S + 2) + '" height="' + (S + 2) + '" rx="3" fill="' + th.sq[4] + '" stroke="' + th.glow + '" stroke-width="1.6" class="glow ' + c.d(1700 + j * per) + '"/>'; j++; }
    });
  });
  c.add(s + hl);
  const gw = weeks.length * P;
  const lx = gx, ly = gy + 7 * P + 22;
  let lg = c.text(lx, ly + 10, "Less", { size: 11.5, fill: th.sub });
  th.sq.forEach((col, i) => (lg += '<rect x="' + (lx + 40 + i * 15) + '" y="' + ly + '" width="11" height="11" rx="2.5" fill="' + col + '"/>'));
  lg += c.text(lx + 40 + 5 * 15 + 6, ly + 10, "More", { size: 11.5, fill: th.sub });
  if (longest.len) lg += '<rect x="' + (lx + 210) + '" y="' + (ly - 1) + '" width="13" height="13" rx="3" fill="' + th.sq[4] + '" stroke="' + th.glow + '" stroke-width="1.6"/>' + c.text(lx + 230, ly + 10, "longest streak", { size: 11.5, fill: th.sub });
  c.add('<g class="fade ' + c.d(600) + '">' + lg + "</g>");
  // side panel
  const sx = gx + gw + 40;
  c.add('<line x1="' + (sx - 20) + '" y1="70" x2="' + (sx - 20) + '" y2="250" stroke="' + th.border + '" stroke-width="1.5"/>');
  const range = (st) => (st.len ? fdate(st.start) + (st.start !== st.end ? " - " + fdate(st.end) : "") : "no streak yet");
  const blocks = [
    [fmt(data.calendar.total), "contributions", "in the last year"],
    [current.len + (current.len === 1 ? " day" : " days"), "current streak", range(current)],
    [longest.len + (longest.len === 1 ? " day" : " days"), "longest streak", range(longest)],
  ];
  blocks.forEach(([v, l, sub], i) => {
    const y = 96 + i * 62;
    c.add('<g class="fade ' + c.d(400 + i * 250) + '">' + c.text(sx, y, v, { size: 24, weight: 700, fill: i === 2 ? th.accent : th.text }) +
      c.text(sx, y + 20, l + "  ·  " + sub, { size: 12, fill: th.sub }) + "</g>");
  });
  return c.svg(data.calendar.total + " contributions in the last year. Current streak " + current.len + " days, longest streak " + longest.len + " days.");
}

async function projectsHead(mode) {
  const c = new Card("projects", 1280, 80, mode, 12);
  const th = c.th, rand = rng(11);
  c.add(c.title("projects", "ls ~/projects --sort=best", 47));
  let s = "";
  for (let i = 0; i < 24; i++) s += '<rect x="' + (1240 - 24 * 16 + i * 16 + 4) + '" y="34" width="12" height="12" rx="2.5" fill="' + th.sq[1 + Math.floor(rand() * 4)] + '" class="pop ' + c.d(200 + i * 45) + '"/>';
  c.add(s);
  return c.svg("Projects");
}

function wrap(str, max) {
  const out = [""];
  for (const w of str.split(/\s+/)) { if ((out[out.length - 1] + " " + w).trim().length > max) out.push(w); else out[out.length - 1] = (out[out.length - 1] + " " + w).trim(); }
  return out;
}

async function project(mode, p, i) {
  const c = new Card("project-" + (i + 1), 630, 200, mode, 12);
  const th = c.th, rand = rng(100 + i);
  // repo glyph made of squares
  let g = "";
  for (let k = 0; k < 9; k++) g += '<rect x="' + (40 + (k % 3) * 9) + '" y="' + (34 + Math.floor(k / 3) * 9) + '" width="7" height="7" rx="1.5" fill="' + th.sq[k === 4 ? 4 : 2 + (k % 2)] + '" class="pop ' + c.d(100 + k * 50) + '"/>';
  c.add(g);
  c.add(c.text(82, 55, p.repo, { size: 21, weight: 700, cls: "fade " + c.d(300) }));
  c.add(c.text(590, 55, "↗", { size: 20, fill: th.accent, anchor: "end", cls: "fade " + c.d(500) }));
  const lines = wrap(p.description, 58).slice(0, 2);
  lines.forEach((ln, k) => c.add(c.text(40, 96 + k * 23, ln, { size: 14.5, fill: th.sub, cls: "fade " + c.d(500 + k * 150) })));
  // language + tags
  let x = 40, y = 160;
  let s = '<rect x="' + x + '" y="' + (y - 11) + '" width="12" height="12" rx="3" fill="' + th.accent + '"/>' + c.text(x + 20, y, p.language, { size: 13, weight: 700 });
  x += 20 + p.language.length * 7.8 + 22;
  for (const t of p.tags || []) {
    const w = t.length * 7.2 + 22;
    s += '<rect x="' + x + '" y="' + (y - 16) + '" width="' + w + '" height="23" rx="11.5" fill="' + th.tile + '" stroke="' + th.border + '"/>' + c.text(x + w / 2, y, t, { size: 12, fill: th.sub, anchor: "middle" });
    x += w + 8;
  }
  c.add('<g class="rise ' + c.d(800) + '">' + s + "</g>");
  // corner squares
  let q = "";
  for (let k = 0; k < 12; k++) { const cx = 590 - 4 * 13 + (k % 4) * 13 + 4, cy = 140 + Math.floor(k / 4) * 13; const lv = Math.floor(rand() * 5); q += '<rect x="' + cx + '" y="' + cy + '" width="10" height="10" rx="2" fill="' + th.sq[lv] + '" class="pop ' + c.d(900 + k * 60) + '"/>'; }
  c.add(q);
  return c.svg(p.repo + ": " + p.description);
}

function linkIcon(c, slug, x, y, size) {
  const th = c.th, icon = iconBySlug[slug];
  if (icon) {
    let col = "#" + icon.hex;
    if (contrast(col, th.card) < 2.2) col = th.text;
    return '<g transform="translate(' + x + " " + y + ") scale(" + size / 24 + ')"><path d="' + icon.path + '" fill="' + col + '"/></g>';
  }
  if (slug === "linkedin") return '<rect x="' + x + '" y="' + y + '" width="' + size + '" height="' + size + '" rx="5" fill="#0A66C2"/>' + c.text(x + size / 2, y + size * 0.74, "in", { size: size * 0.62, weight: 700, fill: "#FFFFFF", anchor: "middle" });
  if (slug === "email" || slug === "mail") return '<rect x="' + x + '" y="' + (y + 4) + '" width="' + size + '" height="' + (size - 8) + '" rx="3" fill="none" stroke="' + th.accent + '" stroke-width="2.2"/><path d="M' + x + " " + (y + 5) + " L" + (x + size / 2) + " " + (y + size / 2 + 1) + " L" + (x + size) + " " + (y + 5) + '" fill="none" stroke="' + th.accent + '" stroke-width="2.2"/>';
  return '<rect x="' + x + '" y="' + y + '" width="' + size + '" height="' + size + '" rx="6" fill="none" stroke="' + th.accent + '" stroke-width="2.2"/>';
}

async function link(mode, l, i) {
  const c = new Card("link-" + l.label.toLowerCase(), 300, 84, mode, 12);
  const th = c.th;
  c.add('<g class="pop ' + c.d(150 + i * 150) + '">' + linkIcon(c, l.icon, 24, 28, 28) + "</g>");
  c.add(c.text(68, 39, l.label, { size: 16, weight: 700, cls: "fade " + c.d(300 + i * 150) }));
  c.add(c.text(68, 60, l.handle || "", { size: 12, fill: th.sub, cls: "fade " + c.d(400 + i * 150) }));
  let q = "";
  for (let k = 0; k < 3; k++) q += '<rect x="' + (238 + k * 13) + '" y="36" width="10" height="10" rx="2" fill="' + th.sq[2 + k] + '" class="pop ' + c.d(600 + i * 150 + k * 90) + '"/>';
  c.add(q);
  return c.svg(l.label + ": " + (l.handle || l.url));
}

async function footer(mode) {
  const c = new Card("footer", 1280, 170, mode, 12);
  const th = c.th;
  const cmd = "git push origin main";
  c.typeSteps = cmd.length; c.typeDur = cmd.length * 0.06;
  c.add('<defs><clipPath id="tp"><rect x="62" y="30" width="' + (cmd.length * 9.6 + 16) + '" height="30" class="type ' + c.d(200) + '"/></clipPath></defs>');
  c.add(c.text(40, 52, "$", { size: 16, weight: 700, fill: th.accent }));
  c.add('<g clip-path="url(#tp)">' + c.text(62, 52, cmd, { size: 16, weight: 700 }) + "</g>");
  c.add(c.text(40, 90, "Writing objects:", { size: 14, fill: th.sub, cls: "fade " + c.d(1500) }));
  let s = "";
  const n = 40;
  for (let k = 0; k < n; k++) s += '<rect x="' + (200 + k * 18) + '" y="78" width="14" height="14" rx="3" fill="' + th.sq[k < n - 1 ? 3 : 4] + '" class="pop ' + c.d(1600 + k * 45) + '"/>';
  c.add(s);
  c.add(c.text(200 + n * 18 + 10, 90, "100%", { size: 14, weight: 700, fill: th.accent, cls: "fade " + c.d(1600 + n * 45) }));
  c.add(c.text(40, 128, "Everything up-to-date", { size: 16, weight: 700, fill: th.text, cls: "rise " + c.d(1800 + n * 45 + 200) }));
  return c.svg("git push origin main: Everything up-to-date");
}

// ---------- write ----------
await fs.mkdir(OUT, { recursive: true });
for (const f of await fs.readdir(OUT)) if (f.endsWith(".svg")) await fs.unlink(path.join(OUT, f));
const grid = await photoGrid();
const cards = [];
async function emit(name, fn, alt) {
  for (const mode of ["dark", "light"]) await fs.writeFile(path.join(OUT, name + "-" + mode + ".svg"), await fn(mode));
  cards.push(name);
}
await emit("header", (m) => header(m, grid));
await emit("about", about);
await emit("stack", stack);
await emit("stats", stats);
await emit("languages", languages);
await emit("streak", streak);
await emit("projects", projectsHead);
for (const [i, p] of cfg.projects.entries()) await emit("project-" + (i + 1), (m) => project(m, p, i));
for (const [i, l] of cfg.links.entries()) await emit("link-" + l.label.toLowerCase(), (m) => link(m, l, i));
await emit("footer", footer);

// ---------- README (only the block between the markers is generated) ----------
const pic = (name, alt, width) =>
  '<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/' + name + '-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/' + name + '-light.svg"><img alt="' + esc(alt) + '" src="profile/cards/' + name + '-dark.svg" width="' + width + '"></picture>';
const block = [
  "<!-- profile-cards:start -->",
  '<p align="center">',
  "  " + pic("header", cfg.name + ", " + cfg.role, "100%"),
  "  " + pic("about", "About " + cfg.name, "100%"),
  "  " + pic("stack", "Tech stack", "100%"),
  "  " + pic("stats", "GitHub stats", "49%") + "\n  " + pic("languages", "Top languages", "49%"),
  "  " + pic("streak", "Contribution streak", "100%"),
  "  " + pic("projects", "Projects", "100%"),
  ...cfg.projects.map((p, i) => '  <a href="' + esc(p.url) + '">' + pic("project-" + (i + 1), p.repo + ": " + p.description, "49%") + "</a>"),
  "</p>",
  '<p align="center">',
  ...cfg.links.map((l) => '  <a href="' + esc(l.url) + '">' + pic("link-" + l.label.toLowerCase(), l.label, "23%") + "</a>"),
  "</p>",
  '<p align="center">',
  "  " + pic("footer", "git push origin main: Everything up-to-date", "100%"),
  "</p>",
  "<!-- profile-cards:end -->",
].join("\n");
const readmePath = path.join(ROOT, "README.md");
let readme = "";
try { readme = await fs.readFile(readmePath, "utf8"); } catch {}
const re = /<!-- profile-cards:start -->[\s\S]*?<!-- profile-cards:end -->/;
if (re.test(readme)) readme = readme.replace(re, block);
else readme = block + "\n" + (readme ? "\n" + readme : "");
await fs.writeFile(readmePath, readme);
console.log("Rendered " + cards.length * 2 + " cards" + (SAMPLE ? " (sample data)" : "") + ".");

function sampleData() {
  const r = rng(42), weeks = [];
  const start = new Date(); start.setUTCDate(start.getUTCDate() - 364 - start.getUTCDay());
  for (let w = 0; w < 53; w++) { const wk = []; for (let d = 0; d < 7; d++) { const dt = new Date(start); dt.setUTCDate(start.getUTCDate() + w * 7 + d); if (dt > new Date()) break; const n = r() < 0.4 ? 0 : Math.floor(r() * 9); wk.push({ date: dt.toISOString().slice(0, 10), count: n, level: n === 0 ? 0 : Math.min(4, 1 + Math.floor(n / 2.5)), weekday: d }); } if (wk.length) weeks.push(wk); }
  return { stats: { commits: 420, prs: 64, issues: 12, stars: 9, repos: 20 }, languages: { Python: { size: 50 }, JavaScript: { size: 25 }, TypeScript: { size: 12 }, HTML: { size: 8 }, CSS: { size: 5 } }, calendar: { total: weeks.flat().reduce((s, d) => s + d.count, 0), weeks } };
}
