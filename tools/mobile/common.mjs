import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, lstatSync, openSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const mobile = path.join(root, 'apps/mobile');
export const smokeTest = path.join(root, '.argent/e2e/qa-ios-release-launch.yaml');

// CocoaPods (Ruby) aborts with "Unicode Normalization not appropriate for ASCII-8BIT" without a UTF-8 locale, and
// launchd jobs such as the isobot runner start without LANG. Child processes always get one.
const utf8 = value => /utf-?8/i.test(value ?? '');
export const toolEnv = (env = process.env) => (utf8(env.LC_ALL) || (!env.LC_ALL && utf8(env.LANG)))
  ? env
  : { ...env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' };

// Print why a logged command failed, so the CI log is enough to diagnose it:
// the failing steps of an argent JSON report, or else the end of the log.
function explainFailure(log) {
  try {
    const text = readFileSync(log, 'utf8');
    let steps = null;
    try { steps = JSON.parse(text).steps; } catch { /* not a JSON report */ }
    const failed = Array.isArray(steps) ? steps.filter(step => step.status !== 'pass' && step.status !== 'skip') : [];
    const detail = failed.length
      ? failed.map(step => JSON.stringify(step)).join('\n')
      : text.split('\n').slice(-40).join('\n');
    console.error(`--- ${path.basename(log)}: ${failed.length ? 'failing steps' : 'last lines'} ---\n${detail}`);
  } catch { /* the original error is what matters */ }
}

export function run(command, args, { cwd = root, env = process.env, log } = {}) {
  const fd = log ? openSync(log, 'w') : null;
  try {
    return execFileSync(command, args, {
      cwd, env: toolEnv(env), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      stdio: fd === null ? ['ignore', 'pipe', 'inherit'] : ['ignore', fd, fd],
    })?.trim();
  } catch (error) {
    if (log) explainFailure(log);
    throw new Error(`${command} failed${log ? `; see ${log}` : ''}`, { cause: error });
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

export const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));
export const writeJSON = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
export const fileHash = file => createHash('sha256').update(readFileSync(file)).digest('hex');

export function directoryHash(directory) {
  const hash = createHash('sha256');
  function visit(relative) {
    const file = path.join(directory, relative);
    const stat = lstatSync(file);
    if (stat.isDirectory()) {
      for (const name of readdirSync(file).sort()) visit(path.join(relative, name));
    } else {
      hash.update(JSON.stringify([relative, stat.isSymbolicLink() ? 'link' : 'file']));
      hash.update(stat.isSymbolicLink() ? readlinkSync(file) : readFileSync(file));
    }
  }
  visit('');
  return hash.digest('hex');
}

export function sourceIdentity(requireClean = true, cwd = root) {
  const dirty = run('git', ['status', '--porcelain', '--untracked-files=all'], { cwd }) !== '';
  if (requireClean && dirty) throw new Error('Release requires a clean committed checkout, including untracked files.');
  return {
    commit: run('git', ['rev-parse', 'HEAD'], { cwd }),
    tree: run('git', ['rev-parse', 'HEAD^{tree}'], { cwd }),
    dirty,
  };
}

export function sameSource(expected, actual) {
  if (expected.dirty || actual.dirty || expected.commit !== actual.commit || expected.tree !== actual.tree) {
    throw new Error('Validation source differs from the clean release source.');
  }
}

// `argent run --json` returns the raw MCP result, while `argent e2e --json`
// returns its report directly.
export function argentTool(name, args = {}) {
  const result = JSON.parse(run('argent', ['run', name, '--args', JSON.stringify(args), '--json']));
  if (result.isError) throw new Error(JSON.stringify(result.content));
  const text = result.content?.find(item => item.type === 'text')?.text;
  return text ? JSON.parse(text) : result;
}

// argent's note that the screen held still except for a small spot (a caret, a fading system indicator). The launch
// test doesn't rely on that stillness: it waits for the Welcome button before it and checks the button again after.
const smallMotion = step => step.kind === 'idle' && !step.warnings?.length &&
  /^the screen settled, but a small part of it was still changing\b/.test(step.warning ?? '');

export function assertSmokeReport(report, name = 'qa-ios-release-launch') {
  const expected = ['script', 'launch', 'await', 'idle', 'assert'];
  if (report.ok !== true || report.e2eTest !== name || report.passed !== expected.length ||
      !Array.isArray(report.steps) || report.steps.length !== expected.length ||
      report.steps.some((step, index) => step.kind !== expected[index] || step.status !== 'pass' ||
        step.reason || ((step.warning || step.warnings?.length) && !smallMotion(step)))) {
    const said = (report.steps ?? []).filter(step => step.status !== 'pass' || step.reason || step.warning || step.warnings?.length)
      .map(step => `${step.kind} (${step.status}): ${step.reason ?? step.warning ?? step.warnings?.join('; ') ?? 'no reason given'}`);
    throw new Error(['Launch smoke test did not pass every step without warnings.', ...said].join('\n- '));
  }
}

// An optional `when` block whose guard didn't hold is skipped with its steps; nothing else may skip.
const optionalSkip = step => step.status === 'skip' &&
  ((step.kind === 'when' && /^condition not met/.test(step.reason ?? '')) || step.reason === 'when block skipped');

// argent gives a `when` block that ran a reason too ("condition met (...)"). That is the retry doing its job, not a
// problem; the steps inside it are checked like any other.
const ranOptional = step => step.kind === 'when' && step.status === 'pass' && /^condition met\b/.test(step.reason ?? '');
const journeyProblem = step => !optionalSkip(step) && (step.status !== 'pass' || (step.reason && !ranOptional(step)) ||
  (step.kind !== 'idle' && (step.warning || step.warnings?.length)));

export function assertJourneyReport(report, name) {
  const skipped = Array.isArray(report.steps) ? report.steps.filter(optionalSkip).length : 0;
  if (report.ok !== true || report.e2eTest !== name || !Array.isArray(report.steps) || report.steps.length < 3 ||
      report.passed + skipped !== report.steps.length || report.steps.some(journeyProblem)) {
    const bad = (Array.isArray(report.steps) ? report.steps : []).filter(journeyProblem)
      .map(step => `${step.name ?? step.kind} [${step.kind}] status=${step.status}` +
        `${step.reason ? ` reason=${JSON.stringify(step.reason)}` : ''}` +
        `${step.warning ? ` warning=${JSON.stringify(step.warning)}` : ''}` +
        `${step.warnings?.length ? ` warnings=${JSON.stringify(step.warnings)}` : ''}`);
    const summary = `ok=${report.ok} e2eTest=${report.e2eTest} (expected ${name}) passed=${report.passed} steps=${report.steps?.length}`;
    throw Error(['UI journey did not pass every recorded requirement.', summary, ...bad].join('\n- '));
  }
  // Idle can report cosmetic movement (e.g. a fading scroll indicator). Screen
  // identities and measured orientation are separate hard requirements.
}

export function appIdentity(app) {
  const info = JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', path.join(app, 'Info.plist')]));
  if (info.CFBundleIdentifier !== 'com.thumble.ios') throw new Error('Unexpected iOS bundle identifier.');
  if (!info.CFBundleShortVersionString || !info.CFBundleVersion) throw new Error('Missing app version or build number.');
  return {
    bundleId: info.CFBundleIdentifier,
    version: String(info.CFBundleShortVersionString),
    buildNumber: String(info.CFBundleVersion),
    platform: info.CFBundleSupportedPlatforms?.[0],
    bundleSha256: fileHash(path.join(app, 'main.jsbundle')),
    assetsSha256: directoryHash(path.join(app, 'assets')),
    sourceCommit: info.ThumbleSourceCommit,
    sourceTree: info.ThumbleSourceTree,
    lockSha256: info.ThumbleLockSHA256,
  };
}
