import assert from "node:assert/strict";
import React from "react";
import test from "node:test";
import ReactMarkdown from "react-markdown";
import { renderToStaticMarkup } from "react-dom/server";
import { normalizeAnswerMarkdown } from "./answer-markdown.mjs";

test("renders escaped Markdown headings and HTML character references", () => {
  const answer = String.raw`\### Summary&#x20;of&#x20;the&#x20;teaching

The central message is supported by the source [1].`;
  const markup = renderToStaticMarkup(
    React.createElement(
      ReactMarkdown,
      null,
      normalizeAnswerMarkdown(answer),
    ),
  );

  assert.match(markup, /<h3>Summary of the teaching<\/h3>/u);
  assert.match(markup, /The central message is supported by the source \[1\]\./u);
});

test("preserves legitimate backslashes and treats raw HTML as text", () => {
  const answer = String.raw`A literal path is C:\sermons\builder.

<script>alert("unsafe")</script>`;
  const markup = renderToStaticMarkup(
    React.createElement(
      ReactMarkdown,
      null,
      normalizeAnswerMarkdown(answer),
    ),
  );

  assert.match(markup, /C:\\sermons\\builder/u);
  assert.match(markup, /&lt;script&gt;alert\(&quot;unsafe&quot;\)&lt;\/script&gt;/u);
});

test("normalizes only escaped heading markers and leaves citation evidence intact", () => {
  const answer = String.raw`\### Summary
Keep C:\work, literal \* characters, and citation [1].`;
  const citations = [
    {
      number: 1,
      title: "Approved teaching",
      preacher: "Pastor Example",
      date: "2026-07",
      passage: "The cited source passage remains available for verification.",
    },
  ];
  const normalized = normalizeAnswerMarkdown(answer);

  assert.match(normalized, /^### Summary/u);
  assert.match(normalized, /C:\\work, literal \\?\* characters, and citation \[1\]\./u);
  assert.equal(citations[0].number, 1);
  assert.equal(citations[0].passage, "The cited source passage remains available for verification.");
});
