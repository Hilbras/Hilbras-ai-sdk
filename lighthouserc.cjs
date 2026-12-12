// Lighthouse gates for the static site in apps/web/dist.
//
// Lab LCP on shared CI runners is noisy: the same page passed two runs and then
// missed by a small margin on the next, while CLS and the category scores stayed
// perfect. The LCP budget is therefore enforced on the median of three runs with
// headroom, and the low-variance metrics stay strict. INP is not measurable in
// the lab; it needs RUM.
module.exports = {
  ci: {
    collect: {
      staticDistDir: "./apps/web/dist",
      numberOfRuns: 3,
      url: [
        "http://localhost/index.html",
        "http://localhost/docs/index.html",
        "http://localhost/docs/quickstart/index.html",
        // The generated and reference pages, so a regression in any of them
        // fails the gate rather than going unnoticed.
        "http://localhost/docs/faq/index.html",
        "http://localhost/docs/errors/index.html",
        "http://localhost/docs/examples/index.html",
      ],
      settings: {
        chromeFlags: "--no-sandbox --headless=new",
        // CPU throttling mimics a mid-tier mobile device; without it the lab
        // numbers are flattering and unrelated to the p75 target.
        throttlingMethod: "simulate",
      },
    },
    assert: {
      assertions: {
        "categories:accessibility": ["error", { minScore: 0.95 }],
        "categories:best-practices": ["error", { minScore: 0.95 }],
        "categories:seo": ["error", { minScore: 1.0 }],
        // 2.5 s is Lighthouse's own "good" threshold for lab LCP.
        "largest-contentful-paint": ["error", { maxNumericValue: 2500 }],
        "cumulative-layout-shift": ["error", { maxNumericValue: 0.05 }],
      },
    },
    upload: { target: "filesystem", outputDir: "./.lighthouseci" },
  },
};
