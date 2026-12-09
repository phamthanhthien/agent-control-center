import { deflateRawSync, gzipSync } from 'node:zlib';

/**
 * Builds small .tar.gz and .zip files in memory. Used by the tests and by the UI check fixtures, so no real network
 * or archiver tool is needed. Not part of the install path.
 */

export interface BuilderEntry {
  path: string;
  content?: string | Buffer;
  /** Tar only: `symlink` writes a link entry that points at `content`. */
  type?: 'file' | 'symlink' | 'dir';
  /** Zip only: mark the entry as a symlink through its unix mode. */
  zipSymlink?: boolean;
}

function field(value: string, length: number): Buffer {
  const out = Buffer.alloc(length);
  out.write(value, 0, 'utf8');
  return out;
}

function tarHeader(name: string, size: number, type: string, link = ''): Buffer {
  const header = Buffer.alloc(512);
  header.write(name.slice(0, 100), 0, 'utf8');
  header.write('0000644\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  header.write('00000000000\0', 136);
  header.write('        ', 148);
  header.write(type, 156);
  header.write(link.slice(0, 100), 157);
  header.write('ustar\0', 257);
  header.write('00', 263);
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return header;
}

function padded(data: Buffer): Buffer {
  const rest = data.length % 512;
  return rest === 0 ? data : Buffer.concat([data, Buffer.alloc(512 - rest)]);
}

function paxRecord(key: string, value: string): Buffer {
  const body = ` ${key}=${value}\n`;
  let length = body.length + 1;
  while (String(length).length + body.length !== length) length = String(length).length + body.length;
  return Buffer.from(`${length}${body}`);
}

/** `comment` becomes a pax global header, as GitHub puts the commit id there. */
export function buildTar(entries: BuilderEntry[], comment?: string): Buffer {
  const parts: Buffer[] = [];
  if (comment) {
    const data = paxRecord('comment', comment);
    parts.push(tarHeader('pax_global_header', data.length, 'g'), padded(data));
  }
  for (const entry of entries) {
    const data = Buffer.from(entry.content ?? '');
    if (entry.type === 'dir') parts.push(tarHeader(entry.path.endsWith('/') ? entry.path : `${entry.path}/`, 0, '5'));
    else if (entry.type === 'symlink') parts.push(tarHeader(entry.path, 0, '2', data.toString()));
    else {
      if (Buffer.byteLength(entry.path) > 100) {
        const pax = paxRecord('path', entry.path);
        parts.push(tarHeader('pax_entry', pax.length, 'x'), padded(pax));
      }
      parts.push(tarHeader(entry.path, data.length, '0'), padded(data));
    }
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

export function buildTarGz(entries: BuilderEntry[], comment?: string): Buffer {
  return gzipSync(buildTar(entries, comment));
}

function crc32(data: Buffer): number {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

export function buildZip(entries: BuilderEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.type === 'dir' && !entry.path.endsWith('/') ? `${entry.path}/` : entry.path);
    const data = Buffer.from(entry.content ?? '');
    const packed = entry.type === 'dir' ? Buffer.alloc(0) : deflateRawSync(data);
    const method = entry.type === 'dir' ? 0 : 8;
    const crc = entry.type === 'dir' ? 0 : crc32(data);
    const local = Buffer.concat([field('', 30), name, packed]);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(entry.type === 'dir' ? 0 : data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.concat([field('', 46), name]);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(entry.type === 'dir' ? 0 : data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((entry.zipSymlink ? 0xa1ff : 0x81a4) * 0x10000, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
