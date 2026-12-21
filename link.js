// Learners' pages and the teacher's page talk directly (docs/local-first.md).
// Both connect to the meeting point (meet.js) first; through it they agree on
// a direct WebRTC data channel. Until that channel is open, or if a network
// blocks it, messages keep going through the meeting point. Messages are
// JSON objects with a "t" field; long ones are cut into parts that fit any
// channel and joined again on the other side.
const partSize = 16000;
function framer(deliver) {
  const pending = new Map();
  let next = 0;
  return {
    // Returns the strings to send for one message.
    frames(message) {
      const text = JSON.stringify(message);
      if (text.length <= partSize) return [text];
      const id = ++next,
        n = Math.ceil(text.length / partSize);
      const out = [];
      for (let i = 0; i < n; i++)
        out.push(
          JSON.stringify({
            p: [id, i, n],
            s: text.slice(i * partSize, (i + 1) * partSize),
          }),
        );
      return out;
    },
    receive(text) {
      let m;
      try {
        m = JSON.parse(text);
      } catch {
        return;
      }
      if (!Array.isArray(m?.p)) return deliver(m);
      const [id, i, n] = m.p;
      if (!Number.isInteger(n) || n < 1 || n > 2000 || typeof m.s !== "string")
        return;
      let entry = pending.get(id);
      if (!entry || entry.n !== n) {
        entry = { n, got: 0, parts: [] };
        pending.set(id, entry);
      }
      if (entry.parts[i] === undefined) entry.got++;
      entry.parts[i] = m.s;
      if (entry.got < n) return;
      pending.delete(id);
      try {
        deliver(JSON.parse(entry.parts.join("")));
      } catch {}
    },
  };
}
// Meeting point address for a class link: a digest, so the link itself
// never reaches the server.
async function meetingOf(link) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("meet|" + link),
  );
  return Array.from(new Uint8Array(bytes), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
let iceSettings = null;
async function iceConfig() {
  if (iceSettings && iceSettings.until > Date.now()) return iceSettings.value;
  try {
    const res = await fetch("/api/ice", { credentials: "omit" });
    const data = await res.json();
    iceSettings = { value: data.iceServers, until: Date.now() + 1800000 };
  } catch {
    iceSettings = {
      value: [{ urls: "stun:stun.cloudflare.com:3478" }],
      until: Date.now() + 60000,
    };
  }
  return iceSettings.value;
}
function meetSocket(room, role, extra = "") {
  return new WebSocket(
    location.origin.replace(/^http/, "ws") +
      "/api/meet?room=" +
      room +
      "&role=" +
      role +
      extra,
  );
}
// One end of a direct channel. The side with "offer" starts the connection.
function peer(sendSignal, onFrame, onOpen, onClose) {
  const p = { pc: null, dc: null, open: false, closed: false };
  const attach = (dc) => {
    p.dc = dc;
    dc.onopen = () => {
      p.open = true;
      onOpen?.();
    };
    dc.onmessage = (e) => typeof e.data === "string" && onFrame(e.data);
    dc.onclose = () => {
      p.open = false;
      onClose?.();
    };
  };
  p.start = async (offer) => {
    if (!globalThis.RTCPeerConnection) return;
    p.pc = new RTCPeerConnection({ iceServers: await iceConfig() });
    p.pc.onicecandidate = (e) =>
      e.candidate && sendSignal({ t: "sig", cand: e.candidate.toJSON() });
    p.pc.onconnectionstatechange = () => {
      if (["failed", "closed"].includes(p.pc?.connectionState)) p.close();
    };
    if (offer) {
      attach(p.pc.createDataChannel("fiasko", { ordered: true }));
      await p.pc.setLocalDescription(await p.pc.createOffer());
      sendSignal({ t: "sig", sdp: p.pc.localDescription.toJSON() });
    } else p.pc.ondatachannel = (e) => attach(e.channel);
  };
  p.signal = async (m) => {
    try {
      if (m.sdp) {
        await p.pc.setRemoteDescription(m.sdp);
        if (m.sdp.type === "offer") {
          await p.pc.setLocalDescription(await p.pc.createAnswer());
          sendSignal({ t: "sig", sdp: p.pc.localDescription.toJSON() });
        }
      } else if (m.cand) await p.pc.addIceCandidate(m.cand);
    } catch {}
  };
  p.send = (text) => {
    if (!p.open) return false;
    try {
      p.dc.send(text);
      return true;
    } catch {
      return false;
    }
  };
  p.close = () => {
    if (p.closed) return;
    p.closed = true;
    p.open = false;
    try {
      p.dc?.close();
      p.pc?.close();
    } catch {}
    onClose?.();
  };
  return p;
}
// The learner's side: one link to the teacher's page for a class link.
// request() sends one request and waits for its answer; onpoke runs when the
// teacher's page says something changed; onstate reports whether the
// teacher's page is reachable.
function guestLink(link, { onpoke, onstate } = {}) {
  const g = {
    socket: null,
    peer: null,
    host: false,
    stopped: false,
    tries: 0,
    retry: 0,
    ping: 0,
    next: 0,
    waiting: new Map(),
    queue: [],
  };
  const send = (frames, done) => {
    for (const f of frames) if (!sendRaw(f)) return done(null);
  };
  const fr = framer((m) => {
    if (m?.t === "r") g.waiting.get(m.id)?.(m);
    else if (m?.t === "poke") onpoke?.();
  });
  let meet = null;
  const state = () => onstate?.(g.host);
  function sendRaw(frame) {
    if (g.peer?.send(frame)) return true;
    if (g.socket?.readyState !== 1) return false;
    g.socket.send(JSON.stringify({ m: frame }));
    return true;
  }
  function startPeer() {
    g.peer?.close();
    g.peer = peer(
      (s) =>
        g.socket?.readyState === 1 &&
        g.socket.send(JSON.stringify({ m: JSON.stringify(s) })),
      (frame) => fr.receive(frame),
    );
    g.peer.start(true).catch(() => {});
  }
  async function connect() {
    if (g.stopped) return;
    meet ??= await meetingOf(link);
    const ws = meetSocket(meet, "guest");
    g.socket = ws;
    ws.onopen = () => {
      g.tries = 0;
      clearInterval(g.ping);
      g.ping = setInterval(() => {
        if (ws.readyState === 1) ws.send("ping");
        if (g.host) for (const f of fr.frames({ t: "ping" })) sendRaw(f);
      }, 30000);
    };
    ws.onmessage = (e) => {
      if (e.data === "pong") return;
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === "hello" || m.t === "host") {
        g.host = m.t === "hello" ? m.host : m.on;
        state();
        if (g.host) {
          startPeer();
          for (const go of g.queue.splice(0)) go();
        } else g.peer?.close();
      } else if (m.t === "m" && typeof m.m === "string") {
        let inner;
        try {
          inner = JSON.parse(m.m);
        } catch {
          return;
        }
        if (inner?.t === "sig") g.peer?.signal(inner);
        else fr.receive(m.m);
      }
    };
    ws.onclose = () => {
      clearInterval(g.ping);
      if (g.socket === ws) g.socket = null;
      g.peer?.close();
      g.peer = null;
      if (g.host) {
        g.host = false;
        state();
      }
      for (const done of [...g.waiting.values()]) done(null);
      if (g.stopped) return;
      g.tries++;
      g.retry = setTimeout(
        connect,
        Math.min(15000, 500 * 2 ** Math.min(g.tries, 5)) *
          (0.5 + Math.random()),
      );
    };
  }
  connect();
  // Back from sleep or offline: connect now instead of waiting.
  const wake = () => {
    if (g.stopped || g.socket) return;
    clearTimeout(g.retry);
    g.tries = 0;
    connect();
  };
  globalThis.addEventListener?.("online", wake);
  globalThis.document?.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") wake();
  });
  return {
    get host() {
      return g.host;
    },
    // Resolves to {status, data}; rejects when the teacher's page did not
    // answer in time.
    request(route, body, timeout = 15000) {
      return new Promise((resolve, reject) => {
        const id = ++g.next;
        const t = setTimeout(() => done(null), timeout);
        function done(m) {
          clearTimeout(t);
          g.waiting.delete(id);
          if (m) resolve({ status: m.status, data: m.data ?? {} });
          else reject(Error("no answer"));
        }
        g.waiting.set(id, done);
        const frames = fr.frames({ t: "q", id, route, body });
        // Until the teacher's page is there, the request waits.
        if (!g.host)
          g.queue.push(() => g.waiting.has(id) && send(frames, done));
        else send(frames, done);
      });
    },
    close() {
      g.stopped = true;
      clearTimeout(g.retry);
      clearInterval(g.ping);
      g.peer?.close();
      g.socket?.close();
    },
  };
}
