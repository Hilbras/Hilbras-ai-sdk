module.exports = {
  ci: {
    collect: {
      staticDistDir: "./apps/web/dist",
      numberOfRuns: 2,
      url: [
        "http://localhost/index.html",
        "http://localhost/docs/index.html",
        "http://localhost/docs/quickstart/index.html",
      ],
      settings: { chromeFlags: "--no-sandbox --headless=new" },
    },
    assert: {
      assertions: {
        "categories:accessibility": ["error", { minScore: 0.95 }],
        "categories:best-practices": ["error", { minScore: 0.95 }],
        "categories:seo": ["error", { minScore: 1.0 }],
        "largest-contentful-paint": ["error", { maxNumericValue: 1500 }],
        "cumulative-layout-shift": ["error", { maxNumericValue: 0.05 }],
      },
    },
    upload: { target: "filesystem", outputDir: "./.lighthouseci" },
  },
};
