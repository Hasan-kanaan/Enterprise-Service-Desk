import { crc32, deflateRawSync } from 'node:zlib';

/**
 * A minimal ZIP writer (deflate, UTF-8 names, no ZIP64): enough for export
 * files, which stay far below 4 GiB and 65,535 entries. Built in memory;
 * the export cap bounds the size.
 */
export class ZipWriter {
  private readonly parts: Buffer[] = [];
  private readonly central: Buffer[] = [];
  private offset = 0;
  private readonly names = new Set<string>();

  add(name: string, content: Buffer | string, date = new Date()) {
    const safe = this.uniqueName(safeEntryName(name));
    const data = typeof content === 'string' ? Buffer.from(content) : content;
    const compressed = deflateRawSync(data);
    const stored = compressed.length >= data.length;
    const body = stored ? data : compressed;
    const method = stored ? 0 : 8;
    const crc = crc32(data);
    const nameBytes = Buffer.from(safe, 'utf8');
    const { time, day } = dosTime(date);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4); // made by
    header.writeUInt16LE(20, 6); // needed
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(method, 10);
    header.writeUInt16LE(time, 12);
    header.writeUInt16LE(day, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(body.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(this.offset, 42);
    this.central.push(header, nameBytes);
    this.parts.push(local, nameBytes, body);
    this.offset += local.length + nameBytes.length + body.length;
    if (this.offset > 0xffffffff) throw new Error('Export is too large');
  }

  finish(): Buffer {
    const directory = Buffer.concat(this.central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.names.size, 8);
    end.writeUInt16LE(this.names.size, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(this.offset, 16);
    return Buffer.concat([...this.parts, directory, end]);
  }

  private uniqueName(name: string) {
    let candidate = name;
    for (let n = 2; this.names.has(candidate); n++) {
      const dot = name.lastIndexOf('.');
      candidate =
        dot > name.lastIndexOf('/')
          ? `${name.slice(0, dot)} (${n})${name.slice(dot)}`
          : `${name} (${n})`;
    }
    if (this.names.size >= 65535) throw new Error('Too many files in export');
    this.names.add(candidate);
    return candidate;
  }
}

/** No absolute paths, no "..", no control characters. */
export function safeEntryName(name: string) {
  const parts = name
    .replace(/\\/g, '/')
    .split('/')
    // eslint-disable-next-line no-control-regex -- strip control bytes from untrusted names
    .map((part) => part.replace(/[\x00-\x1f\x7f]/g, '_').trim())
    .filter((part) => part && part !== '.' && part !== '..');
  return parts.join('/') || 'file';
}

function dosTime(date: Date) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time:
      (date.getHours() << 11) |
      (date.getMinutes() << 5) |
      Math.floor(date.getSeconds() / 2),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}
