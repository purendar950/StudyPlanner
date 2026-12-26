// @vitest-environment jsdom
import { expect, it } from "vitest";
import { currentTopic, noteClock, noteMarkdown, reviewTopics } from "../note-review";

it("extracts revision facts, math, timestamps and references without duplicating repeated rows", () => {
  const section =
    '<section class="sp-note-section"><h3>Motion</h3><strong data-timestamp="[1:02:15]">[1:02:15]</strong>' +
    "<ul><li><strong>Speed:</strong> d/t</li><li><strong>Speed:</strong> d/t</li><li>Units: m/s [verify]</li></ul>" +
    "<table><tr><th>Name</th><th>Unit</th></tr><tr><td>Acceleration</td><td>m/s<sup>2</sup></td></tr></table>" +
    '<span class="sp-note-ref">https://example.org/lookup</span><span class="sp-note-ref">javascript:invalid</span></section>';
  const topics = reviewTopics(
    "<p>Intro</p>" + section + '<section class="sp-note-summary"><p>Recap</p></section>',
  );
  expect(topics[0]).toMatchObject({
    title: "Motion",
    sec: 3735,
    position: 2,
    sources: ["https://example.org/lookup"],
  });
  expect(topics[1].summary).toBe(true);
  expect(topics[0].facts.map((f) => [f.cue, f.answer, f.review])).toEqual([
    ["Speed", "d/t", false],
    ["Units", "m/s [verify]", true],
    ["Acceleration", "m/s^2", false],
  ]);
  expect(currentTopic(topics, 3734)).toBe(-1);
  expect(currentTopic(topics, 3735)).toBe(0);
  expect(noteClock(3735)).toBe("01:02:15");
});

it("exports plain typing, formatted paragraphs, full tables and alternate scripts", () => {
  const md = noteMarkdown(
    "My own words<div>दूरी<br>समय</div><h3>Formula</h3><table><tr><td>Area</td><td>r<sup>2</sup></td></tr></table>",
  );
  expect(md).toContain("My own words");
  expect(md).toContain("दूरी\nसमय");
  expect(md).toContain("## Formula");
  expect(md).toContain("Area · r^2");
});

it("indexes manual text and notes while keeping the playback highlight on the lecture", () => {
  const topics = reviewTopics(
    'My thoughts<div>Check units</div><section class="sp-note-section"><h3>Motion</h3>' +
      '<strong data-timestamp="[00:30]">[00:30]</strong><p>Speed: d/t</p></section>' +
      '<p class="sp-note-personal"><strong data-timestamp="[00:45]">[00:45]</strong>Review this</p>',
  );
  expect(topics.map((t) => t.title)).toEqual(["Motion", "My note", "My notes"]);
  expect(topics[2].facts.map((f) => f.answer)).toEqual(["My thoughts", "Check units"]);
  expect(currentTopic(topics, 48)).toBe(0);
});
