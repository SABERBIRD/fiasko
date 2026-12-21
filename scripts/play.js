// Builds the agent game prototype (docs/agents.md, measure 6) into one static
// file, play/index.html. The steps are made here, the right choices are not
// shipped: each level's reward is encrypted with a key derived from them, so
// the page learns whether a level was right only when the reward opens.
import { readFileSync, writeFileSync } from "node:fs";

// Level n takes 3n steps, at most 45; each level holds a few rewards and the
// page shows one of them at random, so the whole pool gets used.
const levels = 30,
  rewardsPerLevel = 5,
  stepsOf = (n) => Math.min(3 * n, 45);
const pool = JSON.parse(readFileSync("play/pool.json", "utf8")).questions;
const words = [
  "абрикос",
  "барабан",
  "вітрило",
  "голуб",
  "дерево",
  "ескімо",
  "жираф",
  "зошит",
  "індик",
  "їжак",
  "калина",
  "лелека",
  "малина",
  "насос",
  "озеро",
  "папуга",
  "ромашка",
  "сонце",
  "трамвай",
  "учитель",
  "фонтан",
  "хмаринка",
  "цукерка",
  "човен",
  "шпак",
  "щука",
  "юрта",
  "яблуко",
  "кавун",
  "лампа",
  "морква",
  "пенал",
  "ракета",
  "слива",
  "тарілка",
  "хліб",
  "ґудзик",
];
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const shuffle = (list) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};
const ordinal = [
  "першою",
  "другою",
  "третьою",
  "четвертою",
  "п’ятою",
  "шостою",
];
function numbers(answer, count = 6) {
  const set = new Set([answer]);
  while (set.size < count)
    set.add(Math.max(1, answer + Math.floor(Math.random() * 21) - 10));
  return shuffle([...set].map(String));
}
// One small task in words, with shuffled choices and its right answer.
let last = "";
function step() {
  // A different kind of task each time, so every step has to be read.
  const kind = pick(
    ["sum", "letter", "length", "place", "largest", "ending"].filter(
      (k) => k !== last,
    ),
  );
  last = kind;
  if (kind === "sum") {
    const a = 5 + Math.floor(Math.random() * 40),
      b = 3 + Math.floor(Math.random() * 30);
    return {
      text: `Натисніть число, яке дорівнює ${a} + ${b}.`,
      choices: numbers(a + b),
      answer: String(a + b),
    };
  }
  if (kind === "length") {
    const w = pick(words);
    return {
      text: `Скільки літер у слові «${w}»? Натисніть це число.`,
      choices: numbers(w.length),
      answer: String(w.length),
    };
  }
  if (kind === "largest") {
    const choices = numbers(10 + Math.floor(Math.random() * 80));
    const answer = String(Math.max(...choices.map(Number)));
    return { text: "Натисніть найбільше число.", choices, answer };
  }
  const choices = shuffle(words).slice(0, 6);
  if (kind === "place") {
    const i = Math.floor(Math.random() * choices.length);
    return {
      text: `Натисніть кнопку, яка стоїть ${ordinal[i]}.`,
      choices,
      answer: choices[i],
    };
  }
  const target = pick(choices);
  const others = choices.filter((w) => w !== target);
  if (kind === "letter" && !others.some((w) => w[0] === target[0]))
    return {
      text: `Натисніть слово, що починається на літеру «${target[0].toUpperCase()}».`,
      choices,
      answer: target,
    };
  const end = target.slice(-2);
  if (!others.some((w) => w.endsWith(end)))
    return {
      text: `Натисніть слово, що закінчується на «${end}».`,
      choices,
      answer: target,
    };
  return step();
}
const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const b64 = (bytes) => Buffer.from(bytes).toString("base64");
async function levelKey(level, answers) {
  const raw = await subtle.digest(
    "SHA-256",
    enc.encode("fiasko-play|v1|" + level + "|" + answers.join("\u241f")),
  );
  return subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
}
const data = [],
  answers = [];
const used = new Set();
for (let level = 1; level <= levels; level++) {
  const steps = Array.from({ length: stepsOf(level) }, step);
  for (const s of steps)
    if (!s.choices.includes(s.answer)) throw Error("answer not among choices");
  answers.push(steps.map((s) => s.answer));
  const rewards = [];
  for (let k = 0; k < rewardsPerLevel; k++) {
    let q;
    do q = pick(pool);
    while (used.has(q[0]) && used.size < pool.length);
    used.add(q[0]);
    // One answer: the right one (index 1) or one of the three wrong ones.
    const shown = 1 + Math.floor(Math.random() * 4);
    rewards.push({ question: q[0], answer: q[shown], right: shown === 1 });
  }
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const box = await subtle.encrypt(
    { name: "AES-GCM", iv },
    await levelKey(
      level,
      steps.map((s) => s.answer),
    ),
    enc.encode(JSON.stringify(rewards)),
  );
  data.push({
    steps: steps.map(({ text, choices }) => ({ text, choices })),
    iv: b64(iv),
    box: b64(new Uint8Array(box)),
  });
}
const page = readFileSync("play/page.html", "utf8").replace(
  "__LEVELS__",
  JSON.stringify(data),
);
writeFileSync("play/index.html", page);
// For checks only (never published): the right choices of each level.
if (process.env.PLAY_ANSWERS)
  writeFileSync(process.env.PLAY_ANSWERS, JSON.stringify(answers));
console.log("play/index.html:", page.length, "bytes,", levels, "levels");
