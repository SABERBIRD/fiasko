// A small sealed lesson for API tests: one written question, one learner.
// site is localkit's site(): the teacher's device and the learners' links.
import kit from "./testkit.js";
export async function sealedLesson(
  site,
  teacherKey = "Fiasko-Test-Key-01",
  extra = {},
) {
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
  const res = await site("/api/teacher/runs", {
    method: "POST",
    body: JSON.stringify(request),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  const join = async (b = {}, headers = {}) =>
    site("/api/join", {
      method: "POST",
      headers,
      body: JSON.stringify({ link: request.link, ...b }),
    });
  const first = await (await join()).json();
  if (!first.student) throw Error(first.error);
  const bundle = await kit.openStudentBundle(runKey, first.student);
  const publicKey = await kit.importPublicKey(bundle.publicKey);
  const seat = bundle.roster[0].seat;
  const key = (await kit.newAttemptKey(publicKey)).box;
  return {
    id: runId,
    link: request.link,
    vault,
    bundle,
    seat,
    key,
    join,
    runKey,
  };
}
