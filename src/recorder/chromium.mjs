import { access, mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files';
const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
const local = process.env.LOCALAPPDATA ?? '';
const browserPaths = [
  join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

export async function browserExecutable() {
  const explicit = process.env.CHROMIUM_EXECUTABLE;
  for (const candidate of explicit ? [explicit] : browserPaths) {
    try {
      await access(candidate);
      return candidate;
    } catch (error) {
      if (explicit) {
        throw new Error('Cannot read CHROMIUM_EXECUTABLE: ' + candidate, { cause: error });
      }
    }
  }
  throw new Error('Install Chromium or set CHROMIUM_EXECUTABLE to Chrome or Edge');
}

export class DevTools {
  #next = 1;
  #pending = new Map();
  #subscribed = new Map();
  #carry = '';
  #closed;
  #output;

  constructor(input, output) {
    this.#output = output;
    input.setEncoding('utf8');
    input.on('data', value => this.#ingest(value));
    input.on('end', () => this.close(new Error('Chromium disconnected')));
    input.on('error', error => this.close(error));
    output.on('error', error => this.close(error));
  }

  #ingest(chunk) {
    this.#carry += chunk;
    let boundary = this.#carry.indexOf('\0');
    while (boundary >= 0) {
      const packet = this.#carry.slice(0, boundary);
      this.#carry = this.#carry.slice(boundary + 1);
      if (packet) {
        this.#dispatch(JSON.parse(packet));
      }
      boundary = this.#carry.indexOf('\0');
    }
  }

  #dispatch(message) {
    if (message.id !== undefined) {
      const request = this.#pending.get(message.id);
      if (!request) return;
      this.#pending.delete(message.id);
      clearTimeout(request.timeout);
      if (message.error) {
        request.reject(new Error(request.method + ': ' + message.error.message));
      } else {
        request.resolve(message.result);
      }
      return;
    }
    const key = String(message.sessionId) + ':' + message.method;
    for (const listener of this.#subscribed.get(key) ?? []) {
      listener(message.params);
    }
  }

  send(method, params = {}, sessionId) {
    if (this.#closed) return Promise.reject(this.#closed);
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('Chromium timed out: ' + method));
      }, 12_000);
      this.#pending.set(id, { method, resolve, reject, timeout });
      this.#output.write(JSON.stringify({ method, params, id, sessionId }) + '\0');
    });
  }

  subscribe(method, sessionId, listener) {
    const key = String(sessionId) + ':' + method;
    const subscriptions = this.#subscribed.get(key) ?? new Set();
    subscriptions.add(listener);
    this.#subscribed.set(key, subscriptions);
    return () => {
      subscriptions.delete(listener);
      if (subscriptions.size === 0) {
        this.#subscribed.delete(key);
      }
    };
  }

  event(method, sessionId) {
    let unsubscribe;
    let timeout;
    const promise = new Promise((resolve, reject) => {
      unsubscribe = this.subscribe(method, sessionId, result => {
        clearTimeout(timeout);
        unsubscribe();
        resolve(result);
      });
      timeout = setTimeout(() => {
        unsubscribe();
        reject(new Error('Chromium event timed out: ' + method));
      }, 12_000);
    });
    return {
      promise,
      cancel() {
        clearTimeout(timeout);
        unsubscribe();
      },
    };
  }

  close(cause) {
    if (this.#closed) return;
    this.#closed = cause;
    for (const request of this.#pending.values()) {
      clearTimeout(request.timeout);
      request.reject(cause);
    }
    this.#pending.clear();
  }
}

function featureArguments(profile) {
  return [
    '--headless=new',
    '--remote-debugging-pipe',
    '--user-data-dir=' + profile,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-extensions',
    '--mute-audio',
    '--metrics-recording-only',
    '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    'about:blank',
  ];
}

async function removeProfile(profile) {
  await rm(profile, { recursive: true, force: true, maxRetries: 7, retryDelay: 120 });
}

export async function openChromium() {
  const executable = await browserExecutable();
  const profile = await mkdtemp(join(tmpdir(), 'css-usage-atlas-'));
  let child;
  try {
    child = spawn(executable, featureArguments(profile), {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
    });
    const connection = new DevTools(child.stdio[4], child.stdio[3]);
    const errors = [];
    child.stderr.setEncoding('utf8').on('data', message => {
      errors.push(message);
      if (errors.length > 8) errors.shift();
    });
    child.on('error', error => connection.close(error));
    child.on('exit', code => connection.close(new Error('Chromium stopped (' + code + ')')));
    const closed = once(child, 'close').catch(() => []);
    let engine;
    try {
      engine = await connection.send('Browser.getVersion');
    } catch (cause) {
      const tail = errors.join('').trim().slice(-300);
      throw new Error('Chromium launch failed' + (tail ? ': ' + tail : ''), { cause });
    }
    return {
      connection,
      engine: {
        product: engine.product,
        protocol: engine.protocolVersion,
        platform: process.platform,
      },
      async close() {
        if (child.exitCode === null && child.signalCode === null) {
          const deadline = setTimeout(() => child.kill(), 3_500);
          try {
            await connection.send('Browser.close').catch(() => {});
            await closed;
          } finally {
            clearTimeout(deadline);
          }
        }
        await removeProfile(profile);
      },
    };
  } catch (error) {
    child?.kill();
    await removeProfile(profile).catch(() => {});
    throw error;
  }
}

export async function withBrowser(job) {
  const instance = await openChromium();
  try {
    return await job(instance);
  } finally {
    await instance.close();
  }
}
