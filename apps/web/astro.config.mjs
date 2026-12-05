import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://hilbras.dev",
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
          items: [{ label: "Providers", link: "/docs/guides/providers/" },
            { label: "Migration", link: "/docs/guides/migration/" }],
        },
      ],
      customCss: ["./src/styles/custom.css"],
    }),
    sitemap(),
  ],
});
