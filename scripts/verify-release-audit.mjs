import { spawnSync } from "node:child_process";

function runAudit(args) {
  const pnpmPath = process.env.npm_execpath;
  if (!pnpmPath) {
    throw new Error("pnpm execution path is unavailable");
  }

  const result = spawnSync(
    process.execPath,
    [pnpmPath, "audit", "--json", ...args],
    {
      encoding: "utf8",
    },
  );

  if (result.error) {
    throw result.error;
  }

  const output = result.stdout || result.stderr;
  if (!output) {
    throw new Error("pnpm audit returned no JSON output");
  }

  if (result.status !== 0) throw new Error("Dependency audit did not pass.");
  return JSON.parse(output);
}

function totalVulnerabilities(report) {
  return Object.values(report.metadata.vulnerabilities).reduce(
    (total, count) => total + count,
    0,
  );
}

for (const args of [["--prod"], []]) {
  const report = runAudit(args);
  if (
    totalVulnerabilities(report) !== 0 ||
    Object.keys(report.advisories ?? {}).length !== 0
  ) {
    throw new Error("Both audits require zero vulnerabilities.");
  }
  console.log(
    args.length
      ? "Production-only audit: 0 vulnerabilities"
      : "Full audit: 0 vulnerabilities",
  );
}
