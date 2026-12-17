import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const monitor = fileURLToPath(new URL('../scripts/health-monitor.mjs', import.meta.url));
const exec = promisify(execFile);

test(
  'an independent monitor records outage, restart, loss of coverage and recovery',
  { timeout: 20_000 },
  async (t) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'zandaka-monitor-'));
    let mode = 'ok';
    const requests = { web: 0, api: 0 };
    const server = createServer((req, res) => {
      assert.equal(req.method, 'GET');
      assert.ok(req.url === '/' || req.url === '/api/health');
      const id = req.url === '/' ? 'web' : 'api';
      requests[id]++;
      if (mode === 'network') return req.socket.destroy();
      if (mode === 'timeout') {
        // A response that never finishes must respect the same deadline as an absent one.
        if (id === 'api') res.writeHead(200, { 'Content-Type': 'application/json' }).flushHeaders();
        return;
      }
      if (mode === 'http_5xx') {
        res.writeHead(503).end('Private fixture body');
      } else if (mode === 'redirect') {
        res.writeHead(302, { Location: '/unexpected' }).end();
      } else if (id === 'api') {
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() }));
      } else {
        res.writeHead(200).end('<html><title>Fixture</title></html>');
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const config = path.join(dir, 'config.json');
    const state = path.join(dir, 'state.json');
    let child;
    async function stop() {
      if (!child) return;
      if (child.exitCode === null && child.signalCode === null) {
        const closed = once(child, 'exit');
        child.kill();
        await closed;
      }
      child = undefined;
    }
    t.after(async () => {
      await stop();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await rm(dir, { recursive: true, force: true });
    });
    await writeFile(
      config,
      JSON.stringify({
        web: origin + '/',
        api: origin + '/api/health',
        intervalMs: 400,
        timeoutMs: 150,
        stateFile: 'state.json',
      }),
    );
    async function status() {
      const { stdout } = await exec(process.execPath, [monitor, 'status', config]);
      return JSON.parse(stdout);
    }
    async function until(condition) {
      const deadline = performance.now() + 4000;
      do {
        if (child && child.exitCode !== null) assert.fail('Monitor exited early');
        const data = await readFile(state, 'utf8').then(JSON.parse, (error) => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (data && condition(data)) return data;
        await wait(15);
      } while (performance.now() < deadline);
      assert.fail('Expected observation was not recorded');
    }
    const start = () => {
      child = spawn(process.execPath, [monitor, 'run', config], {
        stdio: 'ignore',
        windowsHide: true,
      });
    };
    assert.equal((await status()).coverage, 'unknown');
    start();
    await until(({ targets }) => targets.web.result === 'ok' && targets.api.result === 'ok');
    const healthy = await status();
    assert.equal(healthy.coverage, 'recent');
    assert.equal(healthy.events.length, 0);

    mode = 'http_5xx';
    const first = await until(({ targets }) => targets.web.result === 'http_5xx');
    assert.equal(first.targets.api.failures, 1);
    assert.equal(first.events.length, 0);
    const outage = await until(({ events }) => events.length === 2);
    assert.deepEqual(
      outage.events.map(({ event, target, result }) => [event, target, result]),
      [
        ['opened', 'web', 'http_5xx'],
        ['opened', 'api', 'http_5xx'],
      ],
    );
    for (let cycle = 0, last = outage.heartbeatAt; cycle < 3; cycle++) {
      const next = await until(({ heartbeatAt }) => heartbeatAt > last);
      assert.deepEqual(next.events, outage.events);
      last = next.heartbeatAt;
    }
    mode = 'network';
    const network = await until(({ targets }) => targets.api.result === 'network');
    assert.deepEqual(network.events, outage.events);
    mode = 'timeout';
    const timed = await until(({ targets }) => targets.api.result === 'timeout');
    assert.equal(timed.targets.web.result, 'timeout');
    assert.deepEqual(timed.events, outage.events);

    await stop();
    const stopped = await status();
    await wait(1050);
    const stale = await status();
    assert.equal(stale.coverage, 'unknown');
    assert.equal(stale.heartbeatAt, stopped.heartbeatAt);
    assert.deepEqual(stale.events, outage.events);
    start();
    await until(({ heartbeatAt }) => heartbeatAt > stale.heartbeatAt);
    assert.deepEqual((await status()).events, outage.events);
    mode = 'ok';
    const recovered = await until(({ events }) => events.length === 4);
    for (const [index, id] of ['web', 'api'].entries()) {
      assert.equal(recovered.targets[id].incident, null);
      assert.equal(recovered.events[index + 2].event, 'recovered');
      assert.equal(recovered.events[index + 2].incidentId, outage.events[index].incidentId);
    }
    mode = 'redirect';
    await until(({ targets }) => targets.api.result === 'unexpected_http');
    await stop();
    const serialized = await readFile(state, 'utf8');
    assert.ok(!serialized.includes(origin) && !serialized.includes('Private fixture body'));
    assert.ok(requests.web >= 10 && requests.api >= 10);
  },
);
