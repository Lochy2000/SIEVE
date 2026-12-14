import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";

it("keeps the architecture diagram in its own Markdown block between the pipeline and Stage 0", async () => {
  const markdown = await readFile(join(__dirname, "../docs/ARCHITECTURE.md"), "utf8");
  const lines = markdown.split(/\r?\n/);
  const pipelineStart = lines.indexOf("```text");
  const pipelineEnd = lines.indexOf("```", pipelineStart + 1);
  const diagram = lines.indexOf("![arch-diagram.png](../arch-diagram.png)");
  const stageZero = lines.findIndex((line) => line.startsWith("### Stage 0:"));

  expect(pipelineStart).toBeGreaterThanOrEqual(0);
  expect(pipelineEnd).toBeGreaterThan(pipelineStart);
  expect(diagram).toBeGreaterThan(pipelineEnd + 1);
  expect(stageZero).toBeGreaterThan(diagram + 1);
  expect(lines.slice(pipelineEnd + 1, diagram).join("").trim()).toBe("");
  expect(lines.slice(diagram + 1, stageZero).join("").trim()).toBe("");
});
