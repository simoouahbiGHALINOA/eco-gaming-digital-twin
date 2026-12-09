import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { createApp } from "../src/server.mjs";

async function withServer(run) {
  const dataDirectory = path.join("test", `.runtime-test-data-${randomUUID()}`);
  await mkdir(dataDirectory, { recursive: true });
  const server = createApp({ dataDirectory });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDirectory, { recursive: true, force: true });
  }
}

async function json(url, options) {
  const response = await fetch(url, options);
  return { status: response.status, body: await response.json() };
}

const post = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const patch = (body) => ({ ...post(body), method: "PATCH" });

test("server twin enforces player and session bounds and frees capacity on completion", async () => {
  await withServer(async (base) => {
    const created = await json(`${base}/servers`, post({
      id: "eu-1", region: "eu-west", maxPlayers: 10, maxSessions: 1,
    }));
    assert.equal(created.status, 201);
    assert.equal(created.body.availablePlayers, 10);
    assert.equal((await json(`${base}/servers/eu-1/sessions`, post({ id: "match-1", players: 6 }))).status, 201);

    assert.equal((await json(`${base}/servers/eu-1/sessions`, post({ id: "match-2", players: 1 }))).status, 409);
    assert.equal((await json(`${base}/servers/eu-1/sessions/match-1`, patch({ players: 11 }))).status, 409);
    const completed = await json(`${base}/servers/eu-1/sessions/match-1`, patch({ status: "completed" }));
    assert.equal(completed.body.session.players, 0);
    assert.equal(completed.body.server.availablePlayers, 10);
    assert.equal((await json(`${base}/servers/eu-1/sessions/match-2`, patch({ players: 2 }))).status, 404);
    const replacement = await json(`${base}/servers/eu-1/sessions`, post({ id: "match-2", players: 2 }));
    assert.equal(replacement.status, 201);

    const snapshot = await json(`${base}/snapshot`);
    assert.equal(snapshot.body.serverCount, 1);
    assert.equal(snapshot.body.onlinePlayers, 2);
    assert.equal(snapshot.body.servers[0].liveSessionCount, 1);
  });
});

test("session transitions and server limits reject invalid inputs", async () => {
  await withServer(async (base) => {
    assert.equal((await json(`${base}/servers`, post({
      id: "bad", region: "eu", maxPlayers: 0, maxSessions: 1,
    }))).status, 400);
    await json(`${base}/servers`, post({ id: "eu", region: "eu", maxPlayers: 3, maxSessions: 2 }));
    await json(`${base}/servers/eu/sessions`, post({ id: "waiting", players: 2, status: "waiting" }));
    assert.equal((await json(`${base}/servers/eu/sessions/waiting`, patch({ status: "completed" }))).status, 409);
    assert.equal((await json(`${base}/servers/eu/sessions/waiting`, patch({ status: "active" }))).body.session.status, "active");
    assert.equal((await json(`${base}/servers/eu/sessions/waiting`, patch({ status: "completed" }))).body.session.status, "completed");
    assert.equal((await json(`${base}/servers/eu/sessions/waiting`, patch({ players: 1 }))).status, 409);
  });
});
