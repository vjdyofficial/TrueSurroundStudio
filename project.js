// .truesrs = magic header + XOR-scrambled (stored) zip: index.json + audio/<sha1>.<ext>
const pfs = require('fs').promises, ppath = require('path'), pos = require('os');
const zlib = require('zlib'), crypto = require('crypto');
const MAGIC = Buffer.from('TRUESRS1');
const scramble = b => { for (let i = 0; i < b.length; i++) b[i] ^= 0x5a; return b; };
function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46), crc = zlib.crc32(data);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); dir.push(c, n); at += 30 + n.length + data.length;
  }
  const size = dir.reduce((s, b) => s + b.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...dir, end]);
}
async function writeProject(file, tracks) {
  const audio = new Map(), names = new Map();
  const data = JSON.parse(JSON.stringify(tracks));
  for (const c of data.flatMap(t => t.clips)) {
    if (!c.file) continue;
    if (!names.has(c.file)) {
      const bytes = await pfs.readFile(c.file);
      const name = 'audio/' + crypto.createHash('sha1').update(bytes).digest('hex') + ppath.extname(c.file);
      names.set(c.file, name); audio.set(name, bytes);
    }
    c.file = names.get(c.file);
  }
  const out = zip([['index.json', Buffer.from(JSON.stringify(data))], ...audio]);
  await pfs.writeFile(file + '.tmp', Buffer.concat([MAGIC, scramble(out)]));
  await pfs.rename(file + '.tmp', file);
}
async function readProject(file) {
  const raw = await pfs.readFile(file);
  if (!raw.subarray(0, 8).equals(MAGIC)) throw new Error('Not a .truesrs project');
  const b = scramble(raw.subarray(8)), dir = await pfs.mkdtemp(ppath.join(pos.tmpdir(), 'truesrs-'));
  let p = 0, data;
  while (b.readUInt32LE(p) === 0x04034b50) {
    const size = b.readUInt32LE(p + 18), n = b.readUInt16LE(p + 26);
    const name = b.toString('utf8', p + 30, p + 30 + n), body = b.subarray(p + 30 + n, p + 30 + n + size);
    if (name === 'index.json') data = JSON.parse(body.toString());
    else await pfs.writeFile(ppath.join(dir, ppath.basename(name)), body);
    p += 30 + n + size;
  }
  for (const c of data.flatMap(t => t.clips)) if (c.file) c.file = ppath.join(dir, ppath.basename(c.file));
  return data;
}
