// A small sealed lesson for API tests: one written question, one learner.
import kit from "./testkit.js";
export async function sealedLesson(origin, cookie, teacherKey, extra = {}) {
  const { vault } = await kit.createVault(teacherKey);
  const runId = crypto.randomUUID();
  const { request, runKey } = await kit.prepareRun({
    runId,
    test: { id: "t", name: "Вправа", questions: ["q"] },
    questions: {
      q: {
        type: "written",
        prompt: "Поясніть вибір",
        options: [],
        correct: [],
      },
    },
    cls: {
      id: "c",
      name: "8-А",
      students: [{ id: "s", name: "Анна Приклад" }],
    },
    options: { minutes: 10, ...extra },
    vault,
  });
  const res = await fetch(origin + "/api/teacher/runs", {
    method: "POST",
    headers: { origin, cookie },
    body: JSON.stringify(request),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  const join = async (b = {}, headers = {}) =>
    fetch(origin + "/api/join", {
      method: "POST",
      headers: { origin, ...headers },
      body: JSON.stringify({ link: request.link, ...b }),
    });
  const first = await (await join()).json();
  const bundle = await kit.openStudentBundle(runKey, first.student);
  const publicKey = await kit.importPublicKey(bundle.publicKey);
  const seat = bundle.roster[0].seat;
  const key = (await kit.newAttemptKey(publicKey)).box;
  return { id: runId, link: request.link, vault, bundle, seat, key, join };
}
