# eco-gaming-digital-twin

A bounded game-server and session digital twin built with Node.js 22. It tracks configured regions, live sessions, online players, and capacity while rejecting updates that exceed the server's declared limits.

## Run and validate

```powershell
npm ci
npm start
```

```powershell
npm run lint
npm test
npm run build
```

The service binds to `127.0.0.1:4173` by default. Use `PORT` and `ECO_DATA_DIR` to configure the listener and JSON state location.

## API

- `GET /health`
- `GET /snapshot` — aggregate server, online-player, and configured-capacity totals
- `GET /servers` and `GET /servers/{id}` — current bounded twin state
- `POST /servers` with `id`, `region`, `maxPlayers`, and `maxSessions`
- `POST /servers/{id}/sessions` with `id`, `players`, and optional `status` (`waiting` or `active`)
- `PATCH /servers/{id}/sessions/{sessionId}` with `players` and/or a valid next `status`

Example:

```powershell
curl.exe -H "Content-Type: application/json" -d "{\"id\":\"eu-west-1\",\"region\":\"eu-west\",\"maxPlayers\":100,\"maxSessions\":20}" http://127.0.0.1:4173/servers
curl.exe -H "Content-Type: application/json" -d "{\"id\":\"match-42\",\"players\":8}" http://127.0.0.1:4173/servers/eu-west-1/sessions
curl.exe http://127.0.0.1:4173/snapshot
```

Sessions progress from `waiting` to `active` to `completed`; completed sessions are immutable and release their capacity. See [architecture](docs/architecture.md) for invariants and persistence details.
