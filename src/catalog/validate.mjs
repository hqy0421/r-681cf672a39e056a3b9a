const slugPattern = /^[a-z][a-z0-9-]{0,47}$/;

export const actions = Object.freeze({
  click: 'click',
  hover: 'hover',
  leave: 'leave',
  resize: 'resize',
  settle: 'settle',
});

export function slug(value, label = 'ID') {
  if (typeof value !== 'string' || !slugPattern.test(value)) {
    throw new TypeError(label + ' must be a lowercase identifier');
  }
  return value;
}

export function integer(value, minimum, maximum, label) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new TypeError(label + ' must be between ' + minimum + ' and ' + maximum);
  }
  return value;
}

export function list(value, label, maximum = 40) {
  if (!Array.isArray(value) || value.length > maximum) {
    throw new TypeError(label + ' must be an array of at most ' + maximum + ' items');
  }
  return value;
}

export function nonempty(value, label) {
  if (typeof value !== 'string' || value.trim().length < 1 || value.length > 180) {
    throw new TypeError(label + ' must be a short nonempty string');
  }
  return value.trim();
}

export function choice(value, keys, label) {
  if (!keys.includes(value)) {
    throw new TypeError(label + ' must be one of ' + keys.join(', '));
  }
  return value;
}

export function unique(values, key, label) {
  const keys = new Set();
  for (const value of values) {
    const identity = key(value);
    if (keys.has(identity)) {
      throw new TypeError('Duplicate ' + label + ' ' + identity);
    }
    keys.add(identity);
  }
  return values;
}

export function viewport(value) {
  return {
    width: integer(value?.width, 280, 2560, 'Viewport width'),
    height: integer(value?.height, 260, 1800, 'Viewport height'),
  };
}

export function scenarioSteps(value) {
  return unique(list(value, 'Steps', 24).map(step => {
    const label = slug(step?.id, 'Step');
    switch (choice(step?.action, Object.keys(actions), 'Action')) {
      case actions.click:
      case actions.hover:
        return { id: label, action: step.action, target: slug(step.target, 'Control') };
      case actions.resize:
        return { id: label, action: step.action, viewport: viewport(step.viewport) };
      case actions.settle:
        return { id: label, action: step.action, ms: integer(step.ms, 0, 500, 'Delay') };
      case actions.leave:
        return { id: label, action: step.action };
    }
  }), step => step.id, 'step');
}

export function scenarioSpec(input) {
  const name = slug(input?.id, 'Scenario');
  const stage = choice(input.stage, ['entry', 'gallery', 'print'], 'Stage');
  const mode = choice(input.mode ?? 'screen', ['screen', 'print'], 'Media');
  const motion = choice(input.motion ?? 'no-preference', ['reduce', 'no-preference'], 'Motion');
  return {
    id: name,
    title: nonempty(input.title, 'Scenario title'),
    note: nonempty(input.note, 'Scenario purpose'),
    stage,
    mode,
    motion,
    viewport: viewport(input.viewport),
    steps: scenarioSteps(input.steps),
  };
}

export function sourceSpec(input) {
  const file = nonempty(input?.file, 'Source file');
  if (!/^[a-z][a-z0-9-]{0,47}\.css$/.test(file)) {
    throw new TypeError('Expected a local stylesheet filename');
  }
  return {
    file,
    kind: choice(input.kind, ['entry', 'import', 'frame'], 'Source role'),
    label: nonempty(input.label, 'Source label'),
  };
}

export function scopeOptions(body, catalog) {
  const version = catalog.version(body?.version);
  const scenario = catalog.scenario(body?.scenario);
  const size = body.viewport === undefined ? scenario.viewport : viewport(body.viewport);
  return {
    version,
    scenario: { ...scenario, viewport: { ...size } },
  };
}

export function safeIdList(input, label, max = 24) {
  const values = list(input, label, max).map(value => slug(value, label));
  if (values.length === 0) {
    throw new TypeError(label + ' requires at least one selection');
  }
  return unique(values, value => value, label);
}
