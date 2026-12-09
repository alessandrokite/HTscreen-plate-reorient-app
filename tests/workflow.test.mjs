import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("Pages deployment uses a compatible artifact uploader before deploying", () => {
  const workflow = fs.readFileSync(new URL("../.github/workflows/pages.yml", import.meta.url), "utf8");
  assert.match(workflow, /uses: actions\/upload-pages-artifact@v4\s+with:\s+path: _site\s+- id: deployment\s+uses: actions\/deploy-pages@v5/);
});
