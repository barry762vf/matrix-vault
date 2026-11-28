const fs = require('node:fs');

const frames = [
  { s: 0, b: fs.readFileSync('build/icon-256.png') },
  { s: 64, b: fs.readFileSync('build/icon-64.png') },
  { s: 32, b: fs.readFileSync('build/icon-32.png') },
];

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(frames.length, 4);

let offset = 6 + frames.length * 16;
const entries = frames.map((f) => {
  const e = Buffer.alloc(16);
  e[0] = f.s;
  e[1] = f.s;
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(f.b.length, 8);
  e.writeUInt32LE(offset, 12);
  offset += f.b.length;
  return e;
});

fs.writeFileSync('build/icon.ico', Buffer.concat([header, ...entries, ...frames.map((f) => f.b)]));
console.log('Packed build/icon.ico from generated MV artwork');
