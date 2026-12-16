// Concurrent /distill apply calls for the same candidate must never both
// create the artifact or overwrite an existing one.
import { mock } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

mock.module("@opencode/plugin", () => ({
  Plugin: { define: <T>(value: T): T => value },
}));
const { writeArtifact, artifactPath } = await import("./distill.ts");

const candidate = {
  kind: "skill" as const,
  name: "deploy-check",
  purpose: "Check a deploy",
  steps: ["run tests"],
  confidence: "high" as const,
};

type Act = { op: "apply" };
type Reply = { result: "written" | "duplicate" };
interface Snap { exists: boolean; text: string }
interface State { written: number }

const distillHost = host<{ root: string; path: string }, Act, Reply, Snap>({
  open() {
    const root = mkdtempSync(join(tmpdir(), "tear-distill-"));
    process.env.DISTILL_ROOT = root;
    return { root, path: artifactPath(candidate) };
  },
  async act(app) {
    return { result: await writeArtifact(candidate) };
  },
  observe(app) {
    const exists = existsSync(app.path);
    return { exists, text: exists ? readFileSync(app.path, "utf8") : "" };
  },
  close(app) {
    rmSync(app.root, { recursive: true, force: true });
  },
});

export default test<Act, State, { distill: typeof distillHost }>({
  id: "distill-apply-race",
  description: "concurrent applies create an artifact at most once",
  maxSteps: 6,
  concurrency: 2,
  hosts: { distill: distillHost },
  state: () => ({ written: 0 }),
  choices() {
    return [choice<Act>({ op: "apply" }, 2)];
  },
  act(w, a) {
    w.hosts.distill.send(a);
  },
  reply(w, _sent, reply) {
    const r = reply as Reply;
    if (r.result === "written") w.state.written += 1;
  },
  check(w) {
    assert(
      w.state.written <= 1,
      "written-once",
      `writeArtifact reported written ${w.state.written} times for one artifact`,
    );
    assert(
      w.snapshots.distill.exists === (w.state.written === 1),
      "file-matches-writes",
      `file exists=${w.snapshots.distill.exists}, written=${w.state.written}`,
    );
  },
});
