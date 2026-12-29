/** Normalize dynamically rendered image, icon and inline CSS URLs. */
const SCRIPT = `(function(prefix) {
  function normalize(value) {
    return value && /^\\/(?!\\/|preview\\/)/.test(value) ? prefix + value : value;
  }
  function fix(element) {
    if (!element || element.nodeType !== 1) return;
    var attrs = element.matches("img[src]") ? ["src"] :
      element.matches("video[poster]") ? ["poster"] :
      element.matches('link[rel~="icon"][href]') ? ["href"] : [];
    attrs.forEach(function(attr) {
      var old = element.getAttribute(attr), next = normalize(old);
      if (next && next !== old) element.setAttribute(attr, next);
    });
    if (element.hasAttribute("style")) {
      var old = element.getAttribute("style");
      var next = old.replace(/url\\(\\s*(["']?)(\\/(?!\\/|preview\\/))/gi, function(_, quote) {
        return "url(" + quote + prefix + "/";
      });
      if (next !== old) element.setAttribute("style", next);
    }
  }
  var selector = '[style],img[src],video[poster],link[rel~="icon"][href]';
  var observer = new MutationObserver(function(records) {
    records.forEach(function(record) {
      if (record.type === "attributes") fix(record.target);
      else record.addedNodes.forEach(function(node) {
        if (node.nodeType !== 1) return;
        fix(node);
        node.querySelectorAll(selector).forEach(fix);
      });
    });
  });
  observer.observe(document.documentElement, { subtree: true, childList: true,
    attributes: true, attributeFilter: ["src", "poster", "href", "style"] });
})(__PREFIX__);`;

export function getPreviewAssetBridge(projectId: string): string {
  return '<script data-cfasync="false">' + SCRIPT.replace("__PREFIX__", () => JSON.stringify("/preview/" + projectId)) + "</script>";
}

