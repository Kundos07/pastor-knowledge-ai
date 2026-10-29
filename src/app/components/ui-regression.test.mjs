import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("public redesign preserves the question submission and cited-source experience", async () => {
  const [page, questionInterface, styles] = await Promise.all([
    readFile(new URL("../page.tsx", import.meta.url), "utf8"),
    readFile(new URL("./question-interface.tsx", import.meta.url), "utf8"),
    readFile(new URL("../globals.css", import.meta.url), "utf8"),
  ]);

  assert.match(page, /Pastor Oladosu Kehinde/u);
  assert.match(page, /href="#ask"/u);
  assert.match(questionInterface, /fetch\("\/api\/ask"/u);
  assert.match(questionInterface, /normalizeAnswerMarkdown/u);
  assert.match(questionInterface, /<ReactMarkdown>/u);
  assert.match(questionInterface, /<details/u);
  assert.match(questionInterface, /citation\.passage/u);
  assert.match(questionInterface, /citation-title/u);
  assert.match(questionInterface, /citation-metadata/u);
  assert.match(questionInterface, /suggested-question-topic/u);
  assert.match(questionInterface, /suggested-question-text/u);
  assert.match(questionInterface, /Answers use approved teachings and include source citations/u);
  assert.doesNotMatch(questionInterface, /Evidence first/u);
  assert.match(questionInterface, /REQUEST_TIMEOUT_MS/u);
  assert.match(styles, /\.citation-list/u);
  assert.match(styles, /white-space:\s*pre-wrap/u);
  assert.match(styles, /\.suggested-question-copy/u);
  assert.match(styles, /@media \(min-width:\s*640px\)/u);
  assert.equal(
    questionInterface.match(/Answers use approved teachings and include source citations\./gu)?.length,
    1,
  );
  assert.doesNotMatch(page, /Answers are grounded in approved teaching sources\./u);
  assert.match(styles, /prefers-reduced-motion/u);
});

test("admin redesign keeps the protected layout and secure upload controls", async () => {
  const [layout, dashboard, login, form, uploadForm] = await Promise.all([
    readFile(new URL("../admin/(protected)/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../admin/(protected)/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../admin/login/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../admin/login/login-form.tsx", import.meta.url), "utf8"),
    readFile(new URL("../admin/(protected)/upload-form.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(layout, /authorizeCurrentAdministrator\(\)/u);
  assert.match(layout, /admin-mobile-nav/u);
  assert.match(layout, /signOutAdministrator/u);
  assert.match(dashboard, /Review & approval/u);
  assert.doesNotMatch(dashboard, /signOutAdministrator/u);
  assert.match(login, /className="login-shell"/u);
  assert.match(form, /useActionState/u);
  assert.match(uploadForm, /fetch\("\/api\/admin\/documents"/u);
  assert.match(uploadForm, /pending \? "Uploading/u);
});

test("theme toggle is present across public, administrator, and login routes", async () => {
  const [layout, page, adminLayout, login, styles] = await Promise.all([
    readFile(new URL("../layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../admin/(protected)/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../admin/login/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../globals.css", import.meta.url), "utf8"),
  ]);

  assert.match(layout, /THEME_BOOTSTRAP_SCRIPT/u);
  assert.match(layout, /suppressHydrationWarning/u);
  assert.match(page, /<ThemeToggle/u);
  assert.match(adminLayout, /<ThemeToggle/u);
  assert.match(login, /<ThemeToggle/u);
  assert.match(styles, /:root\[data-theme="dark"\]/u);
  assert.match(styles, /prefers-color-scheme: dark/u);
  assert.match(styles, /--surface-subtle/u);
  assert.match(styles, /\.theme-alert-error/u);
});
