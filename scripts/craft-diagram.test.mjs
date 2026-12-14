import assert from "node:assert/strict";
import test from "node:test";

import { CRAFT_MAP, renderCraftDiagram } from "./craft-diagram.mjs";

test("craft diagram renders Bento micro-icon workbench SVG with entrance animations", () => {
  const darkSvg = renderCraftDiagram({ theme: "dark" });
  const lightSvg = renderCraftDiagram({ theme: "light" });

  for (const svg of [darkSvg, lightSvg]) {
    assert.match(svg, /^<svg\b/);
    assert.match(svg, /width="840" height="270"/);
    assert.match(svg, /role="img"/);
    assert.match(svg, /移动端与端侧/);
    assert.match(svg, /Web 与后端服务/);
    assert.match(svg, /工程与交付/);
    assert.match(svg, /近期在看/);
    assert.match(svg, /Jetpack Compose/);
    assert.match(svg, /ncnn \/ Vulkan/);
    assert.match(svg, /TypeScript/);
    assert.match(svg, /SwiftUI/);
    assert.match(svg, /@keyframes bento-card-in/);
    assert.match(svg, /@keyframes bento-tile-in/);
    assert.match(svg, /prefers-reduced-motion: reduce/);
    assert.doesNotMatch(svg, /<foreignObject|<script|filter=/);
  }

  assert.match(darkSvg, /#0d1117/);
  assert.match(darkSvg, /#e6a96b/);
  assert.match(lightSvg, /#faf9f5/);
  assert.match(lightSvg, /#c27b3c/);
});

test("craft diagram escapes custom content", () => {
  const svg = renderCraftDiagram({
    theme: "dark",
    data: {
      ...CRAFT_MAP,
      title: "Craft <A> & B",
    },
  });

  assert.match(svg, /Craft &lt;A&gt; &amp; B/);
  assert.doesNotMatch(svg, /<A>/);
});
