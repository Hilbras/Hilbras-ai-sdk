import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "astro/config";

/*
 * The config is evaluated by Vite, where  can be absent
 * (it is a Node 20.11+ addition to ESM).  during an Astro build
 * is the project root, which is what every path below is relative to.
 */
const projectRoot = process.cwd();

/*
 * `lastmod` per URL, from git.
 *
 * Measured before this: `grep -c lastmod` on the live sitemap returned 0, so a
 * crawler could not tell which page changed in a week that shipped six releases.
 * The date comes from the last commit that touched the page's source — real
 * evidence of a change, not the build time, which would mark every page as new
 * on every deploy and teach crawlers to ignore it.
 */
const CONTENT_ROOTS = ["src/content/docs/docs", "src/pages"];

function gitMtime(file) {
  try {
    const stamp = execFileSync("git", ["log", "-1", "--format=%cI", "--", file], {
      cwd: projectRoot,
      encoding: "utf8",
    }).trim();
    return stamp ? new Date(stamp) : null;
  } catch {
    return null;
  }
}

/** Maps a built URL path to the source file that produces it. */
function sourceDatesByPath() {
  const byPath = new Map();
  const walk = (root) => {
    const dir = join(projectRoot, root);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const rel = join(root, entry.name);
      if (entry.isDirectory()) {
        walk(rel);
        continue;
      }
      if (!/\.(md|mdx|astro)$/.test(entry.name)) continue;

      const date = gitMtime(join(projectRoot, rel));
      if (!date) continue;

      /*
       * The walk starts at the collection directory itself, so `rel` is already
       * relative to `src/content/docs`: `docs/api.md` is the page at
       * `/docs/api/`, and `pages/index.astro` is `/`.
       *
       * Getting this wrong is silent — every key misses, `serialize` leaves the
       * item untouched, and the sitemap simply has no `lastmod`. It took a
       * `grep -c lastmod` returning 1 to notice.
       */
      let path;
      if (rel.startsWith("src/pages/")) {
        path = rel.replace(/^src\/pages\//, "/").replace(/\.(md|mdx|astro)$/, "");
      } else {
        path = "/" + rel.replace(/^src\/content\/docs\/docs\//, "").replace(/\.(md|mdx|astro)$/, "");
        // `index.mdx` at the collection root is `/docs/`.
        path = `/docs/${path.replace(/^\/+/, "")}`;
      }
      if (path.endsWith("/index")) path = path.slice(0, -"index".length);
      if (!path.endsWith("/")) path = `${path}/`;
      path = path.replace(/\/\//g, "/");

      byPath.set(path, date);
    }
  };
  for (const root of CONTENT_ROOTS) walk(root);
  return byPath;
}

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
      /*
       * A way back to the source, and to the landing page, from every docs
       * page. The social links render as icons in the top bar.
       */
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/Hilbras/Hilbras-ai-sdk",
        },
      ],
      /*
       * Starlight appends the entry's full path from the content root, i.e.
       * `src/content/docs/docs/guides/providers.md`, so the base is
       * `apps/web/` — not the content directory, which would duplicate the
       * `src/content/docs` segment.
       */
      editLink: {
        baseUrl: "https://github.com/Hilbras/Hilbras-ai-sdk/edit/main/apps/web/",
      },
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
            { label: "Bridge and middleware", link: "/docs/guides/bridge/" },
            { label: "Security", link: "/docs/guides/security/" },
            { label: "Migration", link: "/docs/guides/migration/" },
            { label: "Codemod", link: "/docs/guides/codemod/" },
          ],
        },
        {
          label: "Reference",
          items: [
            { label: "API reference", link: "/docs/api/" },
            { label: "Errors", link: "/docs/errors/" },
            { label: "Examples", link: "/docs/examples/" },
            { label: "FAQ and limits", link: "/docs/faq/" },
            { label: "Provider verification", link: "/docs/providers-verified/" },
            { label: "Changelog", link: "/docs/changelog/" },
          ],
        },
      ],
      customCss: ["./src/styles/custom.css"],
      /*
       * Docs pages ship without og:image or JSON-LD by default (measured:
       * `grep -c 'og:image'` on the built page returned 0). The override adds
       * both from the page's own frontmatter.
       */
      components: {
        Head: "./src/components/DocsHead.astro",
      },
    }),
    sitemap({
      serialize(item) {
        /*
         * Match with and without a trailing slash. Astro's sitemap emits
         * `.../docs/api/` while `trailingSlash` handling elsewhere can drop it,
         * and a strict key comparison silently produces a sitemap with no
         * `lastmod` at all — which is what happened, twice, before this.
         */
        const pathname = new URL(item.url).pathname;
        const dates = sourceDatesByPath();
        const lastmod = dates.get(pathname) ?? dates.get(pathname.endsWith("/") ? pathname.slice(0, -1) : `${pathname}/`);
        return lastmod ? { ...item, lastmod } : item;
      },
    }),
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
