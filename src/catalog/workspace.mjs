import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { list, scenarioSpec, slug, sourceSpec, unique } from './validate.mjs';
import { parseStylesheet } from '../css/parse.mjs';

const defaultFixture = fileURLToPath(new URL('../../fixtures/', import.meta.url));

export function digest(text) {
  return createHash('sha256').update(text).digest('hex');
}

function requiredFrom(map, key, label) {
  if (!map.has(key)) {
    const problem = new Error('Unknown ' + label + ': ' + key);
    problem.status = 404;
    throw problem;
  }
  return map.get(key);
}

function asIndex(values, key) {
  return new Map(values.map(value => [key(value), value]));
}

function immutableRecord(value) {
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) {
      immutableRecord(entry);
    }
    Object.freeze(value);
  }
  return value;
}

async function openSheet(root, build, spec) {
  const url = '/styles/' + build + '/' + spec.file;
  const text = await readFile(join(root, 'styles', build, spec.file), 'utf8');
  const hash = digest(text);
  return immutableRecord({
    ...spec,
    url,
    text,
    hash,
    size: Buffer.byteLength(text),
    tree: parseStylesheet(text, spec.file),
  });
}

async function openVersion(root, key, specs) {
  const sheets = await Promise.all(specs.map(spec => openSheet(root, key, spec)));
  const index = asIndex(sheets, sheet => sheet.file);
  const hashInput = sheets.map(sheet => sheet.file + '=' + sheet.hash).join('\n');
  const entries = sheets.filter(sheet => sheet.kind === 'entry');
  if (entries.length === 0) {
    throw new Error('Source version ' + key + ' has no entry stylesheets');
  }
  const stylesheetBytes = sheets.reduce((total, sheet) => total + sheet.size, 0);
  return Object.freeze({
    id: key,
    hash: digest(hashInput),
    stylesheetBytes,
    sheets: Object.freeze(sheets),
    entries: Object.freeze(entries),
    sheet: name => requiredFrom(index, name, 'stylesheet'),
  });
}

function summarizeVersion(version) {
  return {
    id: version.id,
    hash: version.hash,
    bytes: version.stylesheetBytes,
    sheets: version.sheets.map(({ file, url, size, kind, label }) => ({
      file, url, size, kind, label,
    })),
  };
}

export async function openCatalog(root = defaultFixture) {
  const raw = await readFile(join(root, 'workroom.json'), 'utf8');
  const definition = JSON.parse(raw);
  const ids = unique(list(definition.versions, 'Source versions').map(id => slug(id)), id => id, 'version');
  const specs = unique(list(definition.styles, 'Source styles').map(sourceSpec), spec => spec.file, 'source');
  const scenarios = unique(list(definition.scenarios, 'Scenarios').map(scenarioSpec), value => value.id, 'scenario');
  if (scenarios.length === 0 || ids.length === 0) {
    throw new Error('The workroom needs at least one scene and source version');
  }
  const versions = await Promise.all(ids.map(id => openVersion(root, id, specs)));
  const versionIndex = asIndex(versions, value => value.id);
  for (const scenario of scenarios) {
    immutableRecord(scenario);
  }
  const scenarioIndex = asIndex(scenarios, value => value.id);
  const description = immutableRecord({
    title: definition.title,
    versions: versions.map(summarizeVersion),
    scenarios,
  });
  return Object.freeze({
    version: id => requiredFrom(versionIndex, id, 'source version'),
    scenario: id => requiredFrom(scenarioIndex, id, 'scenario'),
    describe: () => description,
  });
}

export function browserCondition(scenario) {
  return {
    media: scenario.mode,
    viewport: { ...scenario.viewport },
    reducedMotion: scenario.motion,
  };
}

export function scenarioIdentity(version, scenario) {
  return {
    version: version.id,
    sourceHash: version.hash,
    scenario: scenario.id,
    condition: browserCondition(scenario),
    steps: scenario.steps.map(step => step.id),
  };
}
