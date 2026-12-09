import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const port = Number(process.env.PORT ?? 4173);
const defaultDataDirectory = path.resolve(process.env.ECO_DATA_DIR ?? ".data");
const sessionStatuses = ["waiting", "active", "completed"];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function dataFile(directory) {
  return path.join(directory, "gaming-digital-twin.json");
}

export async function loadRecords(directory = defaultDataDirectory) {
  try {
    return JSON.parse(await readFile(dataFile(directory), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export async function saveRecords(records, directory = defaultDataDirectory) {
  await mkdir(directory, { recursive: true });
  const file = dataFile(directory);
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(records, null, 2), "utf8");
  await rename(temporary, file);
}

function send(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 64 * 1024) throw new HttpError(413, "request body is too large");
  }
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, "request body must be a JSON object");
  }
}

function text(value, field) {
  if (typeof value !== "string" || !value.trim()) throw new HttpError(400, `${field} is required`);
  return value.trim();
}

function positiveInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 1) throw new HttpError(400, `${field} must be a positive integer`);
  return value;
}

function playerCount(value, field = "players") {
  if (!Number.isSafeInteger(value) || value < 0) throw new HttpError(400, `${field} must be a non-negative integer`);
  return value;
}

function serverRecord(records, id) {
  const server = records.find((item) => item.id === id);
  if (!server) throw new HttpError(404, "server not found");
  return server;
}

function occupancy(server) {
  return server.sessions
    .filter((session) => session.status !== "completed")
    .reduce((total, session) => total + session.players, 0);
}

function liveSessions(server) {
  return server.sessions.filter((session) => session.status !== "completed");
}

function snapshot(server) {
  const active = liveSessions(server);
  const players = occupancy(server);
  return {
    ...server,
    sessions: server.sessions,
    liveSessionCount: active.length,
    onlinePlayers: players,
    availablePlayers: server.maxPlayers - players,
    availableSessions: server.maxSessions - active.length,
  };
}

export function createApp({ dataDirectory = defaultDataDirectory } = {}) {
  let writes = Promise.resolve();
  const mutate = (operation) => {
    const next = writes.then(async () => {
      const records = await loadRecords(dataDirectory);
      const result = await operation(records);
      await saveRecords(records, dataDirectory);
      return result;
    });
    writes = next.catch(() => {});
    return next;
  };

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      const parts = url.pathname.split("/").filter(Boolean);
      if (request.method === "GET" && url.pathname === "/health") {
        return send(response, 200, { status: "ok", service: "eco-gaming-digital-twin" });
      }
      if (request.method === "GET" && url.pathname === "/snapshot") {
        const servers = (await loadRecords(dataDirectory)).map(snapshot);
        const onlinePlayers = servers.reduce((total, server) => total + server.onlinePlayers, 0);
        return send(response, 200, {
          servers,
          serverCount: servers.length,
          onlinePlayers,
          playerCapacity: servers.reduce((total, server) => total + server.maxPlayers, 0),
        });
      }
      if (parts[0] !== "servers") throw new HttpError(404, "not found");
      if (parts.length === 1 && request.method === "GET") {
        return send(response, 200, { servers: (await loadRecords(dataDirectory)).map(snapshot) });
      }
      if (parts.length === 1 && request.method === "POST") {
        const body = await readBody(request);
        const id = text(body.id, "id");
        const region = text(body.region, "region");
        const maxPlayers = positiveInteger(body.maxPlayers, "maxPlayers");
        const maxSessions = positiveInteger(body.maxSessions, "maxSessions");
        return send(response, 201, await mutate((records) => {
          if (records.some((item) => item.id === id)) throw new HttpError(409, "server id already exists");
          const server = { id, region, maxPlayers, maxSessions, sessions: [] };
          records.push(server);
          return snapshot(server);
        }));
      }
      if (parts.length < 2) throw new HttpError(404, "not found");
      let id;
      try {
        id = decodeURIComponent(parts[1]);
      } catch {
        throw new HttpError(400, "invalid server id");
      }
      if (parts.length === 2 && request.method === "GET") {
        return send(response, 200, snapshot(serverRecord(await loadRecords(dataDirectory), id)));
      }
      if (parts.length === 3 && parts[2] === "sessions" && request.method === "POST") {
        const body = await readBody(request);
        const sessionId = text(body.id, "id");
        const players = playerCount(body.players);
        if (players === 0) throw new HttpError(400, "new sessions must have at least one player");
        const status = body.status ?? "active";
        if (!sessionStatuses.slice(0, 2).includes(status)) throw new HttpError(400, "status must be waiting or active");
        return send(response, 201, await mutate((records) => {
          const server = serverRecord(records, id);
          if (server.sessions.some((session) => session.id === sessionId)) {
            throw new HttpError(409, "session id already exists on this server");
          }
          if (liveSessions(server).length >= server.maxSessions) throw new HttpError(409, "server session limit reached");
          if (occupancy(server) + players > server.maxPlayers) throw new HttpError(409, "server player capacity exceeded");
          const session = { id: sessionId, players, status, createdAt: new Date().toISOString() };
          server.sessions.push(session);
          return { server: snapshot(server), session };
        }));
      }
      if (parts.length === 4 && parts[2] === "sessions" && request.method === "PATCH") {
        const body = await readBody(request);
        let sessionId;
        try {
          sessionId = decodeURIComponent(parts[3]);
        } catch {
          throw new HttpError(400, "invalid session id");
        }
        return send(response, 200, await mutate((records) => {
          const server = serverRecord(records, id);
          const session = server.sessions.find((item) => item.id === sessionId);
          if (!session) throw new HttpError(404, "session not found");
          if (session.status === "completed") throw new HttpError(409, "completed sessions are immutable");
          if (body.players !== undefined) session.players = playerCount(body.players);
          if (body.status !== undefined) {
            if (!sessionStatuses.includes(body.status)) throw new HttpError(400, "invalid session status");
            const allowed = (session.status === "waiting" && ["waiting", "active"].includes(body.status))
              || (session.status === "active" && ["active", "completed"].includes(body.status));
            if (!allowed) throw new HttpError(409, "invalid session status transition");
            session.status = body.status;
          }
          if (session.status === "completed") session.players = 0;
          if (occupancy(server) > server.maxPlayers) throw new HttpError(409, "server player capacity exceeded");
          return { server: snapshot(server), session };
        }));
      }
      throw new HttpError(404, "not found");
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      send(response, status, { error: error instanceof Error ? error.message : "internal error" });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`eco-gaming-digital-twin listening on http://127.0.0.1:${port}`);
  });
}
