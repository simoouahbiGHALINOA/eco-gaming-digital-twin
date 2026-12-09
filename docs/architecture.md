# Architecture

The digital twin keeps server configuration and session observations in one state document. Each server declares a region, player capacity, and maximum concurrent live sessions. A session is associated with exactly one server and has a player count and lifecycle state.

The key capacity invariant is:

`sum(players for live sessions) ≤ maxPlayers`

The twin also enforces `live session count ≤ maxSessions`. Completed sessions remain in the record for history but do not consume either limit; they cannot be modified or reopened. `GET /snapshot` derives online player, available player, and available session counts from persisted state rather than maintaining redundant counters.

Mutations are serialized per process and persisted through atomic JSON-file replacement in `ECO_DATA_DIR` (default `.data`). This keeps the standalone sample deterministic but is not a substitute for shared transactional storage in a multi-instance deployment.

## Routes

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Liveness check |
| `GET` | `/snapshot` | Aggregate snapshot of all servers |
| `GET` | `/servers` | List servers with derived capacity |
| `POST` | `/servers` | Register a bounded server |
| `GET` | `/servers/{id}` | Read one server and its sessions |
| `POST` | `/servers/{id}/sessions` | Add a session within available limits |
| `PATCH` | `/servers/{id}/sessions/{sessionId}` | Update players or advance the session |
