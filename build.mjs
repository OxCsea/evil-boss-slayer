import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

const local = (path) => new URL(path, import.meta.url);
const read = (path) => readFile(local(path), 'utf8');
const scriptSources = ['game.js', 'audio.js', 'toy.js', 'progress.js', 'interface.js'];
const [reference, faces, html, styles, ...scripts] = await Promise.all([
  read('docs/card_reference.md'),
  read('src/card-faces.txt'),
  read('src/shell.html'),
  read('src/style.css'),
  ...scriptSources.map((name) => read(`src/${name}`)),
]);

// The reference supplies rules and counts. The face file adds stable IDs and display copy.
const facesByName = new Map();
const faceIds = new Set();
for (const line of faces.trim().split(/\r?\n/)) {
  const fields = line.split('|');
  const [id, name, numbers, quote] = fields;
  if (fields.length !== 4 || !/^[BS]\d{2}$/.test(id) || !name || !numbers || !quote) {
    throw new Error(`Invalid card face in src/card-faces.txt: ${line}`);
  }
  if (faceIds.has(id) || facesByName.has(name)) {
    throw new Error(`Duplicate card face: ${id} ${name}`);
  }
  facesByName.set(name, { id, numbers, quote });
  faceIds.add(id);
}

const deckHeadings = new Map([
  ['## 一、领导专属牌堆', 'B'],
  ['## 二、玩家与同事共用牌堆', 'S'],
]);
const categoryLabels = { 施压:'压', 反制:'反', 摸鱼:'摸', 心机:'机' };
const cardRow = /^\|\s*([^|]+?)\s*\|\s*(施压|反制|摸鱼|心机)\s*\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|$/;
const cards = {};
let pool;
for (const line of reference.split(/\r?\n/)) {
  if (line.startsWith('## ')) {
    const heading = line.split('（')[0];
    pool = deckHeadings.get(heading);
  }
  const match = line.match(cardRow);
  if (!match || !pool) continue;

  const [, heading, label, copies, condition, rawRules] = match;
  const name = heading.replace(/^\*\*(.+)\*\*$/, '$1');
  const face = facesByName.get(name);
  if (!face || face.id[0] !== pool || cards[face.id]) {
    throw new Error(`Missing or conflicting card face for ${name}`);
  }
  cards[face.id] = {
    ...face,
    name,
    category:categoryLabels[label],
    condition:condition.replace(/\*/g, ''),
    copies:Number(copies),
    rules:rawRules.replace(/[*\x60]/g, ''),
  };
}

const entries = Object.values(cards);
const expectedDecks = { B:[20, 42], S:[36, 85] };
for (const [prefix, [types, size]] of Object.entries(expectedDecks)) {
  const deck = entries.filter(({ id }) => id.startsWith(prefix));
  const count = deck.reduce((total, card) => total + card.copies, 0);
  if (deck.length !== types || count !== size || deck.some(({ copies }) => copies < 1)) {
    throw new Error(`Deck ${prefix} has ${deck.length} card types and ${count} cards. Expected ${types} and ${size}.`);
  }
}
const unusedFaces = [...faceIds].filter((id) => !cards[id]);
if (unusedFaces.length) throw new Error(`Card faces missing from the reference: ${unusedFaces.join(', ')}`);

const entryBytes = Buffer.byteLength(html);
if (entryBytes > 1_000_000) throw new Error(`Toy entry exceeds 1 MB: ${entryBytes} bytes`);

const cardArt = Object.keys(cards).map((id) => `cards/${id}.webp`);
const images = ['portraits.webp', 'game-qr.png', ...cardArt];
const artStyles = Object.keys(cards).map((id) => `.art-${id}{--card-art:url('./images/cards/${id}.webp')}`).join('\n');
const script = [`const OfficeCards = ${JSON.stringify(cards, null, 2)};`, ...scripts].join('\n');

await mkdir(local('dist/images/cards/'), { recursive:true });
await Promise.all([
  writeFile(local('dist/script.js'), script, 'utf8'),
  writeFile(local('dist/style.css'), `${styles}\n${artStyles}\n`, 'utf8'),
  copyFile(local('listing/cover.jpg'), local('dist/images/cover.jpg')),
  ...images.map((path) => copyFile(local(`src/assets/${path}`), local(`dist/images/${path}`))),
]);
await writeFile(local('dist/index.html'), html, 'utf8');
console.log(`Built dist/index.html (${entryBytes} bytes, ${entries.length} card types, ${entries.reduce((total, card) => total + card.copies, 0)} cards)`);
