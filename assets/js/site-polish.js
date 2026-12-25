/* Small shared UX layer: show a quiet skeleton behind images until they settle. */
(() => {
  const markPending = (image, force = false) => {
    if (!(image instanceof HTMLImageElement) || (!force && image.dataset.skeletonManaged === "1")) return;
    image.dataset.skeletonManaged = "1";
    const settle = () => {
      image.removeAttribute("data-skeleton");
      image.removeEventListener("load", settle);
      image.removeEventListener("error", settle);
    };
    image.dataset.skeleton = "loading";
    image.addEventListener("load", settle, { once: true });
    image.addEventListener("error", settle, { once: true });
    if (!force && image.complete) settle();
    else if (force) requestAnimationFrame(() => { if (image.complete) settle(); });
  };
  const scan = (node) => {
    if (!node || node.nodeType !== 1) return;
    if (node.matches?.("img")) markPending(node);
    node.querySelectorAll?.("img").forEach(markPending);
  };
  const boot = () => {
    scan(document.documentElement);
    new MutationObserver((changes) => changes.forEach((change) => {
      change.addedNodes.forEach(scan);
      if (change.type === "attributes" && change.target.matches?.("img")) markPending(change.target, true);
    })).observe(document.documentElement, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["src", "srcset"],
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
