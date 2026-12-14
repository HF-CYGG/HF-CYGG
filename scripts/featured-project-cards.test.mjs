import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";

import {
  FEATURED_PROJECTS,
  renderFeaturedProjectCard,
} from "./featured-project-cards.mjs";

test("featured project card renders clean editorial layout with real screenshot slot", () => {
  const darkSvg = renderFeaturedProjectCard(FEATURED_PROJECTS[0], {
    theme: "dark",
    previewDataUri: "data:image/jpeg;base64,DARKSHOT",
    releaseTag: "v1.0.6.1",
  });
  const lightSvg = renderFeaturedProjectCard(FEATURED_PROJECTS[0], {
    theme: "light",
    previewDataUri: "data:image/jpeg;base64,LIGHTSHOT",
  });

  for (const svg of [darkSvg, lightSvg]) {
    assert.match(svg, /^<svg\b/);
    assert.match(svg, /width="414" height="176"/);
    assert.match(svg, /role="img"/);
    assert.match(svg, /Dawn Course/);
    assert.match(svg, /开源 Android 课程表/);
    assert.doesNotMatch(svg, /accent-line|打开仓库 ↗|01 · ANDROID/);
    assert.doesNotMatch(svg, /<foreignObject|<script/);
  }

  assert.match(darkSvg, /v1\.0\.6\.1/);
  assert.doesNotMatch(lightSvg, /class="release-text"/);

  assert.match(darkSvg, /data:image\/jpeg;base64,DARKSHOT/);
  assert.match(lightSvg, /data:image\/jpeg;base64,LIGHTSHOT/);
  assert.match(lightSvg, /#faf9f5/);
});

test("EquipTrack renders editorial workflow diagram when no screenshot is attached", () => {
  const svg = renderFeaturedProjectCard(FEATURED_PROJECTS[3], { theme: "dark" });

  assert.match(svg, /EquipTrack/);
  assert.match(svg, /登记入库/);
  assert.match(svg, /借用申请/);
  assert.match(svg, /权限审批/);
  assert.match(svg, /归还核验/);
  assert.doesNotMatch(svg, /<image\b/);
});

test("featured projects form an even two-by-two set", () => {
  assert.equal(FEATURED_PROJECTS.length, 4);
  assert.deepEqual(
    FEATURED_PROJECTS.map((project) => project.slug),
    ["dawn-course", "lumasr", "y-link", "equiptrack"]
  );
});

test("featured project card escapes user-visible content", () => {
  const svg = renderFeaturedProjectCard({
    ...FEATURED_PROJECTS[0],
    title: "A <B> & C",
    description: ["safe <text>", "second & line"],
  });

  assert.match(svg, /A &lt;B&gt; &amp; C/);
  assert.match(svg, /safe &lt;text&gt;/);
  assert.match(svg, /second &amp; line/);
  assert.doesNotMatch(svg, /A <B>/);
});

test("generated featured project cards embed inline screenshots for screenshot-backed projects", async () => {
  for (const slug of ["dawn-course", "lumasr", "y-link"]) {
    const svg = await fs.readFile(
      new URL(`../assets/generated/featured-${slug}-dark.svg`, import.meta.url),
      "utf8"
    );
    assert.match(svg, /href="data:image\/jpeg;base64,[A-Za-z0-9+/=]{100,}"/);
  }
});
