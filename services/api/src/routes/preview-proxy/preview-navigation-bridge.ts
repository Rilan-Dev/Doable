/** Keep client-created root-relative navigation inside the project preview. */
const SCRIPT = `(function(prefix) {
  function normalize(value) {
    return typeof value === "string" && /^\\/(?!\\/|preview(?:\\/|$))/.test(value)
      ? prefix + value : value;
  }
  function fixLink(element) {
    if (!element || element.nodeType !== 1 || !element.matches("a[href],area[href]")) return;
    var old = element.getAttribute("href"), next = normalize(old);
    if (next !== old) element.setAttribute("href", next);
  }
  var observer = new MutationObserver(function(records) {
    records.forEach(function(record) {
      if (record.type === "attributes") fixLink(record.target);
      else record.addedNodes.forEach(function(node) {
        if (node.nodeType !== 1) return;
        fixLink(node);
        node.querySelectorAll("a[href],area[href]").forEach(fixLink);
      });
    });
  });
  observer.observe(document.documentElement, { subtree: true, childList: true,
    attributes: true, attributeFilter: ["href"] });
  // Capture covers links clicked before the observer's next delivery.
  document.addEventListener("click", function(event) {
    var target = event.target;
    if (target && target.nodeType !== 1) target = target.parentElement;
    if (target && target.closest) fixLink(target.closest("a[href],area[href]"));
  }, true);
  ["pushState", "replaceState"].forEach(function(method) {
    var original = window.history[method];
    window.history[method] = function() {
      var args = Array.prototype.slice.call(arguments);
      if (args.length > 2) args[2] = normalize(args[2]);
      return original.apply(this, args);
    };
  });
})(__PREFIX__);`;

export function getPreviewNavigationBridge(projectId: string): string {
  return '<script data-cfasync="false">' + SCRIPT.replace("__PREFIX__", () => JSON.stringify("/preview/" + projectId)) + "</script>";
}
