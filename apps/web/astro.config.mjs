import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

/*
 * `site` is the one place the public origin is written: the canonical URL, the
 * og:url, the og:image and every sitemap entry derive from it.
 *
 * `sdk.hilbras.com` is the production host. The `hilbras-sdk.vercel.app`
 * deployment URL is an implementation detail: naming it here would put it in
 * every canonical and sitemap entry, and two hosts serving identical pages
 * split ranking. `hilbras.dev` was the original value and has no NS records —
 * it is not delegated — so it could never have worked.
 */
export default defineConfig({
  site: "https://sdk.hilbras.com",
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
            { label: "Core concepts", link: "/docs/guides/concepts/" },
            { label: "Multi-modal", link: "/docs/guides/multi-modal/" },
            { label: "Security", link: "/docs/guides/security/" },
            { label: "Migration", link: "/docs/guides/migration/" },
          ],
        },
        {
          label: "Reference",
          items: [{ label: "API reference", link: "/docs/api/" }],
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
