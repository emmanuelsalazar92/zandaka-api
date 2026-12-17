import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const ids = ['web', 'api'];
const confirmationCount = 2;
const historyLimit = 100;

function readConfig(file, data) {
  const urls = Object.fromEntries(
    ids.map((id) => {
      const url = new URL(data[id]);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        (id === 'api' && !['/api/health', '/health'].includes(url.pathname))
      )
        throw new Error('Invalid target');
      return [id, url.href];
    }),
  );
  const intervalMs = data.intervalMs ?? 60_000;
  const timeoutMs = data.timeoutMs ?? 5_000;
  if (
    !Number.isSafeInteger(intervalMs) ||
    intervalMs < 100 ||
    intervalMs > 3_600_000 ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 10 ||
    timeoutMs >= intervalMs ||
    typeof data.stateFile !== 'string' ||
    !data.stateFile.trim()
  )
    throw new Error('Invalid interval or state path');
  const stateFile = path.resolve(path.dirname(file), data.stateFile);
  if (stateFile === path.resolve(file)) throw new Error('State file must be separate from config');
  const fingerprint = createHash('sha256').update(JSON.stringify(urls)).digest('hex');
  return { urls, intervalMs, timeoutMs, stateFile, fingerprint };
}

async function checkLiveness(response) {
  const reader = response.body?.getReader();
  if (!reader) return false;
  const decoder = new TextDecoder();
  let raw = '';
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 2048) return false;
      raw += decoder.decode(chunk.value, { stream: true });
    }
    try {
      const body = JSON.parse(raw + decoder.decode());
      return (
        body?.status === 'ok' &&
        typeof body.timestamp === 'string' &&
        Number.isFinite(Date.parse(body.timestamp))
      );
    } catch {
      return false;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

async function probe(id, url, timeoutMs, stop) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any([stop, timeout]);
  let result;
  try {
    const response = await fetch(url, { redirect: 'manual', cache: 'no-store', signal });
    if (id === 'api' && response.ok) {
      result = (await checkLiveness(response)) ? 'ok' : 'invalid_liveness';
    } else {
      void response.body?.cancel().catch(() => {});
      result = response.ok ? 'ok' : response.status >= 500 ? 'http_5xx' : 'unexpected_http';
    }
  } catch (error) {
    result = timeout.aborted
      ? 'timeout'
      : ['ENOTFOUND', 'EAI_AGAIN'].includes(error?.cause?.code)
        ? 'dns'
        : 'network';
  }
  return { result, checkedAt: new Date().toISOString() };
}

function update(state, id, observation) {
  const prior = state.targets[id];
  const failures =
    observation.result === 'ok' ? 0 : Math.min(confirmationCount, (prior?.failures ?? 0) + 1);
  let incident = prior?.incident ?? null;
  if (!incident && failures === confirmationCount) {
    incident = { id: randomUUID(), openedAt: observation.checkedAt };
    state.events.push({ event: 'opened', target: id, incidentId: incident.id, ...observation });
  } else if (incident && observation.result === 'ok') {
    state.events.push({ event: 'recovered', target: id, incidentId: incident.id, ...observation });
    incident = null;
  }
  state.targets[id] = { ...observation, failures, incident };
}

async function load(config) {
  try {
    const state = JSON.parse(await readFile(config.stateFile, 'utf8'));
    if (
      state.version !== 1 ||
      state.fingerprint !== config.fingerprint ||
      !Number.isFinite(Date.parse(state.heartbeatAt)) ||
      !state.targets ||
      !Array.isArray(state.events)
    )
      throw new Error('State does not match config');
    return state;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    return {
      version: 1,
      fingerprint: config.fingerprint,
      heartbeatAt: null,
      targets: {},
      events: [],
    };
  }
}

async function save(file, state) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function run(config, state) {
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    while (!stop.signal.aborted) {
      const started = performance.now();
      const results = await Promise.all(
        ids.map((id) => probe(id, config.urls[id], config.timeoutMs, stop.signal)),
      );
      if (stop.signal.aborted) break;
      for (const [index, id] of ids.entries()) update(state, id, results[index]);
      state.heartbeatAt = new Date().toISOString();
      state.events = state.events.slice(-historyLimit);
      await save(config.stateFile, state);
      await wait(Math.max(0, config.intervalMs - (performance.now() - started)), undefined, {
        signal: stop.signal,
      });
    }
  } catch (error) {
    if (!stop.signal.aborted || error?.name !== 'AbortError') throw error;
  } finally {
    process.removeListener('SIGINT', cancel);
    process.removeListener('SIGTERM', cancel);
  }
}

const [command, file, ...extra] = process.argv.slice(2);
if (!['run', 'status'].includes(command) || !file || extra.length) {
  process.stderr.write('Usage: node scripts/health-monitor.mjs <run|status> <config.json>\n');
  process.exitCode = 2;
} else {
  try {
    const config = readConfig(file, JSON.parse(await readFile(file, 'utf8')));
    const state = await load(config);
    if (command === 'run') {
      await run(config, state);
    } else {
      const age = state.heartbeatAt ? Date.now() - Date.parse(state.heartbeatAt) : Infinity;
      const coverage =
        age >= 0 && age <= 2 * config.intervalMs + config.timeoutMs ? 'recent' : 'unknown';
      const { heartbeatAt, targets, events } = state;
      process.stdout.write(
        JSON.stringify({ coverage, heartbeatAt, targets, events }, null, 2) + '\n',
      );
    }
  } catch {
    process.stderr.write('Monitor could not read its configuration or store its local state.\n');
    process.exitCode = 1;
  }
}
