import { Buffer } from 'node:buffer';

const signatures = {
  local: 0x04034b50,
  directory: 0x02014b50,
  end: 0x06054b50,
};
const flags = 1 << 11;
const zipVersion = 20;
const dosDate = 33;

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) {
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return value;
});

function checksum(payload) {
  let value = 0xffffffff;
  for (const octet of payload) {
    value = crcTable[(value ^ octet) & 255] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function lengthFields(header, offset, item) {
  header.writeUInt32LE(item.crc, offset);
  header.writeUInt32LE(item.payload.length, offset + 4);
  header.writeUInt32LE(item.payload.length, offset + 8);
  header.writeUInt16LE(item.name.length, offset + 12);
}

function localHeader(item) {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(signatures.local);
  header.writeUInt16LE(zipVersion, 4);
  header.writeUInt16LE(flags, 6);
  header.writeUInt16LE(dosDate, 12);
  lengthFields(header, 14, item);
  return header;
}

function centralHeader(item, offset) {
  const header = Buffer.alloc(46);
  header.writeUInt32LE(signatures.directory);
  header.writeUInt16LE(zipVersion, 4);
  header.writeUInt16LE(zipVersion, 6);
  header.writeUInt16LE(flags, 8);
  header.writeUInt16LE(dosDate, 14);
  lengthFields(header, 16, item);
  header.writeUInt32LE(offset, 42);
  return header;
}

function endHeader(items, directory, start) {
  const header = Buffer.alloc(22);
  header.writeUInt32LE(signatures.end);
  header.writeUInt16LE(items, 8);
  header.writeUInt16LE(items, 10);
  header.writeUInt32LE(directory, 12);
  header.writeUInt32LE(start, 16);
  return header;
}

function zipItem(name, content) {
  if (!/^(?:css\/)?[a-z0-9-]+\.(?:json|css)$/.test(name)) {
    throw new TypeError('Unknown delivery file ' + name);
  }
  const payload = Buffer.from(content, 'utf8');
  return { name: Buffer.from(name, 'utf8'), payload, crc: checksum(payload) };
}

function zip(entries) {
  const fileData = [];
  const indexData = [];
  let offset = 0;
  let directorySize = 0;
  for (const item of entries) {
    const local = localHeader(item);
    const directory = centralHeader(item, offset);
    fileData.push(local, item.name, item.payload);
    indexData.push(directory, item.name);
    offset += local.length + item.name.length + item.payload.length;
    directorySize += directory.length + item.name.length;
  }
  return Buffer.concat([...fileData, ...indexData, endHeader(entries.length, directorySize, offset)]);
}

export function installManifest(plan, version) {
  return {
    format: 1,
    plan: plan.id,
    source: plan.source,
    links: version.sheets.filter(sheet => sheet.kind !== 'entry').map(sheet => ({
      path: sheet.url,
      role: sheet.kind,
      sha256: sheet.hash,
    })),
    deliveries: plan.deliveries.map(draft => ({
      scene: draft.scenario,
      css: draft.files.map(file => 'css/' + file),
      gzip: draft.gzip,
    })),
    files: plan.files.map(file => ({
      path: 'css/' + file.name,
      scope: file.target,
      gzip: file.gzip,
      sha256: file.sha256,
    })),
  };
}

export function downloadPlan(plan, version) {
  const manifest = installManifest(plan, version);
  const contents = JSON.stringify(manifest, null, 2) + '\n';
  const files = plan.files.map(file => zipItem('css/' + file.name, file.css));
  return zip([zipItem('manifest.json', contents), ...files]);
}
