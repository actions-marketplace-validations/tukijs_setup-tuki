'use strict';

// Tuki's release workflow publishes only stable, three-component versions.
// BigInt preserves the full u64 version component range accepted upstream.
function parseVersion(value) {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  return match ? match.slice(1).map(BigInt) : null;
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

function partial(value) {
  const match = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/.exec(value);
  if (!match) throw new Error('Unsupported version selector: ' + value);
  const parts = match.slice(1);
  let count = 0;
  let wildcard = false;
  const numbers = parts.map(part => {
    if (part === undefined || /^[xX*]$/.test(part)) {
      wildcard = true;
      return 0n;
    }
    if (wildcard || (part.length > 1 && part.startsWith('0'))) {
      throw new Error('Invalid version selector: ' + value);
    }
    count++;
    return BigInt(part);
  });
  return { numbers, count };
}

function nextAt(numbers, index) {
  return numbers.map((n, i) => i < index ? n : i === index ? n + 1n : 0n);
}

function comparator(token) {
  const match = /^(<=|>=|<|>|=|~|\^)?(.+)$/.exec(token);
  if (!match) throw new Error('Invalid version selector: ' + token);
  const op = match[1] || '=';
  const { numbers, count } = partial(match[2]);
  const floor = v => compare(v, numbers);
  if (count === 0) {
    if (op === '>' || op === '<') return () => false;
    return () => true;
  }
  const upper = count < 3 ? nextAt(numbers, count - 1) : null;
  const below = (v, bound) => compare(v, bound) < 0;
  switch (op) {
    case '=': return v => floor(v) >= 0 && (upper ? below(v, upper) : floor(v) === 0);
    case '>=': return v => floor(v) >= 0;
    case '>': return v => upper ? compare(v, upper) >= 0 : floor(v) > 0;
    case '<': return v => floor(v) < 0;
    case '<=': return v => upper ? below(v, upper) : floor(v) <= 0;
    case '~': {
      const end = nextAt(numbers, count === 1 ? 0 : 1);
      return v => floor(v) >= 0 && below(v, end);
    }
    case '^': {
      let i = numbers.findIndex(n => n !== 0n);
      if (i === -1 || i >= count) i = count - 1;
      const end = nextAt(numbers, i);
      return v => floor(v) >= 0 && below(v, end);
    }
    default: throw new Error('Invalid comparator: ' + op);
  }
}

function compileRange(input) {
  const range = input.trim();
  if (range === 'latest' || range === '*') return () => true;
  if (!range) throw new Error('Empty Tuki version selector');
  const groups = range.split('||').map(group => {
    const value = group.trim();
    if (!value) throw new Error('Empty version range alternative');
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(value);
    if (hyphen) return [comparator('>=' + hyphen[1]), comparator('<=' + hyphen[2])];
    return value.replace(/(<=|>=|<|>|=|~|\^)\s+/g, '$1').split(/\s+/).map(comparator);
  });
  return version => groups.some(group => group.every(test => test(version)));
}

function selectRelease(releases, selector) {
  const matches = compileRange(selector);
  let best;
  let bestVersion;
  for (const release of releases) {
    if (release.draft || release.prerelease || typeof release.tag_name !== 'string' ||
        !release.tag_name.startsWith('v')) continue;
    const version = parseVersion(release.tag_name);
    if (!version || !matches(version)) continue;
    if (!best || compare(version, bestVersion) > 0) {
      best = release;
      bestVersion = version;
    }
  }
  if (!best) throw new Error('No published stable Tuki release matches ' + selector);
  return best;
}

module.exports = { parseVersion, compare, compileRange, selectRelease };
