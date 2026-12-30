import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Docker runtime invariant の filesystem checker(issue #42 の Docker 部分)。
// 対象は packages/*/Dockerfile のみ(final stage)。nginx 等の非 Node image は
// hadolint 側の責務とし、ここでは production hardening の project-specific
// invariant だけを検査する。
//   - final stage に USER があり、root(0 / root)ではない
//   - final stage に ENV NODE_ENV=production
//   - api / client は local stub の fail-closed のため ENV APP_ENV=production
//   - final stage の `npm ci` は --omit=dev を含む(devDependency を含めない)
//   - ENV PORT=<n> があれば EXPOSE に <n> が含まれる
export type DockerInvariantFinding = {
  file: string;
  message: string;
};

export type DockerInvariantResult = {
  findings: DockerInvariantFinding[];
  exitCode: number;
};

function finalStage(source: string): string {
  const lines = source.split("\n");
  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*FROM\s+/i.test(lines[i] ?? "")) {
      start = i;
    }
  }
  return lines.slice(start).join("\n");
}

function envValues(stage: string, key: string): string[] {
  const values: string[] = [];
  for (const line of stage.split("\n")) {
    const match = line.match(new RegExp(`^\\s*ENV\\s+${key}=(\\S+)\\s*$`, "i"));
    if (match?.[1] !== undefined) {
      values.push(match[1]);
    }
  }
  return values;
}

export function checkDockerInvariants(repoRoot: string): DockerInvariantResult {
  const findings: DockerInvariantFinding[] = [];
  const packagesPath = join(repoRoot, "packages");
  if (!existsSync(packagesPath)) {
    findings.push({
      file: "packages",
      message: "packages/ ディレクトリが見つからない",
    });
    return { findings, exitCode: 1 };
  }

  const dockerfiles = readdirSync(packagesPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/${entry.name}/Dockerfile`)
    .filter((path) => existsSync(join(repoRoot, path)));

  for (const file of dockerfiles) {
    const stage = finalStage(readFileSync(join(repoRoot, file), "utf8"));
    const push = (message: string) => findings.push({ file, message });

    const users = [...stage.matchAll(/^\s*USER\s+(\S+)/gim)].map(
      (m) => m[1] ?? "",
    );
    const lastUser = users.at(-1);
    if (lastUser === undefined) {
      push("final stage に USER がない(root で起動する可能性)");
    } else if (
      lastUser === "root" ||
      lastUser === "0" ||
      lastUser.startsWith("0:")
    ) {
      push(`final stage の USER が root である: ${lastUser}`);
    }

    if (!envValues(stage, "NODE_ENV").includes("production")) {
      push("final stage に ENV NODE_ENV=production がない");
    }
    if (
      (file.startsWith("packages/api/") ||
        file.startsWith("packages/client/")) &&
      !envValues(stage, "APP_ENV").includes("production")
    ) {
      push(
        "final stage に ENV APP_ENV=production がない(local stub の fail-closed が効かない)",
      );
    }

    for (const line of stage.split("\n")) {
      if (
        /\bnpm\s+ci\b/.test(line) &&
        !/--omit=dev\b/.test(line) &&
        !/--omit-dev\b/.test(line)
      ) {
        push(
          "final stage の npm ci に --omit=dev がない(devDependency が runtime image に入る)",
        );
      }
    }

    const port = envValues(stage, "PORT").at(-1);
    if (port !== undefined) {
      const exposed = [...stage.matchAll(/^\s*EXPOSE\s+(.+)$/gim)].flatMap(
        (m) => (m[1] ?? "").split(/\s+/).filter(Boolean),
      );
      if (!exposed.includes(port)) {
        push(`ENV PORT=${port} に対応する EXPOSE ${port} がない`);
      }
    }
  }

  return { findings, exitCode: findings.length > 0 ? 1 : 0 };
}

export function printDockerInvariantFindings(
  result: DockerInvariantResult,
): void {
  if (result.findings.length === 0) {
    console.log("docker invariants: findings 0");
    return;
  }
  for (const finding of result.findings) {
    console.log(`docker invariants: ${finding.file}: ${finding.message}`);
  }
  console.log(`docker invariants: findings ${result.findings.length}`);
}
