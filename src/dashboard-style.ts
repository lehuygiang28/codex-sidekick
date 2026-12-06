export const styles = `
:root {
  color-scheme: dark;
  --bg: #141615;
  --panel: #1a1d1b;
  --field: #111412;
  --line: #343b35;
  --text: #edf1ed;
  --muted: #aab6ad;
  --accent: #bef3ce;
  --ink: #13271a;
  --radius: 10px;
  --gap: 20px;
  font:
    16px system-ui,
    sans-serif;
}
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
}
header {
  border-bottom: 1px solid var(--line);
}
.shell {
  max-width: 1060px;
  margin: auto;
  padding-inline: 24px;
}
.top {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 64px;
}
.top > .badge {
  margin-left: auto;
}
.mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--line);
  border-radius: 8px;
  color: var(--accent);
  font: bold 18px monospace;
}
main.shell {
  padding-block: 46px;
}
.eyebrow {
  font: 700 12px monospace;
  letter-spacing: 0.12em;
  color: var(--accent);
}
h1 {
  font-size: clamp(2rem, 6vw, 3rem);
  letter-spacing: -0.045em;
  margin: 8px 0;
}
h2 {
  font-size: 1rem;
  margin: 0;
}
.lede,
p,
.muted {
  color: var(--muted);
}
.lede {
  margin: 0 0 25px;
}
.grid {
  display: grid;
  grid-template-columns: 1.1fr 1fr;
  gap: var(--gap);
}
.panel {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 18px;
  min-width: 0;
}
.connection,
p {
  overflow-wrap: anywhere;
}
.routes {
  grid-column: 1;
  grid-row: 2;
}
.test {
  grid-column: 2;
  grid-row: 1 / span 2;
}
.heading,
.controls,
li {
  display: flex;
  align-items: center;
  gap: 10px;
}
.heading,
li {
  justify-content: space-between;
}
.heading {
  margin-bottom: 12px;
}
.badge {
  white-space: nowrap;
  border: 1px solid var(--line);
  border-radius: 999px;
  padding: 3px 8px;
  color: var(--accent);
  font: 600 12px system-ui;
}
label {
  display: block;
  font-size: 13px;
  margin: 13px 0 6px;
}
input,
select,
textarea,
button {
  font: inherit;
  min-height: 44px;
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 9px 11px;
}
input,
select,
textarea {
  width: 100%;
  min-width: 0;
  background: var(--field);
  color: var(--text);
}
textarea {
  resize: vertical;
}
button {
  background: var(--accent);
  color: var(--ink);
  font-weight: 700;
  cursor: pointer;
}
button:hover:not(:disabled) {
  filter: brightness(1.1);
}
:disabled {
  opacity: 0.56;
  cursor: default;
}
:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
code {
  font-family: monospace;
  color: var(--accent);
  overflow-wrap: anywhere;
}
ul {
  list-style: none;
  padding: 0;
  margin: 8px 0 0;
}
li {
  border-bottom: 1px solid var(--line);
  padding: 10px 0;
  min-height: 44px;
}
li:last-child {
  border: 0;
}
#run,
#check-catalog,
#copy-config {
  margin-top: 12px;
}
#feedback,
#catalog-status,
#copy-status,
#status {
  font-size: 14px;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: var(--field);
  padding: 12px;
  border-radius: 8px;
  max-height: 400px;
  overflow: auto;
}
.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
@media (max-width: 680px) {
  .grid {
    grid-template-columns: 1fr;
  }
  .routes,
  .test {
    grid-column: auto;
    grid-row: auto;
  }
  main.shell {
    padding-block: 28px;
  }
  .shell {
    padding-inline: 16px;
  }
}
`;
