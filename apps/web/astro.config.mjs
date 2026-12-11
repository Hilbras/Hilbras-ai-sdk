import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

/*
 * `site` is the one place the public origin is written: the canonical URL, the
 * og:url, the og:image and every sitemap entry derive from it.
 *
 * It is `hilbras-sdk.vercel.app` because that is the host that actually serves
 * this site. `hilbras.dev` was the original value and has no NS records — it is
 * not delegated — so keeping it would have pointed every canonical at a dead
 * host and cost the page its indexing.
 */
export default defineConfig({
  site: "https://hilbras-sdk.vercel.app",
  integrations: [
    starlight({
      title: "Hilbras",
      description:
        "A provider-agnostic AI engine with routing, budgets, and security policies.",
      sidebar: [
        {
          label: "Start here",
          items: [
            { label: "Documentation", link: "/docs/" },
            { label: "Quickstart", link: "/docs/quickstart/" },
          ],
        },
        {
          label: "Guides",
          items: [
            { label: "Providers", link: "/docs/guides/providers/" },
            { label: "Migration", link: "/docs/guides/migration/" },
          ],
        },
      ],
      customCss: ["./src/styles/custom.css"],
    }),
    sitemap(),
  ],
  build: {
    /*
     * The landing page is one document with one stylesheet. Inlining it removes
     * a render-blocking round trip before first paint; the docs keep their own
     * external stylesheet because they are many pages sharing one file.
     */
    inlineStylesheets: "auto",
  },
});
