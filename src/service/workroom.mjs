import { makeMatrix, narrowMatrix } from '../atlas/matrix.mjs';
import { alignRecording, describeRun, ruleDetail, selectorInventory } from '../atlas/observations.mjs';
import { compareRevisions } from '../atlas/revision.mjs';
import { integer, list, safeIdList, scopeOptions, slug } from '../catalog/validate.mjs';
import { scenarioIdentity } from '../catalog/workspace.mjs';
import { assemblePlan, publicPlan } from '../packaging/plan.mjs';
import { documentPath, releaseDecision, verifyPlan } from '../packaging/proof.mjs';
import { recordScene } from '../recorder/capture.mjs';
import { makeSerialQueue } from './archive.mjs';

function invalidPins(values) {
  const pins = list(values ?? [], 'Pinned rules', 60);
  for (const pin of pins) {
    if (typeof pin !== 'string' || pin.length > 100) throw new TypeError('Invalid pinned rule');
  }
  return [...new Set(pins)];
}

function comparisonRuns(runs, version, scenario) {
  return runs.filter(run => run.version === version.id && run.sourceHash === version.hash
    && (!scenario || run.scenario === scenario));
}

function planCards(plans) {
  return plans.map(({ id, createdAt, source, scenarios, deliveries, totals }) => ({
    id,
    createdAt,
    source,
    scenarios,
    totals,
    overBudget: deliveries.filter(row => !row.withinBudget).length,
  }));
}

function proofCard(proof) {
  const { id, createdAt, plan, source, pass, tested, total } = proof;
  return { id, createdAt, plan, source, pass, tested, total };
}

async function latestProof(archive, plan) {
  const all = await archive.gather('proofs');
  return all.find(proof => proof.plan === plan) ?? null;
}

export function workroom({ archive, catalog }) {
  const browserQueue = makeSerialQueue();

  async function capture(body, origin) {
    const { version, scenario } = scopeOptions(body, catalog);
    const target = documentPath(version.id, scenario.id);
    return browserQueue.enter(async () => {
      const recording = await recordScene({
        origin,
        target,
        scenario,
        selectors: selectorInventory(version),
      });
      const run = await archive.save('runs', {
        ...scenarioIdentity(version, scenario),
        target,
        recording,
        atlas: alignRecording(recording, version),
      });
      return { run: describeRun(run), summary: run.atlas.summary };
    });
  }

  async function findRuns(request, maximum) {
    const ids = safeIdList(request, 'Recordings', maximum);
    return Promise.all(ids.map(id => archive.get('runs', id)));
  }

  async function matrix(body) {
    const version = catalog.version(body?.version);
    const runs = await findRuns(body?.runs, 24);
    return narrowMatrix(makeMatrix(version, runs), body?.filter ?? {});
  }

  async function revision(body) {
    const before = catalog.version(body?.before);
    const after = catalog.version(body?.after);
    const scene = body.scenario ? catalog.scenario(body.scenario).id : null;
    const runs = await archive.gather('runs');
    return compareRevisions(before, after, comparisonRuns(runs, before, scene), comparisonRuns(runs, after, scene));
  }

  async function createPlan(body) {
    const version = catalog.version(body?.version);
    const runs = await findRuns(body?.runs, 24);
    const pins = invalidPins(body?.pins);
    const budget = integer(body?.budget ?? 2_000, 100, 500_000, 'Gzip byte budget');
    const plan = assemblePlan({ version, runs, pins, budget });
    return publicPlan(await archive.save('plans', plan));
  }

  async function proof(id, body, origin) {
    const plan = await archive.get('plans', id);
    const selected = body?.scenario === undefined ? null : slug(body.scenario, 'Scenario');
    return browserQueue.enter(async () => {
      const report = await verifyPlan({ catalog, plan, origin, selected });
      return archive.save('proofs', report);
    });
  }

  return {
    describe: () => ({ ...catalog.describe(), pending: browserQueue.size() }),
    capture,
    matrix,
    revision,
    rule: (version, id) => ruleDetail(catalog.version(version), id),
    createPlan,
    proof,
    async runs() {
      return (await archive.gather('runs')).map(describeRun);
    },
    run: id => archive.get('runs', id),
    rawPlan: id => archive.get('plans', id),
    async plan(id) {
      return publicPlan(await archive.get('plans', id));
    },
    async plans() {
      return planCards(await archive.gather('plans'));
    },
    async proofs(planId) {
      const all = await archive.gather('proofs');
      return all.filter(row => row.plan === planId).map(proofCard);
    },
    report: id => archive.get('proofs', id),
    async release(id) {
      return releaseDecision(await archive.get('plans', id), await latestProof(archive, id));
    },
  };
}
