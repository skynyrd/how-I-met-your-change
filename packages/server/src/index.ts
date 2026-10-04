// @himyc/server — the local engine: HTTP API, jobs, SSE (Epic 02) and its hardening (Epic 13).
export { createApp } from "./app";
export { doctor, recentCalls } from "./doctor";
export { Engine, type EngineOptions, type GenerateOptions, type PreparedChange } from "./engine";
export { type Job, JobRunner, toApiError } from "./jobs";
export { QuestionRunner } from "./questions";
export { guard, sameToken, securityHeaders } from "./security";
export { newToken, type RunningServer, type StartOptions, startServer } from "./server";
export { serveWeb } from "./static";
