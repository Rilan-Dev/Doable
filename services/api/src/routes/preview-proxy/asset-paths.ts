/** Prefix root-relative application URLs in streamed preview HTML. */
export function rewritePreviewPaths(html: string, projectId: string): string {
  const prefix = "/preview/" + projectId;
  return html.replace(/\b(src|href|poster)=(["'])\/(?!\/|preview\/)/gi, (_match, attr: string, quote: string) => attr + "=" + quote + prefix + "/");
}
