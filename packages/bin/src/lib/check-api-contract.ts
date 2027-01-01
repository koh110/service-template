import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// API contract と runtime implementation の drift 検査 (service-template issue #34)。
// warn フェーズの checker。TypeSpec(`packages/shared/**/*.tsp`)を source of truth とし、
// Hono route registration(`packages/api/src/**/*.ts`)と handler ファイル配置と比較する。
//
// 検査内容:
//   1. spec にある endpoint の runtime route 実装漏れ(メソッド含む)
//   2. spec にない runtime route(`/api/**` と `/healthcheck` のみ対象)
//   3. handler ファイル(`handlers/<path>/handler.ts` または `index.ts`)の欠落
//      (route が `app.ts` で直接定義される endpoint は handler ファイル不要)
//   4. auth drift: spec の `@header("Authorization")` と runtime の
//      `verifyAuthorizationMiddleware()` の要否の不一致
// `{id}`(TypeSpec) / `:id`(Hono) は正規化して比較する。
//
// 既存の api-contract lint(openapi-typescript 生成 schema への `satisfies` 接続)は
// 型レベルの接続を担保し、本 checker は route・handler・auth の構造整合を担保する。
// 検出時は exit 1(warn フェーズでは CI 側の echo ガードで merge を止めない)。
export type ApiContractFinding = {
  file: string;
  message: string;
};

export type ApiContractResult = {
  findings: ApiContractFinding[];
  exitCode: number;
};

type Endpoint = {
  method: string;
  path: string;
  protected: boolean;
};

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

function sourceFiles(dir: string, extensions: RegExp, found: string[] = []): string[] {
  if (!existsSync(dir)) {
    return found;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      sourceFiles(abs, extensions, found);
    } else if (entry.isFile() && extensions.test(entry.name)) {
      found.push(abs);
    }
  }
  return found.sort();
}

function normalizePath(path: string): string {
  return path.replace(/\{([^}]+)\}/g, ":$1");
}

function keyOf(endpoint: Pick<Endpoint, "method" | "path">): string {
  return `${endpoint.method} ${endpoint.path}`;
}

// TypeSpec から endpoint を抽出する。行単位の簡易パーサで、interface の
// `@route` 基底・operation 内の `@route`・メソッド decorator・
// `@header("Authorization")` を拾う。TypeSpec 構文全体の parse はしない。
export function parseTypeSpec(content: string): Endpoint[] {
  const endpoints: Endpoint[] = [];
  let interfaceBase: string | null = null;
  let pendingRoute: string | null = null;
  let pendingMethod: string | null = null;
  let inInterface = false;
  let inOperation = false;
  let operationProtected = false;
  let braceDepth = 0;

  const finishOperation = () => {
    if (pendingMethod !== null && interfaceBase !== null) {
      endpoints.push({
        method: pendingMethod,
        path: normalizePath(`${interfaceBase}${pendingRoute ?? ""}`),
        protected: operationProtected,
      });
    }
    pendingMethod = null;
    pendingRoute = null;
    operationProtected = false;
    inOperation = false;
  };

  for (const line of content.split("\n")) {
    const routeMatch = line.match(/@route\(\s*['"]([^'"]+)['"]\s*\)/);
    if (routeMatch) {
      pendingRoute = routeMatch[1] ?? "";
    }
    const methodMatch = line.match(/@(?:get|post|put|patch|delete)\b/i);
    if (methodMatch) {
      pendingMethod = methodMatch[0].slice(1).toLowerCase();
    }
    if (!inInterface && /^\s*interface\s+\w+/.test(line)) {
      inInterface = true;
      interfaceBase = pendingRoute ?? "";
      pendingRoute = null;
    } else if (
      inInterface &&
      !inOperation &&
      // `@get listUser(...)` のように decorator と署名が同行でも拾う。
      // `@header("...")` のような単独 decorator 行は対象外。
      /^\s*(?:@\w+\s+)?[A-Za-z_]\w*\s*\(/.test(line) &&
      !/^\s*@\w+\s*\(/.test(line)
    ) {
      inOperation = true;
      operationProtected = false;
    }
    // 署名行自体に `@header("Authorization")` が含まれるため、inOperation
    // 設定の後に判定する。
    if (inOperation && /@header\(\s*['"]Authorization['"]\s*\)/.test(line)) {
      operationProtected = true;
    }

    for (const ch of line) {
      if (ch === "{") {
        braceDepth++;
      } else if (ch === "}") {
        braceDepth--;
      }
    }

    if (inOperation && line.includes(";")) {
      finishOperation();
    }
    if (inInterface && braceDepth <= 0) {
      inInterface = false;
      interfaceBase = null;
      pendingRoute = null;
      pendingMethod = null;
    }
  }
  return endpoints;
}

// `start` から balanced な `)` までを文字列を考慮して切り出す。
function extractCall(content: string, start: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < content.length; i++) {
    const ch = content[i];
    if (quote !== null) {
      if (ch === "\\") {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) {
        return content.slice(start, i + 1);
      }
    }
  }
  return content.slice(start);
}

// Hono の `app.<method>('<path>', ...)` を抽出する。protected は handler の
// 直前の引数区間(最初の `async` まで)に `verifyAuthorizationMiddleware()` があるかで判定する。
export function parseRuntimeRoutes(
  file: string,
  content: string,
): { endpoint: Endpoint; file: string }[] {
  const routes: { endpoint: Endpoint; file: string }[] = [];
  const re = new RegExp(`\\bapp\\.(${METHODS.join("|")})\\s*\\(`, "g");
  for (const match of content.matchAll(re)) {
    const method = match[1]?.toLowerCase();
    if (method === undefined) {
      continue;
    }
    const call = extractCall(content, match.index + match[0].length - 1);
    const pathMatch = call.match(/^\s*\(\s*['"]([^'"]+)['"]/);
    const path = pathMatch?.[1];
    if (path === undefined || pathMatch === null) {
      continue;
    }
    const rest = call.slice(pathMatch[0].length);
    const handlerIndex = rest.search(/\basync\b|=>/);
    const beforeHandler = handlerIndex >= 0 ? rest.slice(0, handlerIndex) : rest;
    routes.push({
      endpoint: {
        method,
        path: normalizePath(path),
        protected: /verifyAuthorizationMiddleware\s*\(/.test(beforeHandler),
      },
      file,
    });
  }
  return routes;
}

function handlerFileExists(repoRoot: string, path: string): boolean {
  // handler ディレクトリは TypeSpec 記法(`{id}`)で命名される。
  const segments = path
    .replace(/:([^/]+)/g, "{$1}")
    .split("/")
    .filter(Boolean);
  if (segments[0] === "api") {
    segments.shift();
  }
  if (segments.length === 0) {
    return false;
  }
  const dir = join(repoRoot, "packages", "api", "src", "handlers", ...segments);
  return existsSync(join(dir, "handler.ts")) || existsSync(join(dir, "index.ts"));
}

export function checkApiContract(repoRoot: string): ApiContractResult {
  const findings: ApiContractFinding[] = [];
  const push = (file: string, message: string) => findings.push({ file, message });

  const tspFiles = sourceFiles(join(repoRoot, "packages", "shared"), /\.tsp$/);
  const apiFiles = sourceFiles(join(repoRoot, "packages", "api", "src"), /\.tsx?$/).filter(
    (file) => !/\.test\.tsx?$/.test(file),
  );
  if (tspFiles.length === 0 || apiFiles.length === 0) {
    push(
      "packages/shared",
      "TypeSpec ファイルまたは packages/api/src が見つからない。fail-closed で失敗する",
    );
    return { findings, exitCode: 1 };
  }

  const specEndpoints: { endpoint: Endpoint; file: string }[] = [];
  for (const file of tspFiles) {
    for (const endpoint of parseTypeSpec(readFileSync(file, "utf8"))) {
      specEndpoints.push({ endpoint, file: relative(repoRoot, file) });
    }
  }
  const runtimeRoutes: { endpoint: Endpoint; file: string }[] = [];
  for (const file of apiFiles) {
    runtimeRoutes.push(...parseRuntimeRoutes(relative(repoRoot, file), readFileSync(file, "utf8")));
  }

  const specByKey = new Map(specEndpoints.map(({ endpoint }) => [keyOf(endpoint), endpoint]));
  const runtimeByKey = new Map(runtimeRoutes.map(({ endpoint }) => [keyOf(endpoint), endpoint]));

  for (const { endpoint, file } of specEndpoints) {
    const runtime = runtimeByKey.get(keyOf(endpoint));
    if (runtime === undefined) {
      push(file, `spec にある endpoint が runtime route に無い: ${keyOf(endpoint)}`);
      continue;
    }
    if (runtime.protected !== endpoint.protected) {
      push(
        file,
        `auth drift: ${keyOf(endpoint)} の protected 要否が spec(${endpoint.protected})と runtime(${runtime.protected})で不一致`,
      );
    }
    // `/api/*` は handler ファイルが必須とする。`app.ts` で直接定義される
    // `/healthcheck` のような top-level endpoint のみ handler ファイル不要。
    const definedInApp = runtimeRoutes.some(
      ({ file: routeFile, endpoint: e }) =>
        routeFile.endsWith(join("packages", "api", "src", "app.ts")) &&
        keyOf(e) === keyOf(endpoint),
    );
    if (
      !(definedInApp && !endpoint.path.startsWith("/api/")) &&
      !handlerFileExists(repoRoot, endpoint.path)
    ) {
      const handlerPath = endpoint.path
        .replace(/^\//, "")
        .replace(/^api\//, "")
        .replace(/:([^/]+)/g, "{$1}");
      push(
        file,
        `handler ファイルが無い: ${keyOf(endpoint)} (handlers/${handlerPath} 配下の handler.ts / index.ts を確認)`,
      );
    }
  }

  for (const { endpoint, file } of runtimeRoutes) {
    if (!(endpoint.path.startsWith("/api/") || endpoint.path === "/healthcheck")) {
      continue;
    }
    if (!specByKey.has(keyOf(endpoint))) {
      push(file, `spec に無い runtime route: ${keyOf(endpoint)}`);
    }
  }

  return { findings, exitCode: findings.length > 0 ? 1 : 0 };
}

export function printApiContractFindings(result: ApiContractResult): void {
  if (result.findings.length === 0) {
    console.log("api contract: findings 0");
    return;
  }
  for (const finding of result.findings) {
    console.log(`api contract: ${finding.file}: ${finding.message}`);
  }
  console.log(`api contract: findings ${result.findings.length}`);
}
