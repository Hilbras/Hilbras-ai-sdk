/**
 * Expressive Code configuration — the code-block look across the docs.
 *
 * Starlight's defaults are a light "github-light" theme in light mode and a
 * neutral dark in dark mode, neither of which matches the landing page's
 * warm gold-on-ink identity. The code blocks were the most visible piece of the
 * site still looking like a default theme.
 *
 * `starlight-dark` is Starlight's own dark palette (which already leans on our
 * accent token), and the light theme is left as GitHub's, because a light code
 * block on a warm paper background reads better than forcing the ink colour
 * into light mode.
 */
import { defineEcConfig } from "@astrojs/starlight/expressive-code";

export default defineEcConfig({
  themes: ["starlight-dark", "github-light"],

  styleOverrides: {
    // Match the landing page's 14px card radius rather than Starlight's default.
    borderRadius: "14px",
    borderColor: "var(--sl-color-hairline-shade)",
    codeFontSize: "0.84rem",
    codeLineHeight: "1.65",
    uiFontSize: "0.78rem",
    frames: {
      // The window chrome on a shell block ("npm install …") was three grey
      // dots on a light strip; tone it to the surface so it reads as part of
      // the block rather than an unfilled placeholder.
      editorBackground: "var(--sl-color-bg-sidebar)",
      terminalBackground: "var(--sl-color-bg-sidebar)",
      terminalTitlebarBackground: "var(--sl-color-bg-sidebar)",
      terminalTitlebarBorderBottomColor: "var(--sl-color-hairline-shade)",
      frameBoxShadowCssValue: "none",
    },
  },

  defaultProps: {
    /*
     * Every fenced block that names no language gets a copy button and the
     * frame. Most snippets in these docs are complete programs a reader wants
     * to paste, so the button earns its space.
     */
    showCopyButton: true,
  },
});
