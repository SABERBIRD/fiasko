import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { start } from "./dev.js";

// Waits for the next JSON message that matches.
function next(ws, match, timeout = 15000, label = "message") {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("no " + label)), timeout);
    const on = (e) => {
      if (typeof e.data !== "string" || e.data === "pong") return;
      const m = JSON.parse(e.data);
      if (!match(m)) return;
      clearTimeout(timer);
      ws.removeEventListener("message", on);
      resolve(m);
    };
    ws.addEventListener("message", on);
  });
}

// Pushes can race with the socket opening; ask again until it matches.
async function presenceWhere(teacher, match) {
  for (let i = 0; i < 20; i++) {
    const got = next(teacher, (m) => m.t === "presence" && match(m), 1000);
    teacher.send(JSON.stringify({ t: "presence" }));
    try {
      return await got;
    } catch {}
  }
  throw Error("presence never matched");
}
test("one WebSocket per class: same answers as HTTP, presence and pushes", async (t) => {
  const password = randomBytes(32).toString("hex");
  const mf = await start(password);
  t.after(() => mf.dispose());
  const { origin } = await mf.ready;
  const login = await fetch(origin + "/api/teacher/session", {
    method: "POST",
    headers: { origin },
    body: JSON.stringify({
      proof: createHash("sha256").update(password).digest("hex"),
    }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const write = async (path, b, method = "POST") => {
    const res = await fetch(origin + "/api/teacher/" + path, {
      method,
      headers: { origin, cookie },
      body: JSON.stringify(b),
    });
    const data = await res.json();
    assert.ok(res.ok, path + " " + data.error);
    return data;
  };
  const { id: q } = await write("questions", {
    type: "written",
    prompt: "Поясніть вибір",
    folder: ["Навчання"],
    tags: [],
    options: [],
    correct: [],
  });
  const { id: testId } = await write("tests", {
    name: "Вправа",
    pools: [
      {
        name: "Текст",
        type: "written",
        include: [q],
        exclude: [],
        required: [],
        draw: 1,
        folder: [],
        tags: [],
      },
    ],
  });
  const { id: classId } = await write("classes", {
    name: "8-А",
    students: [{ name: "Анна Приклад", label: "Анна П." }],
  });
  const { id, link } = await write("runs", {
    classId,
    testId,
    minutes: 10,
    limit: 1,
  });
  const join = (b) =>
    fetch(origin + "/api/join", {
      method: "POST",
      headers: { origin },
      body: JSON.stringify({ link, ...b }),
    }).then((r) => r.json());
  const { roster } = await join({});
  const { token } = await join({ seat: roster[0].seat });

  const upgrade = async (path, headers) => {
    const res = await mf.dispatchFetch(origin + path, {
      headers: { Upgrade: "websocket", origin, ...headers },
    });
    return res;
  };
  // Wrong token, missing origin, agents: refused before any socket opens.
  assert.equal(
    (
      await upgrade("/api/attempt/socket", {
        "Sec-WebSocket-Protocol": "fiasko, " + "0".repeat(72),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await mf.dispatchFetch(origin + "/api/attempt/socket", {
        headers: {
          Upgrade: "websocket",
          "Sec-WebSocket-Protocol": "fiasko, " + token,
        },
      })
    ).status,
    403,
  );
  assert.equal(
    (await upgrade("/api/teacher/runs/" + id + "/socket", {})).status,
    401,
  );

  const teacherRes = await upgrade("/api/teacher/runs/" + id + "/socket", {
    cookie,
  });
  assert.equal(teacherRes.status, 101);
  const teacher = teacherRes.webSocket;
  teacher.accept();
  const firstPresence = next(teacher, (m) => m.t === "presence");
  teacher.send(JSON.stringify({ t: "presence" }));
  const first = await firstPresence;
  assert.deepEqual(first.seen, {});

  const studentRes = await upgrade("/api/attempt/socket", {
    "Sec-WebSocket-Protocol": "fiasko, " + token,
  });
  assert.equal(studentRes.status, 101);
  assert.equal(studentRes.headers.get("sec-websocket-protocol"), "fiasko");
  const student = studentRes.webSocket;
  student.accept();
  const online = await presenceWhere(
    teacher,
    (m) => Object.keys(m.seen).length === 1,
  );
  const attempt = Object.keys(online.seen)[0];

  // A request over the socket gets exactly what HTTP returns.
  const http = await (
    await fetch(origin + "/api/attempt", {
      method: "POST",
      headers: { origin },
      body: JSON.stringify({ token }),
    })
  ).json();
  const changed = next(teacher, (m) => m.t === "changed", 15000, "changed");
  student.send(JSON.stringify({ t: "request", id: 7, body: { token } }));
  const reply = await next(student, (m) => m.t === "reply", 15000, "reply 7");
  assert.equal(reply.id, 7);
  assert.equal(reply.status, 200);
  assert.equal(reply.data.state, http.state);
  assert.equal((await changed).attempt, attempt);

  // The teacher starts the test: the student's page is told at once.
  const poke = next(student, (m) => m.t === "poke", 15000, "poke");
  await write("runs/" + id, { action: "start" }, "PATCH");
  await poke;
  student.send(JSON.stringify({ t: "request", id: 8, body: { token } }));
  assert.equal(
    (await next(student, (m) => m.t === "reply" && m.id === 8)).data.state,
    "active",
  );

  // Pings are answered without waking the room.
  const pong = new Promise((resolve) =>
    student.addEventListener("message", (e) => e.data === "pong" && resolve()),
  );
  student.send("ping");
  await pong;

  student.close(1000, "done");
  await presenceWhere(teacher, (m) => Object.keys(m.seen).length === 0);
  teacher.close(1000, "done");
});
