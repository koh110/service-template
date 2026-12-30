import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDockerInvariants } from "./check-docker-invariants.ts";

function fixture(name: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `docker-invariants-${name}-`));
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

const compliant = fixture("compliant", {
  "packages/api/Dockerfile": `FROM node:26 AS builder
RUN npm ci
FROM node:26-alpine AS runner
ENV NODE_ENV=production
ENV APP_ENV=production
RUN npm ci --omit=dev -w api
USER 1000:1000
ENV PORT=3000
EXPOSE 3000
CMD ["node", "dist/index.js"]
`,
  "packages/shared/Dockerfile": `FROM node:26-alpine AS runner
ENV NODE_ENV=production
RUN npm ci --omit=dev -w shared
USER 1000
CMD ["npm", "run", "migrate"]
`,
});

test("final stage が production invariant を満たす場合は findings 0", () => {
  const result = checkDockerInvariants(compliant);
  assert.deepEqual(result.findings, []);
  assert.equal(result.exitCode, 0);
});

const broken = fixture("broken", {
  "packages/api/Dockerfile": `FROM node:26 AS builder
RUN npm ci
FROM node:26-alpine AS runner
RUN npm ci -w api
USER root
ENV PORT=3000
EXPOSE 8080
CMD ["node", "dist/index.js"]
`,
});

test("root 起動・NODE_ENV/APP_ENV 欠落・--omit=dev 欠落・PORT/EXPOSE 不一致を検出する", () => {
  const result = checkDockerInvariants(broken);
  assert.equal(result.exitCode, 1);
  const messages = result.findings.map((f) => f.message).join("\n");
  assert.match(messages, /USER が root/);
  assert.match(messages, /NODE_ENV=production がない/);
  assert.match(messages, /APP_ENV=production がない/);
  assert.match(messages, /--omit=dev がない/);
  assert.match(messages, /EXPOSE 3000 がない/);
});

test("packages/ がない場合は findings を返す", () => {
  const root = mkdtempSync(join(tmpdir(), "docker-invariants-empty-"));
  const result = checkDockerInvariants(root);
  assert.equal(result.exitCode, 1);
  assert.equal(result.findings.length, 1);
});
