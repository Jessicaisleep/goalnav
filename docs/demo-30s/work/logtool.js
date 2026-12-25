export function formatLine(level, msg) {
  return `${level}: ${msg}`;
}

export function formatJson(level, msg) {
  return JSON.stringify({ level, msg });
}
