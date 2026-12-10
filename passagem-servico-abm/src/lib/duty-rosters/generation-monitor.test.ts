import assert from "node:assert/strict";
import test from "node:test";
import {
  monitorGenerationJob,
  type GenerationJobResponse,
} from "@/lib/duty-rosters/generation-monitor";

const jobId = "c8b7b1ea-27b4-4a0f-917f-c189ca357255";
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function jobResponse(status: GenerationJobResponse["status"]) {
  return Response.json({
    data: {
      id: jobId,
      status,
      ...(status === "failed" ? { error: "Falha informada pelo motor." } : {}),
      ...(status === "completed" ? {
        result: {
          status: "NO_VALID_SCALE", pocStatus: "NOT_RUN", engineStatus: "NOT_RUN",
          mode: "certified", period: { startDate: "2026-11-13", endDate: "2026-11-22" },
          days: [], counts: [], lastCertifiedPhase: 0, phaseStatuses: {},
          diagnostics: [], warnings: [], timingsSeconds: {},
        },
      } : {}),
    },
  });
}

function harness(responses: Array<Response | Error>) {
  const requests: Array<{ url: string; signal: AbortSignal | null | undefined }> = [];
  const jobs: GenerationJobResponse[] = [];
  const errors: Array<{ message: string; retrying: boolean }> = [];
  const missing: string[] = [];
  const timers: Array<{ callback: () => void; cancelled: boolean; delayMs: number }> = [];
  const dependencies = {
    fetch: (async (url, init) => {
      requests.push({ url: String(url), signal: init?.signal });
      const response = responses.shift();
      if (response instanceof Error) throw response;
      if (!response) throw new Error("Unexpected extra request");
      return response;
    }) as typeof fetch,
    schedule(callback: () => void, delayMs: number) {
      const timer = { callback, cancelled: false, delayMs };
      timers.push(timer);
      return () => { timer.cancelled = true; };
    },
  };
  const callbacks = {
    onJob: (job: GenerationJobResponse) => { jobs.push(job); },
    onError: (message: string, retrying: boolean) => { errors.push({ message, retrying }); },
    onMissing: (message: string) => { missing.push(message); },
  };
  return {
    requests, jobs, errors, missing, timers,
    start: () => monitorGenerationJob(jobId, callbacks, dependencies),
    async next() {
      const timer = timers.shift();
      assert.ok(timer && !timer.cancelled, "deve haver uma nova consulta agendada");
      timer.callback();
      await flush();
    },
  };
}

test("recupera falha temporária consultando a mesma tarefa até a conclusão", async () => {
  const state = harness([
    jobResponse("running"), new TypeError("Conexão interrompida"),
    jobResponse("running"), jobResponse("completed"),
  ]);
  const stop = state.start();
  try {
    await flush();
    await state.next();
    assert.equal(state.errors[0].retrying, true);
    assert.equal(state.missing.length, 0);
    await state.next();
    await state.next();
    assert.deepEqual(state.jobs.map((job) => job.status), ["running", "running", "completed"]);
    assert.equal(new Set(state.requests.map(({ url }) => url)).size, 1);
    assert.equal(state.timers.length, 0);
  } finally { stop(); }
});

test("pausa após três falhas e permite retomar a mesma tarefa sem gerar outra", async () => {
  const state = harness([
    new TypeError("offline"), new TypeError("offline"), new TypeError("offline"),
    jobResponse("completed"),
  ]);
  const stop = state.start();
  await flush();
  await state.next();
  await state.next();
  assert.deepEqual(state.errors.map(({ retrying }) => retrying), [true, true, false]);
  assert.match(state.errors[2].message, /Retomar acompanhamento/);
  assert.equal(state.missing.length, 0);
  assert.equal(state.timers.length, 0);
  stop();
  const stopResumed = state.start();
  try {
    await flush();
    assert.equal(state.jobs[0].status, "completed");
    assert.equal(new Set(state.requests.map(({ url }) => url)).size, 1);
  } finally { stopResumed(); }
});

test("reinicia a contagem de falhas depois de uma consulta bem-sucedida", async () => {
  const state = harness([
    new Error("offline"), new Error("offline"), jobResponse("running"),
    new Error("offline"), jobResponse("failed"),
  ]);
  const stop = state.start();
  try {
    await flush();
    for (let index = 0; index < 4; index += 1) await state.next();
    assert.ok(state.errors.every(({ retrying }) => retrying));
    assert.equal(state.jobs.at(-1)?.status, "failed");
    assert.equal(state.timers.length, 0);
  } finally { stop(); }
});

test("encerra o acompanhamento de tarefa expirada e permite limpar seu identificador", async () => {
  const state = harness([new Response("Tarefa expirada", { status: 404 })]);
  const stop = state.start();
  try {
    await flush();
    assert.equal(state.missing.length, 1);
    assert.equal(state.errors.length, 0);
    assert.equal(state.timers.length, 0);
  } finally { stop(); }
});

test("repete erros HTTP temporários sem descartar a tarefa", async () => {
  const state = harness([new Response("Unavailable", { status: 503 }), jobResponse("completed")]);
  const stop = state.start();
  try {
    await flush();
    assert.equal(state.errors[0].retrying, true);
    await state.next();
    assert.equal(state.jobs[0].status, "completed");
    assert.equal(state.missing.length, 0);
  } finally { stop(); }
});

test("não aceita tarefa concluída sem resultado nem segue consultando para sempre", async () => {
  const invalid = () => Response.json({ data: { id: jobId, status: "completed" } });
  const state = harness([invalid(), invalid(), invalid()]);
  const stop = state.start();
  try {
    await flush();
    await state.next();
    await state.next();
    assert.equal(state.jobs.length, 0);
    assert.equal(state.errors.at(-1)?.retrying, false);
    assert.equal(state.timers.length, 0);
  } finally { stop(); }
});

test("ao sair da tela cancela a consulta e ignora respostas tardias", async () => {
  const state = harness([jobResponse("completed")]);
  const stop = state.start();
  stop();
  await flush();
  assert.equal(state.requests[0].signal?.aborted, true);
  assert.deepEqual(state.jobs, []);
  assert.deepEqual(state.errors, []);
  assert.equal(state.timers.length, 0);
});

test("ao sair da tela cancela a próxima consulta agendada", async () => {
  const state = harness([jobResponse("running")]);
  const stop = state.start();
  await flush();
  stop();
  assert.equal(state.timers.length, 1);
  assert.equal(state.timers[0].cancelled, true);
});
