// Imported first by the offline page (reader.tsx), before @himyc/schema loads Zod.
// Zod probes `new Function("")` when it builds object schemas. The offline page's
// CSP forbids eval, and browsers report the blocked probe as a violation even
// though Zod catches it — so tell Zod not to try (it then parses without JIT).
const g = globalThis as { __zod_globalConfig?: Record<string, unknown> };
g.__zod_globalConfig = { ...g.__zod_globalConfig, jitless: true };
