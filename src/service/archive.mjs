import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile, unlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { slug } from '../catalog/validate.mjs';

const types = new Set(['runs', 'plans', 'proofs']);

export function archiveId(type) {
  return type + '-' + Date.now().toString(36) + '-' + randomBytes(5).toString('hex');
}

function category(type) {
  if (!types.has(type)) throw new TypeError('Unknown archive area');
  return type;
}

function entryPath(root, type, id) {
  return join(root, category(type), slug(id, 'Archive key') + '.json');
}

function unreadable(type, id) {
  const error = new Error('No ' + type + ' entry named ' + id);
  error.status = 404;
  return error;
}

export function openArchive(directory) {
  const root = resolve(directory);
  async function get(type, id) {
    try {
      const raw = await readFile(entryPath(root, type, id), 'utf8');
      return JSON.parse(raw);
    } catch (error) {
      if (error.code === 'ENOENT') throw unreadable(type, id);
      throw error;
    }
  }

  async function save(type, details) {
    const id = archiveId(type.slice(0, -1));
    const destination = entryPath(root, type, id);
    const temp = destination + '.working';
    const data = { ...details, id, createdAt: new Date().toISOString() };
    await mkdir(join(root, category(type)), { recursive: true });
    try {
      await writeFile(temp, JSON.stringify(data), { encoding: 'utf8', flag: 'wx' });
      await rename(temp, destination);
    } finally {
      await unlink(temp).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    return data;
  }

  async function gather(type) {
    let files;
    try {
      files = await readdir(join(root, category(type)), { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const ids = files.filter(entry => entry.isFile() && entry.name.endsWith('.json'))
      .map(entry => entry.name.slice(0, -5));
    const records = await Promise.all(ids.map(id => get(type, id)));
    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  return { save, get, gather };
}

export function makeSerialQueue() {
  let tail = Promise.resolve();
  let waiting = 0;
  return {
    size: () => waiting,
    enter(job) {
      if (waiting > 5) {
        const problem = new Error('The browser queue is full');
        problem.status = 503;
        throw problem;
      }
      waiting++;
      const next = tail.then(job);
      tail = next.catch(() => {});
      return next.finally(() => { waiting--; });
    },
  };
}
