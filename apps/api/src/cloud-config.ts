import { readFileSync } from "node:fs";
export const serviceLogger = {
  level: "info",
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "res.headers.set-cookie",
  ],
  serializers: {
    req: (r: { method: string; url: string }) => ({
      method: r.method,
      path: r.url.split("?")[0],
    }),
  },
};
export function required(name: string) {
  const value = process.env[name];
  if (!value) throw Error("Set " + name);
  return value;
}
export function secret(name: string) {
  return readFileSync(required(name + "_FILE"), "utf8").trim();
}
