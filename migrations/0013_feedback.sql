-- Use, errors and feedback (docs/architecture.md, «Use, errors and
-- feedback»): numbers by day and what people wrote in the feedback window.
-- Never who, never at what time; the email only if someone typed it.
CREATE TABLE stats (
  day TEXT NOT NULL,
  name TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, name)
);
CREATE TABLE errors (
  day TEXT NOT NULL,
  place TEXT NOT NULL,
  message TEXT NOT NULL,
  browser TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, place, message, browser)
);
CREATE TABLE feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  text TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT ''
);
