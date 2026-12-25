import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const configPath = path.join(__dirname, 'config.json');
const dataPath = path.join(__dirname, 'data', 'github.json');
const cardsDir = path.join(__dirname, 'cards');
const fontRegularPath = path.join(__dirname, 'fonts', 'JetBrainsMono-Regular.ttf');
const fontBoldPath = path.join(__dirname, 'fonts', 'JetBrainsMono-Bold.ttf');

const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
const regularFontBuf = await fs.readFile(fontRegularPath);
const boldFontBuf = await fs.readFile(fontBoldPath);

// Load fetched GitHub data, or fallback to clearly marked Sample data
let data;
try {
  const raw = (await fs.readFile(dataPath, 'utf8')).replace(/^\uFEFF/, '');
  data = JSON.parse(raw);
  data.isSample = false;
} catch {
  data = buildSampleData();
}

await fs.mkdir(cardsDir, { recursive: true });

// Precompute 40x40 portrait matrix using sharp
const portraitGrid = await buildPortraitGrid(path.join(rootDir, config.photo));

// Precompute streaks from calendar days
const streakInfo = computeStreaks(data.days || []);

// Helper: Escape XML
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Helper: Short deterministic git hash
function shortHash(text) {
  return crypto.createHash('sha1').update(String(text)).digest('hex').slice(0, 7);
}

// Helper: Subset JetBrains Mono to ONLY the unique characters this card uses
async function embedSubsetFont(text, isBold = false) {
  const uniqueChars = [...new Set(`${text}0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz .-_:/*#@()[]{}<>+%,!?'"→&`)].join('');
  const usedOnly = [...new Set(String(text) + ' ')].join('');
  const src = isBold ? boldFontBuf : regularFontBuf;
  const subset = await subsetFont(src, usedOnly || uniqueChars, { targetFormat: 'woff2' });
  return subset.toString('base64');
}

// Helper: Wrap SVG with embedded subsetted JetBrains Mono + reduced-motion guard
async function wrapSvg({ width, height, textUsed, styles, body, title }) {
  const regB64 = await embedSubsetFont(textUsed, false);
  const boldB64 = await embedSubsetFont(textUsed, true);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(title)}">
  <title>${esc(title)}</title>
  <style>
    @font-face {
      font-family: 'JBMono';
      src: url('data:font/woff2;base64,${regB64}') format('woff2');
      font-weight: 400;
      font-style: normal;
    }
    @font-face {
      font-family: 'JBMono';
      src: url('data:font/woff2;base64,${boldB64}') format('woff2');
      font-weight: 700;
      font-style: normal;
    }
    text {
      font-family: 'JBMono', monospace;
    }
    ${styles}
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
        opacity: 1 !important;
      }
      .anim-hide-reduced {
        opacity: 0 !important;
      }
    }
  </style>
  ${body}
</svg>
`;
}

// Helper: Fallback simple line icons when simple-icons doesn't include a slug
const FALLBACK_ICONS = {
  linkedin: {
    path: 'M4 4h16v16H4V4zm4.5 6.5v6M8.5 8v.01M12 16.5v-4a2 2 0 0 1 4 0v4M12 10.5v6',
    stroke: true,
  },
  instagram: {
    path: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4zm5 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm5.2-1.2h.01',
    stroke: true,
  },
  email: {
    path: 'M3 6h18v12H3V6zm0 0 9 7 9-7',
    stroke: true,
  },
  default: {
    path: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zm0 9l8-4.5M12 12v9M12 12L4 7.5',
    stroke: true,
  },
};

function getSimpleIconPath(slug) {
  if (!slug) return FALLBACK_ICONS.default;
  const key = 'si' + slug.charAt(0).toUpperCase() + slug.slice(1).toLowerCase();
  const found = simpleIcons[key];
  if (found?.path) {
    return { path: found.path, stroke: false };
  }
  return FALLBACK_ICONS[slug.toLowerCase()] || FALLBACK_ICONS.default;
}

function renderIconSvg(slug, x, y, size, color) {
  const icon = getSimpleIconPath(slug);
  const scale = size / 24;
  if (icon.stroke) {
    return `<g transform="translate(${x}, ${y}) scale(${scale.toFixed(4)})"><path d="${icon.path}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  }
  return `<g transform="translate(${x}, ${y}) scale(${scale.toFixed(4)})"><path d="${icon.path}" fill="${color}"/></g>`;
}

// 5x7 Pixel Font for the Header Name
const PIXEL_FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  ' ': ['000', '000', '000', '000', '000', '000', '000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['000', '000', '000', '000', '000', '010', '010'],
};

function buildTextBitmap(text) {
  const words = text.toUpperCase().trim().split(/\s+/);
  // If more than 9 chars, split into 2 lines for bold readability in 1280x420 header
  const lines = text.trim().length > 10 && words.length >= 2
    ? [words[0], words.slice(1).join(' ')]
    : [text.toUpperCase()];

  const rowGrids = lines.map((line) => {
    const rows = Array.from({ length: 7 }, () => '');
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      const glyph = PIXEL_FONT_5X7[ch] || PIXEL_FONT_5X7[' '];
      for (let r = 0; r < 7; r++) {
        rows[r] += glyph[r] + (c < line.length - 1 ? '0' : '');
      }
    }
    return rows;
  });

  const maxW = Math.max(...rowGrids.map((g) => g[0].length));
  const combined = [];
  for (let li = 0; li < rowGrids.length; li++) {
    const g = rowGrids[li];
    const padLeft = Math.floor((maxW - g[0].length) / 2);
    for (let r = 0; r < 7; r++) {
      combined.push('0'.repeat(padLeft) + g[r] + '0'.repeat(maxW - g[0].length - padLeft));
    }
    if (li < rowGrids.length - 1) {
      combined.push('0'.repeat(maxW));
      combined.push('0'.repeat(maxW));
    }
  }
  return combined;
}

// Portrait builder (40x40 rounded squares, 7 shades, plain bg detected as empty)
async function buildPortraitGrid(photoFile) {
  const size = 40;
  try {
    const { data: raw, info } = await sharp(photoFile)
      .resize(size, size, { fit: 'cover', position: 'attention' })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const pixels = new Uint8Array(raw.buffer, raw.byteOffset, info.width * info.height);
    // Estimate plain background luminance from corners
    const corners = [
      pixels[0], pixels[1], pixels[size - 1], pixels[size - 2],
      pixels[size * (size - 1)], pixels[size * size - 1],
    ];
    const bgLum = corners.reduce((a, b) => a + b, 0) / corners.length;

    const isDarkBg = bgLum < 60;
    const grid = [];
    for (let y = 0; y < size; y++) {
      const row = [];
      for (let x = 0; x < size; x++) {
        const lum = pixels[y * size + x];
        // Near-circular soft crop + plain background removal
        const dx = (x - (size - 1) / 2) / (size / 2);
        const dy = (y - (size - 1) / 2) / (size / 2);
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 1.08 || Math.abs(lum - bgLum) < 16) {
          row.push(0); // empty background square
        } else {
          // For dark-bg emblems, brighter pixels map to higher accent intensity (1..6)
          // For light-bg photos, darker pixels map to higher intensity (1..6)
          const normalized = isDarkBg ? (lum / 255) : ((255 - lum) / 255);
          const level = Math.max(1, Math.min(6, Math.ceil(normalized * 6)));
          row.push(level);
        }
      }
      grid.push(row);
    }
    return grid;
  } catch {
    // Graceful geometric monogram fallback if photo missing
    return Array.from({ length: size }, (_, y) =>
      Array.from({ length: size }, (_, x) => {
        const dx = (x - 19.5) / 18;
        const dy = (y - 19.5) / 18;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > 1) return 0;
        if (d > 0.85) return 5;
        return Math.max(1, Math.min(6, Math.round((1 - d) * 6)));
      }),
    );
  }
}

function computeStreaks(days) {
  let longest = { count: 0, start: '', end: '' };
  let curLen = 0;
  let curStart = '';
  const longestSet = new Set();
  const longestList = [];

  for (const d of days) {
    if ((d.contributionCount || 0) > 0) {
      if (curLen === 0) curStart = d.date;
      curLen++;
      if (curLen > longest.count) {
        longest = { count: curLen, start: curStart, end: d.date };
      }
    } else {
      curLen = 0;
      curStart = '';
    }
  }

  if (longest.count > 0) {
    let inRun = false;
    for (const d of days) {
      if (d.date === longest.start) inRun = true;
      if (inRun) {
        longestSet.add(d.date);
        longestList.push(d.date);
      }
      if (d.date === longest.end) inRun = false;
    }
  }

  // Current streak (count backwards from today or yesterday)
  let current = { count: 0, start: '', end: '' };
  for (let i = days.length - 1; i >= 0; i--) {
    const d = days[i];
    if ((d.contributionCount || 0) > 0) {
      if (current.count === 0) current.end = d.date;
      current.count++;
      current.start = d.date;
    } else if (i === days.length - 1) {
      // Today might have 0 commits so far; check yesterday
      continue;
    } else {
      break;
    }
  }

  return { longest, current, longestSet, longestList };
}

function buildSampleData() {
  const days = [];
  const today = new Date();
  for (let i = 364; i >= 0; i--) {
    const dt = new Date(today);
    dt.setDate(dt.getDate() - i);
    const iso = dt.toISOString().slice(0, 10);
    const wave = Math.sin(i * 0.25) + Math.cos(i * 0.09);
    const count = wave > 0.35 ? Math.max(1, Math.round(wave * 5)) : 0;
    const level =
      count === 0 ? 'NONE' :
      count <= 2 ? 'FIRST_QUARTILE' :
      count <= 4 ? 'SECOND_QUARTILE' :
      count <= 7 ? 'THIRD_QUARTILE' : 'FOURTH_QUARTILE';
    days.push({ date: iso, contributionCount: count, contributionLevel: level });
  }
  const total = days.reduce((s, d) => s + d.contributionCount, 0);
  return {
    isSample: true,
    login: config.username,
    followers: 3,
    stats: { commits: total, prs: 14, issues: 8, stars: 12, repos: 18 },
    languages: [
      { name: 'TypeScript', size: 42000, color: '#3178C6' },
      { name: 'Dart', size: 28000, color: '#0175C2' },
      { name: 'JavaScript', size: 16000, color: '#F7DF1E' },
      { name: 'Kotlin', size: 7000, color: '#A97BFF' },
      { name: 'Swift', size: 4000, color: '#F05138' },
      { name: 'HTML', size: 3000, color: '#E34C26' },
    ],
    totalContributions: total,
    days,
  };
}

function sampleBadge(mode, x, y) {
  if (!data.isSample) return '';
  const t = config.theme[mode];
  return `<g transform="translate(${x}, ${y})">
    <rect width="92" height="22" rx="6" fill="${t.squares[0]}" stroke="${t.border}" stroke-width="1"/>
    <text x="46" y="15" text-anchor="middle" font-size="10" font-weight="700" fill="${t.secondary}">Sample data</text>
  </g>`;
}

// =============================================================================
// 1. HEADER CARD (1280 x 420)
// =============================================================================
async function renderHeaderCard(mode) {
  const t = config.theme[mode];
  const W = 1280;
  const H = 420;
  const shades = t.portraitShades; // 7 shades (index 0 = empty bg)
  const sq = t.squares;

  // Left: 40x40 portrait
  const cell = 7;
  const gap = 1.5;
  const pSize = 40 * (cell + gap);
  const px0 = 42;
  const py0 = Math.round((H - pSize) / 2);

  let portraitRects = '';
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const rawLevel = portraitGrid[y][x];
      // Flip shades between light and dark so it always reads clearly as a face
      const level = rawLevel === 0 ? 0 : (mode === 'dark' ? rawLevel : 7 - rawLevel);
      const color = rawLevel === 0 ? sq[0] : shades[Math.max(1, Math.min(6, level))];
      const rx = (px0 + x * (cell + gap)).toFixed(1);
      const ry = (py0 + y * (cell + gap)).toFixed(1);
      const delay = ((x + y) * 0.015).toFixed(2);
      const cls = rawLevel === 0 ? 'p-bg' : 'p-sq';
      portraitRects += `<rect class="${cls}" style="animation-delay:${delay}s" x="${rx}" y="${ry}" width="${cell}" height="${cell}" rx="2" fill="${color}"/>`;
    }
  }

  // Right: Name in 5x7 pixel font on a grid of squares
  const bitmap = buildTextBitmap(config.displayName);
  const cols = bitmap[0].length;
  const rows = bitmap.length;
  const rightAreaX = 432;
  const rightAreaW = W - rightAreaX - 42;
  const nStep = Math.floor(Math.min(rightAreaW / cols, 210 / rows));
  const nCell = Math.max(4, nStep - 3);
  const gridW = cols * nStep;
  const gridH = rows * nStep;
  const nx0 = rightAreaX + Math.floor((rightAreaW - gridW) / 2);
  const ny0 = 76 + Math.floor((210 - gridH) / 2);

  let nameRects = '';
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const isLit = bitmap[r][c] === '1';
      const x = nx0 + c * nStep;
      const y = ny0 + r * nStep;
      const delay = (c * 0.03 + r * 0.012).toFixed(3);
      if (isLit) {
        nameRects += `<rect class="n-lit" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${nCell}" height="${nCell}" rx="3" fill="${mode === 'dark' ? '#FF5A5E' : '#E1141A'}"/>`;
      } else {
        const randLvl = ((c * 17 + r * 31) % 3 === 0) ? 1 : 0;
        nameRects += `<rect class="n-bg" x="${x}" y="${y}" width="${nCell}" height="${nCell}" rx="3" fill="${sq[randLvl]}" opacity="${randLvl ? 0.45 : 0.65}"/>`;
      }
    }
  }

  const textUsed = `${config.displayName}${config.role}${config.location}@${config.username} •`;
  const styles = `
    .p-sq {
      transform-box: fill-box;
      transform-origin: center;
      animation: popCycle 12s cubic-bezier(.22,1,.36,1) infinite;
    }
    .n-lit {
      transform-box: fill-box;
      transform-origin: center;
      animation: nameLight 12s ease-in-out infinite;
    }
    .sweep {
      animation: lightSweep 12s ease-in-out infinite;
    }
    @keyframes popCycle {
      0%, 100% { opacity: 1; transform: scale(1); }
      4% { opacity: 0.12; transform: scale(0.5); }
      14%, 86% { opacity: 1; transform: scale(1); }
      94% { opacity: 0.12; transform: scale(0.5); }
    }
    @keyframes nameLight {
      0%, 100% { fill: ${mode === 'dark' ? '#FF5A5E' : '#E1141A'}; opacity: 1; }
      5% { fill: ${sq[1]}; opacity: 0.35; }
      16%, 84% { fill: ${mode === 'dark' ? '#FF5A5E' : '#E1141A'}; opacity: 1; }
      93% { fill: ${sq[1]}; opacity: 0.35; }
    }
    @keyframes lightSweep {
      0%, 24% { transform: translateX(-320px); opacity: 0; }
      30% { opacity: 0.5; }
      48% { transform: translateX(${gridW + 320}px); opacity: 0.45; }
      54%, 100% { transform: translateX(${gridW + 320}px); opacity: 0; }
    }
  `;

  const body = `
    <defs>
      <clipPath id="nameClip">
        <rect x="${nx0}" y="${ny0}" width="${gridW}" height="${gridH}" rx="4"/>
      </clipPath>
      <linearGradient id="sweepGrad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/>
        <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.55"/>
        <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="18" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>
    <rect x="${px0 - 12}" y="${py0 - 12}" width="${pSize + 24}" height="${pSize + 24}" rx="14" fill="none" stroke="${t.border}" stroke-width="1"/>
    ${portraitRects}
    ${nameRects}
    <g clip-path="url(#nameClip)" class="anim-hide-reduced">
      <rect class="sweep" x="${nx0}" y="${ny0}" width="180" height="${gridH}" fill="url(#sweepGrad)"/>
    </g>
    <line x1="${rightAreaX}" y1="312" x2="${W - 42}" y2="312" stroke="${t.border}" stroke-width="1"/>
    <text x="${rightAreaX + rightAreaW / 2}" y="344" text-anchor="middle" font-size="18" font-weight="700" fill="${t.text}">${esc(config.role)}</text>
    <text x="${rightAreaX + rightAreaW / 2}" y="372" text-anchor="middle" font-size="14" fill="${t.secondary}">${esc(config.location)}  •  @${esc(config.username)}</text>
  `;

  return wrapSvg({ width: W, height: H, textUsed, styles, body, title: `${config.displayName} — Header` });
}

// =============================================================================
// 2. ABOUT CARD (git log --graph)
// =============================================================================
async function renderAboutCard(mode) {
  const t = config.theme[mode];
  const W = 1280;
  const rows = config.about || [];
  const lineH = 44;
  const H = 82 + rows.length * lineH + 20;
  const textParts = ['$ git log --graph --oneline', '(HEAD -> main)'];

  let entries = '';
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const hash = shortHash(`${r.message}:${r.date}`);
    const y = 98 + i * lineH;
    const isHead = i === 0;
    const delay = (i * 0.28).toFixed(2);
    textParts.push(hash, r.message, r.date);

    entries += `<g class="commit-row" style="animation-delay:${delay}s">
      <rect x="34" y="${y - 11}" width="12" height="12" rx="3" fill="${isHead ? t.squares[3] : t.squares[2]}"/>
      <text x="64" y="${y}" font-size="15" font-weight="700" fill="${t.squares[3]}">${esc(hash)}</text>
      ${isHead ? `<text x="148" y="${y}" font-size="14" font-weight="700" fill="${t.squares[4]}">(HEAD -&gt; main)</text>` : ''}
      <text x="${isHead ? 290 : 148}" y="${y}" font-size="15" fill="${t.text}">${esc(r.message)}</text>
      <text x="${W - 38}" y="${y}" text-anchor="end" font-size="13" fill="${t.secondary}">${esc(r.date)}</text>
    </g>`;
  }

  const branchLen = Math.max(10, (rows.length - 1) * lineH);
  const styles = `
    .branch-line {
      stroke-dasharray: ${branchLen};
      stroke-dashoffset: 0;
      animation: drawBranch 12s ease-in-out infinite;
    }
    .commit-row {
      animation: commitPop 12s ease-out infinite;
    }
    @keyframes drawBranch {
      0%, 100% { stroke-dashoffset: 0; }
      5% { stroke-dashoffset: ${branchLen}; }
      20%, 88% { stroke-dashoffset: 0; }
      96% { stroke-dashoffset: ${branchLen}; }
    }
    @keyframes commitPop {
      0%, 100% { opacity: 1; transform: translateX(0); }
      4% { opacity: 0; transform: translateX(-8px); }
      14%, 88% { opacity: 1; transform: translateX(0); }
      96% { opacity: 0; transform: translateX(-8px); }
    }
  `;

  const body = `
    <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="18" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>
    <rect x="28" y="24" width="12" height="12" rx="3" fill="${t.squares[3]}"/>
    <text x="50" y="35" font-size="15" font-weight="700" fill="${t.text}">$ git log --graph --oneline</text>
    <line x1="28" y1="54" x2="${W - 28}" y2="54" stroke="${t.border}" stroke-width="1"/>
    <line class="branch-line" x1="40" y1="93" x2="40" y2="${93 + branchLen}" stroke="${t.squares[2]}" stroke-width="3" stroke-linecap="round"/>
    ${entries}
  `;

  return wrapSvg({ width: W, height: H, textUsed: textParts.join(' '), styles, body, title: 'About — git log' });
}

// =============================================================================
// 3. STACK CARD (8 square tiles per row, flipping in)
// =============================================================================
async function renderStackCard(mode) {
  const t = config.theme[mode];
  const W = 1280;
  const items = (config.stack || []).slice(0, 16);
  const cols = 8;
  const rows = Math.ceil(items.length / cols);
  const gap = 14;
  const padX = 30;
  const tileW = Math.floor((W - padX * 2 - gap * (cols - 1)) / cols);
  const tileH = 104;
  const H = 76 + rows * tileH + (rows - 1) * gap + 28;
  const textParts = ['Stack & Tools'];

  let tiles = '';
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const r = Math.floor(i / cols);
    const c = i % cols;
    const x = padX + c * (tileW + gap);
    const y = 74 + r * (tileH + gap);
    const delay = ((c * 0.08) + (r * 0.14)).toFixed(2);
    textParts.push(item.name);

    tiles += `<g class="tile" style="animation-delay:${delay}s">
      <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="12" fill="${t.squares[0]}" stroke="${t.border}" stroke-width="1.2"/>
      ${renderIconSvg(item.icon, x + (tileW - 34) / 2, y + 20, 34, mode === 'dark' ? t.squares[4] : t.squares[3])}
      <text x="${x + tileW / 2}" y="${y + 82}" text-anchor="middle" font-size="12" font-weight="700" fill="${t.text}">${esc(item.name)}</text>
    </g>`;
  }

  const styles = `
    .tile {
      transform-box: fill-box;
      transform-origin: center;
      animation: flipIn 12s cubic-bezier(.22,1,.36,1) infinite;
    }
    @keyframes flipIn {
      0%, 100% { opacity: 1; transform: scaleX(1); }
      4% { opacity: 0; transform: scaleX(0.08); }
      15%, 88% { opacity: 1; transform: scaleX(1); }
      95% { opacity: 0; transform: scaleX(0.08); }
    }
  `;

  const body = `
    <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="18" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>
    <rect x="28" y="24" width="12" height="12" rx="3" fill="${t.squares[3]}"/>
    <text x="50" y="35" font-size="15" font-weight="700" fill="${t.text}">Stack &amp; Tools</text>
    ${tiles}
  `;

  return wrapSvg({ width: W, height: H, textUsed: textParts.join(' '), styles, body, title: 'Tech Stack' });
}

// =============================================================================
// 4. STATS CARD (half width 630, stacked block towers with log scale)
// =============================================================================
async function renderStatsCard(mode) {
  const t = config.theme[mode];
  const W = 630;
  const H = 290;
  const s = data.stats;
  const metrics = [
    { label: 'Commits', value: s.commits || 0 },
    { label: 'PRs', value: s.prs || 0 },
    { label: 'Issues', value: s.issues || 0 },
    { label: 'Stars', value: s.stars || 0 },
    { label: 'Repos', value: s.repos || 0 },
  ];
  const maxLog = Math.max(1, ...metrics.map((m) => Math.log10(m.value + 1)));
  const maxBlocks = 10;
  const blockW = 62;
  const blockH = 12;
  const blockGap = 4;
  const baseY = 232;
  const spacing = 108;
  const startX = 68;
  const textParts = ['GitHub Stats', 'Sample data'];

  let towers = '';
  for (let i = 0; i < metrics.length; i++) {
    const m = metrics[i];
    const x = startX + i * spacing;
    const count = m.value <= 0 ? 1 : Math.max(2, Math.round((Math.log10(m.value + 1) / maxLog) * maxBlocks));
    textParts.push(m.label, String(m.value));

    for (let b = 0; b < count; b++) {
      const by = baseY - b * (blockH + blockGap);
      const shadeIdx = Math.min(4, Math.max(1, Math.ceil(((b + 1) / maxBlocks) * 4)));
      const delay = (i * 0.14 + b * 0.05).toFixed(2);
      towers += `<rect class="blk" style="animation-delay:${delay}s" x="${x - blockW / 2}" y="${by}" width="${blockW}" height="${blockH}" rx="3" fill="${t.squares[shadeIdx]}"/>`;
    }

    const topY = baseY - count * (blockH + blockGap) + 2;
    towers += `<text class="num" style="animation-delay:${(i * 0.14 + 0.4).toFixed(2)}s" x="${x}" y="${topY}" text-anchor="middle" font-size="16" font-weight="700" fill="${t.text}">${esc(m.value)}</text>`;
    towers += `<text x="${x}" y="264" text-anchor="middle" font-size="12" fill="${t.secondary}">${esc(m.label)}</text>`;
  }

  const styles = `
    .blk {
      animation: dropIn 12s cubic-bezier(.22,1,.36,1) infinite;
    }
    .num {
      animation: fadeNum 12s ease-out infinite;
    }
    @keyframes dropIn {
      0%, 100% { opacity: 1; transform: translateY(0); }
      4% { opacity: 0; transform: translateY(-22px); }
      15%, 88% { opacity: 1; transform: translateY(0); }
      95% { opacity: 0; transform: translateY(-16px); }
    }
    @keyframes fadeNum {
      0%, 100% { opacity: 1; }
      4% { opacity: 0; }
      18%, 88% { opacity: 1; }
      95% { opacity: 0; }
    }
  `;

  const body = `
    <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="18" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>
    <rect x="24" y="22" width="12" height="12" rx="3" fill="${t.squares[3]}"/>
    <text x="46" y="33" font-size="15" font-weight="700" fill="${t.text}">GitHub Stats</text>
    ${sampleBadge(mode, W - 114, 17)}
    <line x1="24" y1="248" x2="${W - 24}" y2="248" stroke="${t.border}" stroke-width="1"/>
    ${towers}
  `;

  return wrapSvg({ width: W, height: H, textUsed: textParts.join(' '), styles, body, title: 'GitHub Stats' });
}

// =============================================================================
// 5. LANGUAGES CARD (half width 630, 10x10 grid where each square = 1%)
// =============================================================================
async function renderLanguagesCard(mode) {
  const t = config.theme[mode];
  const W = 630;
  const H = 290;
  const langs = (data.languages || []).slice(0, 6);
  const totalSize = Math.max(1, langs.reduce((s, l) => s + (l.size || 0), 0));

  // Allocate exact 100 squares proportionally
  const shares = langs.map((l) => ({
    name: l.name,
    color: l.color || t.squares[3],
    exact: ((l.size || 0) / totalSize) * 100,
    count: Math.floor(((l.size || 0) / totalSize) * 100),
  }));
  let rem = 100 - shares.reduce((s, x) => s + x.count, 0);
  const byFrac = [...shares].sort((a, b) => (b.exact - b.count) - (a.exact - a.count));
  for (let i = 0; i < rem && i < byFrac.length; i++) byFrac[i].count++;

  const flatColors = [];
  for (const sh of shares) {
    for (let k = 0; k < sh.count; k++) flatColors.push(sh.color);
  }

  const cell = 17;
  const gap = 3;
  const gx0 = 28;
  const gy0 = 64;
  let gridRects = '';
  for (let i = 0; i < 100; i++) {
    const r = Math.floor(i / 10);
    const c = i % 10;
    const x = gx0 + c * (cell + gap);
    const y = gy0 + r * (cell + gap);
    const delay = (i * 0.015).toFixed(3);
    gridRects += `<rect class="lang-sq" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="4" fill="${flatColors[i] || t.squares[0]}"/>`;
  }

  const textParts = ['Languages', 'Sample data'];
  let legend = '';
  for (let i = 0; i < shares.length; i++) {
    const sh = shares[i];
    const ly = 78 + i * 32;
    const pct = `${sh.exact.toFixed(1)}%`;
    textParts.push(sh.name, pct);
    legend += `<g>
      <rect x="256" y="${ly - 11}" width="13" height="13" rx="3" fill="${sh.color}"/>
      <text x="278" y="${ly}" font-size="13.5" font-weight="700" fill="${t.text}">${esc(sh.name)}</text>
      <text x="${W - 30}" y="${ly}" text-anchor="end" font-size="13" fill="${t.secondary}">${esc(pct)}</text>
    </g>`;
  }

  const styles = `
    .lang-sq {
      transform-box: fill-box;
      transform-origin: center;
      animation: fillSq 12s ease-out infinite;
    }
    @keyframes fillSq {
      0%, 100% { opacity: 1; transform: scale(1); }
      4% { opacity: 0.1; transform: scale(0.45); }
      18%, 88% { opacity: 1; transform: scale(1); }
      95% { opacity: 0.1; transform: scale(0.45); }
    }
  `;

  const body = `
    <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="18" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>
    <rect x="24" y="22" width="12" height="12" rx="3" fill="${t.squares[3]}"/>
    <text x="46" y="33" font-size="15" font-weight="700" fill="${t.text}">Languages</text>
    ${sampleBadge(mode, W - 114, 17)}
    ${gridRects}
    ${legend}
  `;

  return wrapSvg({ width: W, height: H, textUsed: textParts.join(' '), styles, body, title: 'Languages' });
}

// =============================================================================
// 6. STREAK CARD (1280 wide, full year contribution graph + streak stats)
// =============================================================================
async function renderStreakCard(mode) {
  const t = config.theme[mode];
  const W = 1280;
  const H = 266;
  const days = data.days || [];
  const levelMap = {
    NONE: 0,
    FIRST_QUARTILE: 1,
    SECOND_QUARTILE: 2,
    THIRD_QUARTILE: 3,
    FOURTH_QUARTILE: 4,
  };

  const cell = 13;
  const gap = 3;
  const gx0 = 28;
  const gy0 = 76;

  // Map day dates to index in longest streak for sequential highlight
  const streakOrder = new Map(streakInfo.longestList.map((d, idx) => [d, idx]));
  let squares = '';
  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    const col = Math.floor(i / 7);
    const row = i % 7;
    if (col > 52) break;
    const x = gx0 + col * (cell + gap);
    const y = gy0 + row * (cell + gap);
    const lvl = levelMap[d.contributionLevel] ?? (d.contributionCount > 0 ? 2 : 0);
    const sIdx = streakOrder.get(d.date);
    if (sIdx !== undefined) {
      const delay = (0.2 + sIdx * 0.045).toFixed(3);
      squares += `<rect class="streak-sq" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="3" fill="${t.squares[4]}"/>`;
    } else {
      squares += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="3" fill="${t.squares[lvl]}"/>`;
    }
  }

  const totalStr = String(data.totalContributions || 0);
  const curStr = `${streakInfo.current.count} days`;
  const longStr = `${streakInfo.longest.count} days`;
  const curDates = streakInfo.current.start ? `${streakInfo.current.start} → ${streakInfo.current.end}` : 'No active streak';
  const longDates = streakInfo.longest.start ? `${streakInfo.longest.start} → ${streakInfo.longest.end}` : '—';
  const textParts = [
    'Contribution Streak', 'Total', totalStr, 'Current', curStr, curDates,
    'Longest', longStr, longDates, 'Sample data',
  ];

  const styles = `
    .streak-sq {
      animation: streakGlow 12s ease-in-out infinite;
    }
    @keyframes streakGlow {
      0%, 100% { fill: ${t.squares[4]}; opacity: 1; }
      5% { fill: ${t.squares[1]}; opacity: 0.55; }
      20%, 86% { fill: ${t.squares[4]}; opacity: 1; }
      95% { fill: ${t.squares[1]}; opacity: 0.55; }
    }
  `;

  const sideX = 918;
  const body = `
    <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="18" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>
    <rect x="24" y="22" width="12" height="12" rx="3" fill="${t.squares[3]}"/>
    <text x="46" y="33" font-size="15" font-weight="700" fill="${t.text}">Contribution Streak</text>
    ${sampleBadge(mode, W - 118, 17)}
    ${squares}
    <line x1="${sideX - 24}" y1="62" x2="${sideX - 24}" y2="236" stroke="${t.border}" stroke-width="1"/>
    <text x="${sideX}" y="86" font-size="12" fill="${t.secondary}">Total contributions</text>
    <text x="${sideX}" y="114" font-size="26" font-weight="700" fill="${t.text}">${esc(totalStr)}</text>
    <text x="${sideX}" y="148" font-size="12" fill="${t.secondary}">Current streak</text>
    <text x="${sideX}" y="172" font-size="20" font-weight="700" fill="${t.squares[3]}">${esc(curStr)}</text>
    <text x="${sideX}" y="190" font-size="10.5" fill="${t.secondary}">${esc(curDates)}</text>
    <text x="${sideX}" y="216" font-size="12" fill="${t.secondary}">Longest streak</text>
    <text x="${sideX}" y="238" font-size="20" font-weight="700" fill="${t.squares[4]}">${esc(longStr)}</text>
    <text x="${sideX + 128}" y="236" font-size="10.5" fill="${t.secondary}">${esc(longDates)}</text>
  `;

  return wrapSvg({ width: W, height: H, textUsed: textParts.join(' '), styles, body, title: 'Contribution Streak' });
}

// =============================================================================
// 7. PROJECTS HEADING & 4 HALF-WIDTH PROJECT CARDS
// =============================================================================
async function renderProjectsHeading(mode) {
  const t = config.theme[mode];
  const W = 1280;
  const H = 68;
  const body = `
    <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="16" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>
    <rect x="26" y="28" width="12" height="12" rx="3" fill="${t.squares[3]}"/>
    <text x="48" y="39" font-size="16" font-weight="700" fill="${t.text}">Featured Projects</text>
    <text x="${W - 28}" y="39" text-anchor="end" font-size="12" fill="${t.secondary}">click any card to open repository →</text>
  `;
  return wrapSvg({
    width: W,
    height: H,
    textUsed: 'Featured Projects click any card to open repository →',
    styles: '',
    body,
    title: 'Featured Projects',
  });
}

async function renderProjectCard(project, index, mode) {
  const t = config.theme[mode];
  const W = 630;
  const H = 186;
  const tags = (project.tags || []).slice(0, 3);
  const textParts = [project.name, project.description, project.language, ...tags, '↗'];

  let tagSvg = '';
  let tx = 26;
  for (const tag of tags) {
    const tw = Math.max(58, tag.length * 8.4 + 22);
    tagSvg += `<rect x="${tx}" y="136" width="${tw}" height="24" rx="6" fill="${t.squares[0]}" stroke="${t.border}" stroke-width="1"/>
      <text x="${tx + tw / 2}" y="152" text-anchor="middle" font-size="11" font-weight="700" fill="${t.secondary}">${esc(tag)}</text>`;
    tx += tw + 8;
  }

  // Wrap description if > 56 chars
  const desc = project.description || '';
  const descLines = [];
  let line = '';
  for (const word of desc.split(' ')) {
    if ((line + ' ' + word).trim().length > 52) {
      descLines.push(line.trim());
      line = word;
    } else {
      line = (line + ' ' + word).trim();
    }
  }
  if (line) descLines.push(line);

  const styles = `
    .pcard-dot {
      animation: pulseDot 12s ease-in-out infinite;
      animation-delay: ${(index * 0.25).toFixed(2)}s;
    }
    @keyframes pulseDot {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.45; }
    }
  `;

  const body = `
    <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="18" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>
    <rect x="26" y="28" width="10" height="10" rx="2.5" fill="${t.squares[3]}" class="pcard-dot"/>
    <text x="46" y="38" font-size="18" font-weight="700" fill="${t.text}">${esc(project.name)}</text>
    <text x="${W - 26}" y="38" text-anchor="end" font-size="16" font-weight="700" fill="${t.secondary}">↗</text>
    ${descLines.slice(0, 2).map((dl, li) => `<text x="26" y="${74 + li * 22}" font-size="13.5" fill="${t.secondary}">${esc(dl)}</text>`).join('')}
    ${tagSvg}
    <g transform="translate(${W - 26}, 152)">
      <text x="0" y="0" text-anchor="end" font-size="12" font-weight="700" fill="${t.text}">${esc(project.language)}</text>
      <circle cx="${-(project.language.length * 8 + 10)}" cy="-4" r="5" fill="${project.languageColor || t.squares[3]}"/>
    </g>
  `;

  return wrapSvg({ width: W, height: H, textUsed: textParts.join(' '), styles, body, title: project.name });
}

// =============================================================================
// 8. LINK BUTTON CARD
// =============================================================================
async function renderLinkCard(link, index, mode) {
  const t = config.theme[mode];
  const W = 306;
  const H = 82;
  const textParts = [link.name, link.handle];
  const styles = `
    .lnk-dot {
      animation: lnkPulse 12s ease-in-out infinite;
      animation-delay: ${(index * 0.2).toFixed(2)}s;
    }
    @keyframes lnkPulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.4; }
    }
  `;
  const body = `
    <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="16" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>
    <rect x="20" y="21" width="40" height="40" rx="10" fill="${t.squares[0]}" stroke="${t.border}" stroke-width="1"/>
    ${renderIconSvg(link.icon, 29, 30, 22, mode === 'dark' ? t.squares[4] : t.squares[3])}
    <text x="74" y="38" font-size="15" font-weight="700" fill="${t.text}">${esc(link.name)}</text>
    <text x="74" y="57" font-size="11.5" fill="${t.secondary}">${esc(link.handle)}</text>
    <rect class="lnk-dot" x="${W - 26}" y="36" width="8" height="8" rx="2" fill="${t.squares[3]}"/>
  `;
  return wrapSvg({ width: W, height: H, textUsed: textParts.join(' '), styles, body, title: link.name });
}

// =============================================================================
// 9. FOOTER CARD ("git push origin main" + bar of squares + "Everything up-to-date")
// =============================================================================
async function renderFooterCard(mode) {
  const t = config.theme[mode];
  const W = 1280;
  const H = 94;
  const barCount = 28;
  let bar = '';
  for (let i = 0; i < barCount; i++) {
    const x = 290 + i * 18;
    const delay = (i * 0.055).toFixed(3);
    const fill = t.squares[i > 22 ? 4 : i > 12 ? 3 : 2];
    bar += `<rect x="${x}" y="39" width="13" height="16" rx="3" fill="${t.squares[0]}"/>`;
    bar += `<rect class="bar-sq" style="animation-delay:${delay}s" x="${x}" y="39" width="13" height="16" rx="3" fill="${fill}"/>`;
  }
  const styles = `
    .bar-sq {
      animation: fillBar 12s ease-out infinite;
    }
    .uptodate {
      animation: showDone 12s ease-out infinite;
    }
    @keyframes fillBar {
      0%, 100% { opacity: 1; }
      4% { opacity: 0; }
      18%, 88% { opacity: 1; }
      95% { opacity: 0; }
    }
    @keyframes showDone {
      0%, 100% { opacity: 1; }
      4%, 14% { opacity: 0; }
      22%, 88% { opacity: 1; }
      95% { opacity: 0; }
    }
  `;
  const textUsed = '$ git push origin main Everything up-to-date';
  const body = `
    <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="18" fill="${t.card}" stroke="${t.border}" stroke-width="1.5"/>
    <text x="28" y="52" font-size="15" font-weight="700" fill="${t.text}">$ git push origin main</text>
    ${bar}
    <text class="uptodate" x="${W - 28}" y="52" text-anchor="end" font-size="14" font-weight="700" fill="${t.squares[3]}">Everything up-to-date</text>
  `;
  return wrapSvg({ width: W, height: H, textUsed, styles, body, title: 'git push origin main' });
}

// =============================================================================
// WRITE ALL CARDS (LIGHT + DARK) & README.md
// =============================================================================
const written = [];
async function saveCard(name, renderFn) {
  for (const mode of ['light', 'dark']) {
    const svg = await renderFn(mode);
    const filename = `${name}-${mode}.svg`;
    await fs.writeFile(path.join(cardsDir, filename), svg, 'utf8');
    written.push(filename);
  }
}

await saveCard('header', renderHeaderCard);
await saveCard('about', renderAboutCard);
await saveCard('stack', renderStackCard);
await saveCard('stats', renderStatsCard);
await saveCard('languages', renderLanguagesCard);
await saveCard('streak', renderStreakCard);
await saveCard('projects-heading', renderProjectsHeading);

const projects = (config.projects || []).slice(0, 4);
for (let i = 0; i < projects.length; i++) {
  await saveCard(`project-${i + 1}`, (mode) => renderProjectCard(projects[i], i, mode));
}

const links = (config.links || []).slice(0, 4);
for (let i = 0; i < links.length; i++) {
  const slug = links[i].name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  await saveCard(`link-${slug}`, (mode) => renderLinkCard(links[i], i, mode));
}

await saveCard('footer', renderFooterCard);

// Build README.md using <picture> prefers-color-scheme
function pictureTag(name, alt, width) {
  return `<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./profile/cards/${name}-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./profile/cards/${name}-light.svg" />
  <img alt="${esc(alt)}" src="./profile/cards/${name}-light.svg" width="${width}" />
</picture>`;
}

const linkSlugs = links.map((l) => l.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'));

const readme = `<div align="center">

${pictureTag('header', `${config.displayName} — ${config.role}`, '100%')}

${pictureTag('about', 'About — git log graph', '100%')}

${pictureTag('stack', 'Tech Stack and Tools', '100%')}

<p align="center">
  ${pictureTag('stats', 'GitHub Stats', '49%')}
  ${pictureTag('languages', 'Top Languages', '49%')}
</p>

${pictureTag('streak', 'GitHub Contribution Streak', '100%')}

${pictureTag('projects-heading', 'Featured Projects', '100%')}

<p align="center">
  <a href="${esc(projects[0].url)}">${pictureTag('project-1', `${projects[0].name}: ${projects[0].description}`, '49%')}</a>
  <a href="${esc(projects[1].url)}">${pictureTag('project-2', `${projects[1].name}: ${projects[1].description}`, '49%')}</a>
</p>
<p align="center">
  <a href="${esc(projects[2].url)}">${pictureTag('project-3', `${projects[2].name}: ${projects[2].description}`, '49%')}</a>
  <a href="${esc(projects[3].url)}">${pictureTag('project-4', `${projects[3].name}: ${projects[3].description}`, '49%')}</a>
</p>

<p align="center">
  ${links.map((l, i) => `<a href="${esc(l.url)}">${pictureTag(`link-${linkSlugs[i]}`, `${l.name} — ${l.handle}`, '23%')}</a>`).join('\n  ')}
</p>

${pictureTag('footer', 'git push origin main — Everything up-to-date', '100%')}

</div>
`;

await fs.writeFile(path.join(rootDir, 'README.md'), readme, 'utf8');
console.log(`Rendered ${written.length} SVG cards into profile/cards/ and updated README.md (data source: ${data.isSample ? 'Sample data' : 'Live GitHub GraphQL'})`);
